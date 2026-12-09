/**
 * 用户数据落盘（2026-12-08 用户拍板）：**磁盘是真源，`localStorage` 只是缓存**
 *
 * ## 一句话
 * 页面挂载前用**同步 XHR** 把 `store.json` 灌进本 origin 的 `localStorage`；运行期 patch
 * `Storage.prototype.setItem/removeItem` 做**写穿**（本地立即生效 + fire-and-forget 写盘）。
 * 于是端口从 3000 变成 3309、清浏览器缓存、换浏览器，设置与路线库都还在。
 *
 * ## 为什么是这个顺序（三件事叠在一起，顺序错了就会丢数据）
 * 1. **别重载**：既有键（主题、已读版本、路线库…）都是组件挂载时**读一次**，所以灌入必须在挂载前完成。
 *    灌完后**不能** `location.reload()` —— 同步 XHR 不依赖渲染，没有"晚一拍"的问题；而 `POST` 重载会把
 *    用户自己提交的页面弄成确认框、还会多一次整页初始化。
 * 2. **缓存 ≠ 磁盘时先补齐**：换端口后新 origin 的缓存可能是空的（直接整份抄下来即可），但**同 origin 的
 *    旧标签页**里可能有比磁盘新的改动 ⇒ 先把"缓存有、磁盘没有"的键补进磁盘（磁盘已有键**不覆盖**），
 *    再把磁盘整份抄回缓存 ⇒ 两个方向的具体改动都不会丢。
 * 3. **每次加载都以磁盘为准**（不按"本 origin 灌过"跳过）：写穿保证磁盘不比缓存旧，
 *    所以同 origin 再打开也照灌 —— 跳过会把"在另一个端口刚改的值"挡在门外（实测踩过）。
 *
 * ## 边界（如实写）
 * - **旧数据的一次性迁移**：磁盘为空时（升级到本机制后的第一次启动），同步 `POST /api/local/storage/migrate`，
 *   服务端只读扫描本机浏览器 LevelDB（复制一份再读），把**旧 origin** 里的本栈键补进磁盘，再照常灌入。
 *   只认本机 origin（localhost / 127.0.0.1）与本栈键；磁盘已有的键不覆盖。
 * - `localStorage` 不可用（隐私模式）⇒ 全程安静跳过，不打断启动。
 * - 🔒 含 token 的键（`mp_session`）读写在内存与本地接口之间，**不进日志**（契约见 `utils/mp/localStore.ts`）。
 */
import {
  isManagedStorageKey,
  parseStoreOp,
  planBootstrap,
  planMergeIntoStore,
  shouldUseKeepalive,
  type StoreOp,
} from '~/utils/mp/localStore'
// 🆕 2026-12-09：灌入完成后"重放主题"（修冷启动首屏不套玻璃；见下方插件的说明）
import { repaintThemeFromStorage } from '~/composables/useAppTheme'

/** API 路径（只本机可访问，见 `server/api/local/storage/*`） */
const ALL_PATH = '/api/local/storage/all'
const SET_PATH = '/api/local/storage/set'
const MIGRATE_PATH = '/api/local/storage/migrate'
const MERGE_PATH = '/api/local/storage/merge'

/** 页面此刻的 origin（同步可用；取不到就空串 ⇒ 服务端退回"按写入先后取最新"） */
function currentOrigin(): string {
  try {
    return String(location.origin || '')
  } catch {
    return ''
  }
}

/** 同步读一个接口（`ssr:false` 的纯客户端页面里可用；失败一律返回 null） */
function syncGetJson(url: string): unknown {
  try {
    const xhr = new XMLHttpRequest()
    xhr.open('GET', url, false)
    xhr.send()
    if (xhr.status < 200 || xhr.status >= 300) return null
    return JSON.parse(xhr.responseText)
  } catch {
    return null
  }
}

/**
 * 同步 POST（只用于"启动前把旧数据救回来"这一件事：必须先于灌入完成，所以不能用 async）。
 * 失败一律返回 null —— 迁移是尽力而为，读不到就当没有旧数据。
 */
