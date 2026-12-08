/**
 * `POST /api/local/storage/set` —— 把一次 `localStorage` 变更**写穿到磁盘真源**（2026-12-08）
 *
 * 调用方：客户端插件 patch 过的 `Storage.prototype.setItem/removeItem`，**fire-and-forget**
 * （`fetch(...).catch(() => {})`，不等返回）⇒ 写盘失败不影响页面，下次变更会再写一次。
 *
 * 请求体 `{ op: 'set' | 'remove', key, value? }`。字段解析与"哪些键归本栈管"在契约层
 * `utils/mp/localStore.ts`（`parseStoreOp`）；不是本栈的键 ⇒ 400，绝不代第三方脚本落盘。
 *
 * 写盘是**串行读-改-写**（`server/utils/userStore.ts` 的单写者链）：并发 POST 不会丢键。
 *
 * 🔒 只允许本机；请求体里可能有 token ⇒ **整条链路不打印任何值**（只在 dev 下记一次键的数量）。
 */
import { assertLocalRequest } from '../../../utils/tokenScanState'
import { applyStoreOpToDisk } from '../../../utils/userStore'
import { parseStoreOp } from '../../../../utils/mp/localStore'

export default defineEventHandler(async (event) => {
  assertLocalRequest(event)
  setHeader(event, 'cache-control', 'no-store')
  const body = await readBody(event).catch(() => null)
  const op = parseStoreOp(body)
  if (!op) {
    throw createError({ statusCode: 400, statusMessage: '不认识的存储变更（只接受本工具的键）' })
  }
  const next = await applyStoreOpToDisk(op)
  // 🔒 只报数量：键名之外什么都不给，值（可能含 token）绝不回显
  return { ok: true, keys: Object.keys(next).length }
})
