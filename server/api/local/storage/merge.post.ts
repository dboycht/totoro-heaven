/**
 * `POST /api/local/storage/merge` —— 把"缓存里有、磁盘还没有"的键**补进**磁盘真源（2026-12-08）
 *
 * 何时用：换端口 / 同 origin 的第二个标签页 / 清过缓存后重新灌入时，缓存里可能存着磁盘没有的键
 * （典型：先在新端口改了路线，磁盘那次写盘因故没到）。补进规则**只增不改**：
 * 磁盘已有的键一律不覆盖（磁盘是真源）。
 *
 * 请求体 `{ entries: Record<string, string> }`；非本栈的键一律忽略（不代第三方脚本落盘）。
 *
 * 🔒 只允许本机；返回只报"补了几个"，不回显任何键值。
 */
import { assertLocalRequest } from '../../../utils/tokenScanState'
import { mergeStoreEntries, readStoreEntries } from '../../../utils/userStore'
import { isManagedStorageKey } from '../../../../utils/mp/localStore'

export default defineEventHandler(async (event) => {
  assertLocalRequest(event)
  setHeader(event, 'cache-control', 'no-store')
  const body = (await readBody(event).catch(() => null)) as { entries?: unknown } | null
  const raw = body && typeof body === 'object' ? body.entries : null
  const add: Record<string, string> = {}
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      if (typeof k === 'string' && k && isManagedStorageKey(k) && typeof v === 'string') add[k] = v
    }
  }
  const added = Object.keys(add).length ? await mergeStoreEntries(add) : 0
  return { ok: true, added, keys: Object.keys(readStoreEntries()).length }
})
