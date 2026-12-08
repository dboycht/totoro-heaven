/**
 * 本机用户数据栈的契约与判据（2026-12-08 用户拍板「数据存用户数据目录」）
 *
 * 判据（可执行）：
 *   ① `store.json` 坏掉/缺字段/非本版本 ⇒ 不抛，返回"能认多少算多少"（空库不得崩）；
 *   ② 只有本栈的键落盘（`mp_*` / `totoro*` / `totoro-game:` / `__zs_*`），第三方键一律不动；
 *   ③ 含凭据的键（`mp_session` 等）**照样落盘**（否则换端口就"未登录"），但只体现"存在"这一个事实；
 *   ④ 灌入判据：`postOnly` 不灌、磁盘为空不灌、逐键全同则不写（别去动用户的缓存）；
 *   ⑤ 合并判据：只把"缓存有、磁盘没有"的键补进磁盘，**磁盘已有的键绝不覆盖**（磁盘是真源）；
 *   ⑥ 写盘序列化稳定（键排序）⇒ 同一份数据永远同一串字节，便于比对与排查。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  STORE_VERSION,
  applyStoreOp,
  describeStorageKeys,
  isManagedStorageKey,
  isSensitiveStorageKey,
  parseStoreFile,
  parseStoreOp,
  planBootstrap,
  planMergeIntoStore,
  serializeStore,
} from '../../utils/mp/localStore.ts'

test('localStore：只接管本栈的键，第三方键一律不动', () => {
  for (const k of ['mp_session', 'mp_track_library_v1', 'totoro_theme_mode_v1', 'totoro-game:achievements', '__zs_cuid']) {
    assert.equal(isManagedStorageKey(k), true, k)
  }
  for (const k of ['', 'other_app_settings', 'vueuse-color-scheme', 'sentry_session']) {
    assert.equal(isManagedStorageKey(k), false, k)
  }
})

test('localStore：含凭据的键被标出（如实说，不谎报不隐瞒）', () => {
  for (const k of ['mp_session', 'mp_token_cache', 'x_auth_token', 'my_cookie', 'app_secret']) {
    assert.equal(isSensitiveStorageKey(k), true, k)
  }
  for (const k of ['mp_run_last_known_v1', 'totoro_theme_mode_v1', 'mp_track_library_v1']) {
    assert.equal(isSensitiveStorageKey(k), false, k)
  }
  // 只给计数：诊断里能说"有 N 个含凭据的键"，但拿不到名字以外的任何东西
  assert.deepEqual(describeStorageKeys(['mp_session', 'mp_device_profile', 'totoro_theme_mode_v1']), {
    total: 3,
    sensitive: 1,
  })
})

test('localStore：store.json 坏数据一律不抛（空库、半截 JSON、类型不对）', () => {
  assert.deepEqual(parseStoreFile(''), { entries: {}, foreign: false })
  assert.deepEqual(parseStoreFile('{'), { entries: {}, foreign: false })
  assert.deepEqual(parseStoreFile('[]'), { entries: {}, foreign: false })
  assert.deepEqual(parseStoreFile('null'), { entries: {}, foreign: false })
  assert.deepEqual(parseStoreFile('{"entries":"x"}'), { entries: {}, foreign: false })
  // 非字符串 value / 空键：丢掉，不崩
  assert.deepEqual(parseStoreFile('{"v":1,"entries":{"mp_a":"1","mp_b":2,"":"x"}}'), {
    entries: { mp_a: '1' },
    foreign: false,
  })
})

test('localStore：旧/新结构版本都能读（结构兼容优先，foreign 只作提示）', () => {
  const old = parseStoreFile('{"v":0,"entries":{"mp_a":"1"}}')
  assert.equal(old.foreign, true)
  assert.equal(old.entries.mp_a, '1')
  const cur = parseStoreFile(`{"v":${STORE_VERSION},"entries":{"mp_a":"1"}}`)
  assert.equal(cur.foreign, false)
  assert.equal(cur.entries.mp_a, '1')
})

test('localStore：序列化稳定（键排序），且能被自己读回', () => {
  const a = serializeStore({ 'mp_b': '2', 'mp_a': '1' })
  const b = serializeStore({ 'mp_a': '1', 'mp_b': '2' })
  assert.equal(a, b)
  assert.deepEqual(parseStoreFile(a).entries, { mp_a: '1', mp_b: '2' })
})

test('localStore：一次变更的解析（只认本栈键，set 必须带字符串 value）', () => {
  assert.deepEqual(parseStoreOp({ op: 'set', key: 'mp_theme', value: 'dark' }), { op: 'set', key: 'mp_theme', value: 'dark' })
  assert.deepEqual(parseStoreOp({ op: 'remove', key: 'mp_theme' }), { op: 'remove', key: 'mp_theme' })
  assert.equal(parseStoreOp({ op: 'set', key: 'vueuse-x', value: '1' }), null, '第三方键不收')
  assert.equal(parseStoreOp({ op: 'set', key: 'mp_x', value: 1 }), null, 'value 必须是字符串')
  assert.equal(parseStoreOp({ op: 'clear' }), null)
  assert.equal(parseStoreOp(null), null)
  // 应用一次变更（纯函数，不改入参）
  const base = { mp_a: '1' }
  assert.deepEqual(applyStoreOp(base, { op: 'set', key: 'mp_b', value: '2' }), { mp_a: '1', mp_b: '2' })
  assert.deepEqual(applyStoreOp(base, { op: 'remove', key: 'mp_a' }), {})
  assert.deepEqual(base, { mp_a: '1' })
})

test('localStore：灌入判据（空库不灌 / 全同不写 / 有差异只写差异）', () => {
  // ① 磁盘是空库：别去动用户的缓存
  assert.deepEqual(planBootstrap({ storeEntries: {}, cacheEntries: { mp_a: '1' } }), {
    action: 'skip',
    reason: 'no-store',
  })
  // ② 逐键全同：不写
  assert.deepEqual(planBootstrap({ storeEntries: { mp_a: '1' }, cacheEntries: { mp_a: '1' } }), {
    action: 'skip',
    reason: 'same',
  })
  // ③ 有差异：只写差异部分（不整份重写缓存）
  assert.deepEqual(
    planBootstrap({
      storeEntries: { mp_a: '1', mp_b: '2', other: 'x' },
      cacheEntries: { mp_a: '1' },
    }),
    { action: 'write', entries: { mp_b: '2' } },
  )
})

/**
 * 回归（2026-12-08 实测踩坑）：同 origin 回到旧端口必须**照样以磁盘为准**。
 * 首版按 `sessionStorage` 的"本 origin 已灌过"跳过 ⇒ 在 3309 改的路线回 3000 看不见。
 */