function syncPostJson(url: string, body: unknown): unknown {
  try {
    const xhr = new XMLHttpRequest()
    xhr.open('POST', url, false)
    xhr.setRequestHeader('content-type', 'application/json')
    xhr.send(JSON.stringify(body))
    if (xhr.status < 200 || xhr.status >= 300) return null
    return JSON.parse(xhr.responseText)
  } catch {
    return null
  }
}

/** 读当前 origin 缓存里的**本栈键**（异常/隐私模式一律空） */
function readManagedCache(): Record<string, string> {
  const out: Record<string, string> = {}
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key) continue
      if (!isManagedStorageKey(key)) continue
      const value = localStorage.getItem(key)
      if (typeof value === 'string') out[key] = value
    }
  } catch {
    /* 隐私模式 / 被禁用：当作没有缓存 */
  }
  return out
}

/** 写回缓存（`skip` 里是刚灌入的键，避免与写穿互相打架） */
function writeCache(entries: Record<string, string>): number {
  let written = 0
  for (const [key, value] of Object.entries(entries)) {
    try {
      writableSetItem(key, value)
      written++
    } catch {
      /* 单个键失败不影响其余 */
    }
  }
  return written
}

/**
 * 🔧 干净的 `setItem`：在 patch 之前的原函数上调用。
 *
 * 灌入缓存时**不能**走 patch 过的版本，否则每个键都会再写盘一次（无谓 IO，且刚合并完又要写）。
 */
let writableSetItem: (key: string, value: string) => void = () => {}

/** 写穿：本地已经生效，只把这次变更补给磁盘（失败不重试、不打扰用户） */
function pushToDisk(op: StoreOp): void {
  try {
    const body = JSON.stringify(op)
    void fetch(SET_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      /**
       * 🔴 2026-12-08 真机踩到：keepalive 的请求体上限是 **64 KiB**，超了浏览器**直接拒发**
       * （`Failed to fetch`，服务端收不到）—— 真实路径库动辄 300 KB~1.4 MB，
       * 于是"导入成功、重启后没了"。大对象必须走普通 fetch。
       */
      keepalive: shouldUseKeepalive(body),
    })
      /**
       * 🆕 2026-12-09：**必须消费掉响应体**。只 `catch` 不看 body 时，这条请求在浏览器里
       * 一直处于"未完成"状态（实测：一个页面刚加载就有 4 条 `storage/set` 挂着不动），
       * 于是任何 `waitUntil: 'networkidle2'` 的探针都会等到 30 s 超时；长开会话还会堆连接。
       * 读掉 body 只丢结果，不影响"写盘失败下次变更再写"的语义。
       */
      .then((r) => r.text())
      .catch(() => {})
  } catch {
    /* 网络层都不可用：下一次变更会再写 */
  }
}

/** 装写穿：patch 全局 `Storage.prototype`，所有既有 `localStorage.setItem(...)` 自动写盘（不改调用方一行） */
function installWriteThrough(): void {
  try {
    const proto = Storage.prototype
    const origSet = proto.setItem
    const origRemove = proto.removeItem
    writableSetItem = (k, v) => origSet.call(localStorage, k, v)

    proto.setItem = function patchedSetItem(this: Storage, key: string, value: string) {
      origSet.call(this, key, value)
      if (isManagedStorageKey(key)) pushToDisk({ op: 'set', key, value: String(value) })
    }
    proto.removeItem = function patchedRemoveItem(this: Storage, key: string) {
      origRemove.call(this, key)
      if (isManagedStorageKey(key)) pushToDisk({ op: 'remove', key })
    }
  } catch {
    /* patch 不上（极端环境）⇒ 至少灌入仍然有效 */
  }
}

/**
 * 灌入一次（每次加载都跑；`force` 保留给页面外探针调用）。
 *
 * 顺序是判据的一部分：
 *   ① 先**同步**把磁盘的键写进缓存（必须赶在任何组件挂载前完成；不重载页面）；
 *   ② 再把"缓存有、磁盘没有"的键补进磁盘（只增不改，并发写穿与它撞上也不丢）。
 * 合并放最后而不是最前：磁盘为空时（首次启动）先合并再灌会白合并一遍，灌完再合并一次即可。
 *
 * @returns 诊断结果（**不含任何值**）：灌了几个键、合并了几个键
 */
