/**
 * `GET /api/local/storage/all` —— 取回**磁盘真源**（`store.json`）的全部键值（2026-12-08）
 *
 * 调用方：客户端插件 `plugins/local-store.client.ts` 在页面挂载前用**同步 XHR** 调它，
 * 拿到后写进本 origin 的 `localStorage`（`localStorage` 只是缓存，磁盘才是真源）。
 *
 * 返回 `{ ok, entries, keys }`：
 *   · `entries` 原样给（含 `mp_session`）；**值不进日志、不打到终端**；
 *   · `keys` 只是键名清单，供诊断说明"灌了什么"，敏感键只体现"存在"。
 *
 * 🔒 只允许本机（`assertLocalRequest`：回环地址 + 同源来源）；这是 `mp_session`（token）所在，
 *    绝不能被局域网或外部网页读到。响应带 `no-store`，不给任何中间缓存留副本。
 */
import { assertLocalRequest } from '../../../utils/tokenScanState'
import { readStoreEntries, storeExists, userDataDir } from '../../../utils/userStore'
import { describeStorageKeys } from '../../../../utils/mp/localStore'

export default defineEventHandler((event) => {
  assertLocalRequest(event)
  setHeader(event, 'cache-control', 'no-store')
  const entries = readStoreEntries()
  const keys = Object.keys(entries)
  const stat = describeStorageKeys(keys)
  return {
    ok: true,
    exists: storeExists(),
    dir: userDataDir(),
    entries,
    keys,
    // 诊断用：只给计数，不给任何键名以外的信息
    sensitiveCount: stat.sensitive,
  }
})
