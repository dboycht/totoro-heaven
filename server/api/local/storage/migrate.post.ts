/**
 * `POST /api/local/storage/migrate` —— **一次性**从本机浏览器旧 `localStorage` 导入用户数据（2026-12-08）
 *
 * 何时需要：换端口 / 清缓存 / 换浏览器之后，旧 origin 的设置还在浏览器 LevelDB 里，但页面读不到
 * （同源策略）。`server/utils/browserLocalStorage.ts` 只读扫描 + 复制后解析，`utils/mp/localStorageImport.ts`
 * 负责"只认本机 origin 与本栈键、同键以新者胜"。
 *
 * 语义：
 *   · 默认**只补缺**（磁盘已有的键不覆盖）——迁移是"救回旧数据"，不能反过来覆盖用户在新版本里的改动；
 *   · `{ force: true }` 才允许覆盖（给"我就要旧数据"的排障场景）；
 *   · 重复调用幂等（导入规则本身只补缺）。
 *
 * 🔒 只允许本机；返回值只含**计数与 origin 列表**（origin 是 `localhost` 这种，不是敏感信息），
 *    绝不回显任何键值 —— 里面可能有 `mp_session`。
 */
import { assertLocalRequest } from '../../../utils/tokenScanState'
import { mergeStoreEntries, readStoreEntries } from '../../../utils/userStore'
import { planImport } from '../../../../utils/mp/localStorageImport'
import { collectBrowserLocalStorageRecords } from '../../../utils/browserLocalStorage'

export default defineEventHandler(async (event) => {
  assertLocalRequest(event)
  setHeader(event, 'cache-control', 'no-store')
  const body = (await readBody(event).catch(() => null)) as { force?: boolean; origin?: string } | null
  const force = body?.force === true
  /**
   * 页面此刻的 origin（`location.origin`）：用户正在用的那一份优先，见 `planImport` 判据②。
   * 只是"取值偏好"，不是安全边界 —— 能写磁盘仍由 `assertLocalRequest` 守。
   */
  const origin = String(body?.origin ?? '').trim()

  const records = collectBrowserLocalStorageRecords()
  const planned = planImport(records, { currentOrigin: origin })
  const existing = readStoreEntries()

  const add: Record<string, string> = {}
  for (const [k, v] of Object.entries(planned.entries)) {
    if (force || !(k in existing)) add[k] = v
  }
  const added = Object.keys(add).length ? await mergeStoreEntries(add) : 0

  return {
    ok: true,
    scanned: records.length,
    considered: planned.considered,
    pickedFromCurrent: planned.pickedFromCurrent,
    origins: planned.origins,
    candidates: Object.keys(planned.entries).length,
    added,
    keys: Object.keys(readStoreEntries()).length,
  }
})