export function bootstrapLocalStore(force = false): {
  action: string
  reason?: string
  written: number
  merged: number
} {
  void force
  let remote = syncGetJson(ALL_PATH) as { entries?: Record<string, string>; exists?: boolean } | null
  /**
   * 磁盘还是空的 ⇒ 先尝试**一次性迁移**（从本机浏览器旧 origin 只读导入），再取一次。
   * 判据：`exists === false` 才做 —— 磁盘里已有键时不该去动浏览器数据（迁移只补缺，且没必要读盘）。
   */
  if (remote && remote.exists === false) {
    // 带上当前 origin：用户此刻打开的端口就是他在用的那份，优先从它取值（`planImport` 判据②）
    const migrated = syncPostJson(MIGRATE_PATH, { origin: currentOrigin() }) as { added?: number } | null
    if (migrated && migrated.added) remote = syncGetJson(ALL_PATH) as typeof remote
    if (import.meta.dev) console.info(`[local-store] migrated ${migrated?.added ?? 0} key(s) from browser storage`)
  }
  const storeEntries =
    remote && typeof remote === 'object' && remote.entries && typeof remote.entries === 'object'
      ? (remote.entries as Record<string, string>)
      : {}
  const cacheEntries = readManagedCache()

  // ① 磁盘真源 → 缓存（必须在任何组件挂载前完成；不重载页面）
  const plan = planBootstrap({ storeEntries, cacheEntries })
  const written = plan.action === 'write' ? writeCache(plan.entries) : 0
  // ② 缓存里有、磁盘没有的键补进磁盘（只增不改：写穿可能漏掉过一次）
  const add = planMergeIntoStore(storeEntries, cacheEntries)
  const merged = Object.keys(add).length
  if (merged) mergeIntoDisk(add)
  return { action: plan.action, reason: plan.action === 'skip' ? plan.reason : undefined, written, merged }
}

/** 把"缓存有、磁盘没有"的键补进磁盘（fire-and-forget） */
function mergeIntoDisk(add: Record<string, string>): void {
  try {
    const body = JSON.stringify({ entries: add })
    void fetch(MERGE_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
      // 与写穿同一条判据：超 64 KiB 带 keepalive 会被浏览器拒发（路线库就超）
      keepalive: shouldUseKeepalive(body),
    })
      // 同 `pushToDisk`：响应体一定要读掉，否则请求一直挂着（networkidle 探针会假超时）
      .then((r) => r.text())
      .catch(() => {})
  } catch {
    /* 下次启动会再补 */
  }
}

/** 探针用：把一次变更按契约写盘（不经过 patch，便于单测与页面外验证） */
export function pushStoreOpForTest(raw: unknown): StoreOp | null {
  const op = parseStoreOp(raw)
  if (op) pushToDisk(op)
  return op
}

export default defineNuxtPlugin(() => {
  installWriteThrough()
  try {
    const r = bootstrapLocalStore()
    /**
     * 🔒 只报计数与原因（键名/值一律不进日志）：token 就在 `mp_session` 里。
     * 生产构建保持安静，dev 下一行便于排查"灌了没有"。
     */
    if (import.meta.dev && (r.written || r.merged)) {
      console.info(`[local-store] bootstrap ${r.action}${r.reason ? `(${r.reason})` : ''} written=${r.written} merged=${r.merged}`)
    }
    /**
     * 🆕 2026-12-09（win 报的冷启动缺陷）：灌入之后**重放一次主题**。
     *
     * 为什么必须放在这里：`useAppTheme` 的 `mode` 初值在**模块求值期**读 localStorage，
     * 比本插件的同步灌入更早；新 profile / 换端口 / 清站点数据时那一刻缓存是空的
     * ⇒ 首屏只画了默认深色、没上玻璃（刷新一次才对）。灌完就重读 + 上色，首帧即正确。
     * ⚠️ 用 `repaintThemeFromStorage()`（**不走** `setThemeMode`）——冷启动不该放切换动画。
     */
    const themeReapplied = repaintThemeFromStorage()
    if (import.meta.dev && themeReapplied) console.info('[local-store] 主题已按磁盘偏好重放')
  } catch {
    /* 存储增强失败绝不能挡住应用启动 */
  }
})