test('localStore：缓存比磁盘旧⇒覆盖；缓存比磁盘多了键⇒照样覆盖已知键（磁盘为准）', () => {
  assert.deepEqual(
    planBootstrap({
      storeEntries: { mp_lib: 'new-from-3309', mp_theme: 'glass-light' },
      cacheEntries: { mp_lib: 'stale-from-3000', mp_theme: 'glass-light' },
    }),
    { action: 'write', entries: { mp_lib: 'new-from-3309' } },
    '磁盘更新时必须覆盖旧缓存（否则换端口的改动回不来）',
  )
})

test('localStore：合并判据（缓存有、磁盘没有才补；磁盘已有的键绝不覆盖）', () => {
  assert.deepEqual(
    planMergeIntoStore({ mp_a: 'disk' }, { mp_a: 'cache', mp_new: 'x', vueuse: 'third' }),
    { mp_new: 'x' },
    '磁盘已有的键不覆盖，第三方键不补',
  )
  assert.deepEqual(planMergeIntoStore({}, { mp_new: 'x' }), { mp_new: 'x' })
  assert.deepEqual(planMergeIntoStore({ mp_a: 'disk' }, {}), {})
})

test('localStore：写穿请求体的 keepalive 上限（>60 KiB 必须走普通 fetch，否则浏览器拒发）', async () => {
  const { shouldUseKeepalive, KEEPALIVE_MAX_BYTES } = await import('../../utils/mp/localStore.ts')
  const ascii = 'x'
  assert.equal(shouldUseKeepalive(ascii.repeat(KEEPALIVE_MAX_BYTES)), true, '恰好等于上限仍可 keepalive')
  assert.equal(shouldUseKeepalive(ascii.repeat(KEEPALIVE_MAX_BYTES + 1)), false, '超一字节就不能带')
  // 按 UTF-8 字节算：同样"字符数"的中文会 3 倍超限
  assert.equal(shouldUseKeepalive('龙'.repeat(Math.ceil(KEEPALIVE_MAX_BYTES / 3) + 1)), false, '多字节字符按字节判断')
  assert.equal(shouldUseKeepalive(''), true)
  assert.equal(shouldUseKeepalive(undefined as unknown as string), false, '坏输入不冒险')
})
