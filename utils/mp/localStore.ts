/**
 * 本机用户数据落盘 —— **磁盘是真源，`localStorage` 只是缓存**（2026-12-08 用户拍板，mac 侧重构）
 *
 * ## 为什么（真实事故）
 * 端口的保留段（Hyper-V / WSL2 / Docker 把 2700~3308 连成一片）把 3000 挤掉，启动器落到 3309；
 * 而 `localStorage` 按 **origin（scheme+host+port）** 隔离 ⇒ 同一个用户"设备画像 / 路线库 / 会话 / 成就 / 主题"
 * 一夜之间全没了（数据还在旧 origin 名下）。用户口径：数据存"用户名相关的数据目录"。
 *
 * ## 契约（本文件是唯一真源，服务端与浏览器都只读这一份）
 * 1. **磁盘是真源**：`userDataDir()/data/store.json`，内容 = `{ v, entries: { <key>: <value> } }`
 *    （value 一律是字符串，与 `localStorage` 的 setItem 入参同形；`__zs_cuid` 这类第三方键不在本栈管辖内）。
 * 2. **启动灌入**：`GET /api/local/storage/all` 在页面挂载前用同步 XHR 取回，写进本 origin 的 `localStorage`。
 * 3. **写穿**：patch `Storage.prototype.setItem/removeItem`，本地立即生效 + fire-and-forget
 *    `POST /api/local/storage/set` ⇒ 不需要"退出时写回"，强杀、断电都不丢。
 * 4. **换端口 / 清缓存**：灌入时把缓存里"磁盘还没有"的键（换端口后的新 origin 里可能存着老 origin 读不到的旧缓存）
 *    补进磁盘，之后再整份抄回缓存 ⇒ 两个 origin 的改动都不会丢。
 * 5. **🔒 token**：`mp_session` 等含 token 的键照样写进 `store.json`（否则换端口就"未登录"），
 *    但**不进日志、不进诊断导出**；文件权限按当前用户私有（Windows 默认 ACL / mac 0600）。
 *
 * ⚠️ 本文件是**契约层**（零框架依赖）：`server/api/local/storage/*`、客户端插件、单测共用。
 */

/** `store.json` 的结构版本（结构一变就 +1，读旧版本时按"能认就认、认不出就空库"处理） */
export const STORE_VERSION = 1

/**
 * `fetch(..., { keepalive: true })` 的请求体上限：浏览器硬限 **64 KiB**，超了**直接拒发**
 * （Chrome 抛 `TypeError: Failed to fetch`，且不会到达服务端）。
 *
 * 🔴 2026-12-08 实测：真实路径库 `mp_track_library_v1` 有 300 KB~1.4 MB，写穿带着 keepalive
 * ⇒ 每次导入都只进缓存、进不了磁盘，重启后"真实路径没保存"。判据：超上限就**不带** keepalive。
 * 留 4 KiB 余量（头/编码差异）。
 */
export const KEEPALIVE_MAX_BYTES = 60 * 1024

/**
 * 这次写穿能不能带 `keepalive`。
 *
 * 为什么还要带：页面关闭/刷新时普通 fetch 会被取消，keepalive 能把小改动送达；
 * 但超过上限的请求浏览器**根本不发**，所以大对象（路线库）只能走普通 fetch。
 *
 * @param body 已序列化的请求体
 */
export function shouldUseKeepalive(body: string, limit = KEEPALIVE_MAX_BYTES): boolean {
  if (typeof body !== 'string') return false
  const bytes = typeof TextEncoder === 'function' ? new TextEncoder().encode(body).length : body.length
  return bytes <= limit
}

/** 数据目录名（Windows `%LOCALAPPDATA%\totoro-heaven`、mac `~/Library/Application Support/totoro-heaven`） */
export const USER_DATA_DIR_NAME = 'totoro-heaven'

/** 数据目录内的两个文件名 */
export const STORE_FILE_NAME = 'store.json'
export const STORE_BACKUP_FILE_NAME = 'store.json.bak'
export const STATE_FILE_NAME = 'state.json'

/** 本栈管辖的键前缀：只落这些（第三方脚本的键不归我们管） */
const MANAGED_KEY_PREFIXES = ['mp_', 'totoro', 'totoro-game:', '__zs_'] as const

/**
 * 含凭据的键 ⇒ 落盘但**绝不**进日志 / 诊断导出 / 终端打印。
 * 判据是"键名里出现这些词"，不是白名单枚举（以后新加会话键也自动受保护）。
 */
const SENSITIVE_KEY_WORDS = ['session', 'token', 'cookie', 'auth', 'secret', 'password', 'passwd', 'credential'] as const

/** 这个键归本栈管吗（不是 => 不灌入、不写穿、不落盘） */
export function isManagedStorageKey(key: string): boolean {
  const k = String(key ?? '')
  if (!k) return false
  return MANAGED_KEY_PREFIXES.some((p) => k.startsWith(p))
}

/** 这个键是不是**含凭据**（写进磁盘可以，出现到日志/导出/终端一律不行） */
export function isSensitiveStorageKey(key: string): boolean {
  const k = String(key ?? '').toLowerCase()
  return SENSITIVE_KEY_WORDS.some((w) => k.includes(w))
}

/** 取回结果里给诊断用的键名清单：敏感键只留"存在"这一个事实，不留名字以外的任何东西 */
export function describeStorageKeys(keys: string[]): { total: number; sensitive: number } {
  const list = Array.isArray(keys) ? keys : []
  return { total: list.length, sensitive: list.filter((k) => isSensitiveStorageKey(k)).length }
}

