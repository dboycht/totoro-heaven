/**
 * 旧 `localStorage` 记录 → 用户数据键值（**纯函数**，2026-12-08）
 *
 * ## 干什么
 * 浏览器把 `localStorage` 存在 Chromium 的 LevelDB 里，key 形如
 * `_<origin>\x00<格式字节><键名><附加字节>`，value 形如 `<编码字节><数据>`：
 *
 * | 位置 | 取值 | 含义 |
 * | --- | --- | --- |
 * | key 前缀 | `_` | Chromium `Local Storage` 的命名空间（`META:` 之类的元数据记录没有这个前缀） |
 * | key 中段 | `<origin>` | `http://localhost:3000` 这类；**同一 origin 才可互相继承** |
 * | key 分隔 | `\x00` | 之后是"格式字节 + 键名" |
 * | 格式字节 | 通常 `\x01` | 新版 Chromium 有；老版本没有 ⇒ 解析时"有就跳过，没有也认" |
 * | key 尾巴 | 非可打印字节 | 某些写入路径会在键名后追加内部字段 ⇒ 键名只取**开头那段可打印 ASCII** |
 * | value 首字节 | `0x00` | UTF-16LE |
 * | value 首字节 | `0x01` | Latin-1（纯 ASCII 内容等价于 UTF-8） |
 *
 * 判据全部可执行：见 `tests/mp/localStorageImport.test.ts`（真值来自 Playwright 浏览器里
 * 写入 `value-中文-abc` / `k2` 后读回的 LevelDB 原文）。
 *
 * ## 边界
 * - 只认本栈的键（`mp_*` / `totoro*` / `totoro-game:` / `__zs_*`），第三方键一律不进磁盘。
 * - 只认**本机 origin**（`localhost` / `127.0.0.1` / `[::1]`，任意端口）—— 线上站点的同名键不是用户的设置。
 * - 删除记录（LevelDB 的 delete）在这里表现为 `value === null`：调用方按"该键在这份文件里被删了"处理。
 * - 含凭据的键（`mp_session`）**照样导入**（否则换端口就"未登录"）：由磁盘写入层保证 0600，
 *   且任何日志只出现键的数量（见 `describeStorageKeys`）。
 */
import { isManagedStorageKey } from './localStore.ts'

/**
 * 本工具自己的**运行期标记**，迁移时跳过：它们描述"这台机器的启动状态"，跨端口/跨版本没有意义，
 * 导进来只会让新 origin 误以为自己已经灌过/已经弹过。
 */
const TRANSIENT_KEYS = new Set(['totoro_local_store_bootstrapped_v1'])

/** 一条从 LevelDB 里读出来的 localStorage 记录 */
export interface RawStorageRecord {
  /** 来源 origin（不带前导下划线），如 `http://localhost:3000` */
  origin: string
  key: string
  /** `null` = 这条是删除记录 */
  value: string | null
  /** 来源文件的新旧序号（同一批文件里越大越新）；用于冲突时"新者胜" */
  order: number
}

/** 只允许本机 origin（任意端口）；线上站点的同名键不属于本机设置 */
export function isLocalOrigin(origin: string): boolean {
  const o = String(origin ?? '').trim().toLowerCase()
  return /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(o)
}

/**
 * 解析一条 LevelDB 记录（key/value 原始字节）。
 *
 * @returns 认得出来的记录；`META:` / 非本栈 / 非 `_` 前缀 / 坏字节一律 `null`
 */
export function parseLocalStorageRecord(
  keyBuf: Buffer | string,
  valueBuf: Buffer | null,
  order = 0,
): RawStorageRecord | null {
  const raw = typeof keyBuf === 'string' ? Buffer.from(keyBuf, 'latin1') : keyBuf
  if (!raw || raw.length < 3) return null
  if (raw[0] !== 0x5f /* '_' */) return null
  const sep = raw.indexOf(0x00)
  if (sep <= 1) return null
  const origin = raw.subarray(1, sep).toString('latin1')
  if (!isLocalOrigin(origin)) return null

  // 分隔符之后可能有一个格式字节（0x01）；有就跳过，没有也照常取。
  let p = sep + 1
  if (raw[p] === 0x01) p++
  // 键名只取开头那段可打印 ASCII：某些写入路径会在后面追加内部字段（时间/序号），不能算进键名
  const start = p
  while (p < raw.length && raw[p] >= 0x20 && raw[p] <= 0x7e) p++
  const key = raw.subarray(start, p).toString('latin1')
  if (!key || !isManagedStorageKey(key)) return null

  return { origin, key, value: valueBuf ? decodeLocalStorageValue(valueBuf) : null, order }
}

/** value 首字节是编码标记：`0x00` = UTF-16LE，`0x01` = Latin-1；其余按 UTF-8 读 */
export function decodeLocalStorageValue(valueBuf: Buffer): string {
  if (!valueBuf || !valueBuf.length) return ''
  const marker = valueBuf[0]
  if (marker === 0x00) return valueBuf.subarray(1).toString('utf16le')
  if (marker === 0x01) return valueBuf.subarray(1).toString('latin1')
  return valueBuf.toString('utf8')
}

/**
 * 把多份记录合并成"该写进磁盘的键值"（纯函数）。
 *
 * 判据：
 *   ① 只看本机 origin（`isLocalOrigin`）与本栈的键（`isManagedStorageKey`）—— 前者解析时已过滤，这里再兜一次；
 *   ② **同键冲突以 `order` 大的为准**（调用方按文件新旧给 order：越新越大）；
 *   ③ `value === null` 是删除记录：它会让该键的导入被取消（晚出现的删除优先于早出现的写入）；
 *   ④ 多个 origin 同时有数据时**合并**（例：`localhost:3000` 与 `127.0.0.1:3000` 是两份存储，
 *      但都属于同一个用户），冲突时仍是"新者胜"。
 */
export function planImport(records: RawStorageRecord[]): {
  entries: Record<string, string>
  origins: string[]
  considered: number
} {
  const best = new Map<string, { value: string | null; order: number }>()
  const origins = new Set<string>()
  let considered = 0
  for (const r of records ?? []) {
    if (!r || !isLocalOrigin(r.origin) || !isManagedStorageKey(r.key)) continue
    if (TRANSIENT_KEYS.has(r.key)) continue
    considered++
    origins.add(r.origin)
    const prev = best.get(r.key)
    if (!prev || r.order >= prev.order) best.set(r.key, { value: r.value, order: r.order })
  }
  const entries: Record<string, string> = {}
  for (const [key, v] of best) if (v.value !== null) entries[key] = v.value
  return { entries, origins: [...origins].sort(), considered }
}