/**
 * `store.json` 解析：任何坏数据都**不抛**，返回"能认多少算多少"。
 *
 * 判据：
 *   · 文件不存在 / 空 / 不是 JSON ⇒ `{ entries: {}, changed: false }`（空库，不得崩）；
 *   · `v` 不是本版本 ⇒ 仍然读 `entries`（结构兼容优先），但 `foreign` 置 true 供调用方记一笔；
 *   · `entries` 里非字符串的 value、空键 ⇒ 丢掉（`localStorage` 本来就是字符串）。
 */
export function parseStoreFile(raw: unknown): { entries: Record<string, string>; foreign: boolean } {
  if (typeof raw !== 'string' || !raw.trim()) return { entries: {}, foreign: false }
  let data: unknown
  try {
    data = JSON.parse(raw)
  } catch {
    return { entries: {}, foreign: false }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return { entries: {}, foreign: false }
  const obj = data as Record<string, unknown>
  // 「别的结构版本」只在**明确写了版本号且对不上**时才算；没写版本号的按"认得出 entries 就用"处理
  const foreign = obj.v !== undefined && Number(obj.v) !== STORE_VERSION
  const src = obj.entries
  const entries: Record<string, string> = {}
  if (src && typeof src === 'object' && !Array.isArray(src)) {
    for (const [k, v] of Object.entries(src as Record<string, unknown>)) {
      if (typeof k === 'string' && k && typeof v === 'string') entries[k] = v
    }
  }
  return { entries, foreign }
}

/** 序列化成 `store.json` 的文本（键排序：同一份数据永远产出同一串字节，便于比对与测试） */
export function serializeStore(entries: Record<string, string>): string {
  const sorted: Record<string, string> = {}
  for (const k of Object.keys(entries).sort()) sorted[k] = entries[k]!
  return JSON.stringify({ v: STORE_VERSION, entries: sorted })
}

/** 一次仓库变更的三种动作（浏览器侧调用同一个出口） */
export type StoreOp =
  | { op: 'set'; key: string; value: string }
  | { op: 'remove'; key: string }

/** 解析 `POST /api/local/storage/set` 的请求体；非法一律返回 null（服务端只做"能认就做"） */
export function parseStoreOp(body: unknown): StoreOp | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null
  const b = body as Record<string, unknown>
  const key = typeof b.key === 'string' ? b.key : ''
  if (!key || !isManagedStorageKey(key)) return null
  if (b.op === 'remove') return { op: 'remove', key }
  if (b.op === 'set' && typeof b.value === 'string') return { op: 'set', key, value: b.value }
  return null
}

/** 把一个变更应用到内存里的 entries（纯函数，返回新对象） */
export function applyStoreOp(entries: Record<string, string>, op: StoreOp): Record<string, string> {
  const next = { ...entries }
  if (op.op === 'set') next[op.key] = op.value
  else delete next[op.key]
  return next
}

/** 灌入判据：磁盘里的这份，与缓存里的这份，要不要写进缓存？ */
export type BootstrapPlan =
  | { action: 'write'; entries: Record<string, string> }
  | { action: 'skip'; reason: 'no-store' | 'same' }

/**
 * 决定启动时怎么灌（纯函数，页面与探针共用同一份判据）。
 *
 * @param storeEntries  磁盘真源（`GET /api/local/storage/all` 的 `entries`）
 * @param cacheEntries  当前 origin 缓存里的本栈键（插件实测读出）
 *
 * 判据：
 *   ① 磁盘一个键都没有 ⇒ 不灌（空库别去清用户的缓存）；
 *   ② 逐键比对：磁盘有而缓存没有、或值不同 ⇒ 写；全同 ⇒ 跳过（省掉无谓的缓存写）。
 *
 * ⚠️ **不按"本 origin 已灌过"跳过**（首版就是那样，实测踩坑）：同 origin 的页面第二次打开时，
 *    缓存可能是**上一次启动**留下的旧值，而用户刚才在另一个端口（另一 origin）改过、磁盘已更新
 *    ⇒ 跳过就等于把新改动挡在门外（实测：3309 上改的路线回 3000 看不见）。
 *    写穿保证每次 setItem 都同步过磁盘，所以磁盘永远不比缓存旧；同 origin 多标签页也不会因此丢改动。
 */
export function planBootstrap(input: {
  storeEntries: Record<string, string>
  cacheEntries: Record<string, string>
}): BootstrapPlan {
  const store = input.storeEntries ?? {}
  const cache = input.cacheEntries ?? {}
  const keys = Object.keys(store)
  if (!keys.length) return { action: 'skip', reason: 'no-store' }
  const toWrite: Record<string, string> = {}
  for (const k of keys) {
    if (!isManagedStorageKey(k)) continue
    if (cache[k] !== store[k]) toWrite[k] = store[k]!
  }
  if (!Object.keys(toWrite).length) return { action: 'skip', reason: 'same' }
  return { action: 'write', entries: toWrite }
}

/**
 * 合并判据：把"缓存里有、磁盘没有"的键补进磁盘（换端口后的新 origin 缓存里可能有旧缓存）。
 * 磁盘已有的键**不覆盖**（磁盘是真源）；返回要补进磁盘的部分。
 */
export function planMergeIntoStore(
  storeEntries: Record<string, string>,
  cacheEntries: Record<string, string>,
): Record<string, string> {
  const store = storeEntries ?? {}
  const cache = cacheEntries ?? {}
  const add: Record<string, string> = {}
  for (const [k, v] of Object.entries(cache)) {
    if (!isManagedStorageKey(k)) continue
    if (!(k in store)) add[k] = v
  }
  return add
}
