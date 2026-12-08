/**
 * 旧 `localStorage` 记录解析与导入计划（2026-12-08）
 *
 * 真值来源：Playwright 浏览器里执行 `localStorage.setItem('mp_ldb_ground_truth', 'value-中文-abc')`
 * 与 `setItem('totoro_ldb_probe_v1', 'k2')` 后，直接读它的 LevelDB 原文：
 *   key   = `_http://localhost:3309` + `\x00` + `\x01` + 键名（+ 某些写入路径追加的内部字节）
 *   value = `\x00` + UTF-16LE  /  `\x01` + Latin-1
 *
 * 判据（可执行）：
 *   ① UTF-16LE 与 Latin-1 两种编码都要能解出原文（含中文）；
 *   ② 非本机 origin（线上站点）、`META:` 记录、第三方键一律不认；
 *   ③ 键尾追加的内部字节不能算进键名；
 *   ④ 同键冲突以 `order` 大的为准；删除记录（value=null）能取消早先的写入；
 *   ⑤ 多个本机 origin 合并（localhost 与 127.0.0.1 是同一用户的两种入口）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  decodeLocalStorageValue,
  isLocalOrigin,
  parseLocalStorageRecord,
  planImport,
} from '../../utils/mp/localStorageImport.ts'

/** 拼一条 Chromium 风格的 localStorage 键（与真值逐字节同形） */
function keyFor(origin: string, name: string, withFormatByte = true, tail = ''): Buffer {
  return Buffer.concat([
    Buffer.from(`_${origin}`, 'latin1'),
    Buffer.from([0x00]),
    Buffer.from(withFormatByte ? [0x01] : []),
    Buffer.from(name, 'latin1'),
    Buffer.from(tail, 'latin1'),
  ])
}

const utf16 = (s: string) => Buffer.concat([Buffer.from([0x00]), Buffer.from(s, 'utf16le')])
const latin1 = (s: string) => Buffer.concat([Buffer.from([0x01]), Buffer.from(s, 'latin1')])

test('localImport：UTF-16LE 与 Latin-1 都能解出原文（含中文）', () => {
  assert.equal(decodeLocalStorageValue(utf16('value-中文-abc')), 'value-中文-abc')
  assert.equal(decodeLocalStorageValue(latin1('k2')), 'k2')
  // 空值：只有编码字节时是空串（Chromium 就是这么存的），不是 undefined
  assert.equal(decodeLocalStorageValue(Buffer.from([0x01])), '')
  assert.equal(decodeLocalStorageValue(Buffer.alloc(0)), '')
})

test('localImport：只认本机 origin（localhost / 127.0.0.1 / [::1]，任意端口）', () => {
  for (const o of ['http://localhost:3000', 'http://localhost:3309', 'http://127.0.0.1:3000', 'http://[::1]:3309']) {
    assert.equal(isLocalOrigin(o), true, o)
  }
  // `https://localhost` 也算本机（服务只绑回环，scheme 不影响归谁）；线上域名即使含 localhost 字样也不算
  assert.equal(isLocalOrigin('https://localhost'), true)
  for (const o of ['https://wxxcx.xtotoro.com', 'http://localhost.evil.com', 'http://notlocalhost:3000', 'file://tmp']) {
    assert.equal(isLocalOrigin(o), false, o)
  }
})

test('localImport：解析真实形态的键（带格式字节、UTF-16 值）', () => {
  const rec = parseLocalStorageRecord(keyFor('http://localhost:3309', 'mp_ldb_ground_truth'), utf16('value-中文-abc'))
  assert.deepEqual(rec, {
    origin: 'http://localhost:3309',
    key: 'mp_ldb_ground_truth',
    value: 'value-中文-abc',
    order: 0,
    seq: 0,
  })
})

test('localImport：键尾追加的内部字节不算进键名（真机 .ldb 里出现过）', () => {
  const tail = '\x01ª\x04\x00\x00\x00\x00\x00'
  const rec = parseLocalStorageRecord(keyFor('http://localhost:3000', '__zs_cuid', true, tail), latin1('67f093e0'))
  assert.equal(rec?.key, '__zs_cuid')
  assert.equal(rec?.value, '67f093e0')
})

test('localImport：没有格式字节的老格式也认', () => {
  const rec = parseLocalStorageRecord(keyFor('http://localhost:3000', 'totoro_theme_mode_v1', false), latin1('glass-auto'))
  assert.equal(rec?.key, 'totoro_theme_mode_v1')
  assert.equal(rec?.value, 'glass-auto')
})

test('localImport：不认的记录一律 null（META / 线上 origin / 第三方键 / 坏字节）', () => {
  assert.equal(parseLocalStorageRecord(Buffer.from('META:http://localhost:3009', 'latin1'), Buffer.from([1])), null)
  assert.equal(parseLocalStorageRecord(keyFor('https://wxxcx.xtotoro.com', 'mp_session'), latin1('x')), null)
  assert.equal(parseLocalStorageRecord(keyFor('http://localhost:3000', 'vueuse-color-scheme'), latin1('dark')), null)
  assert.equal(parseLocalStorageRecord(Buffer.from([0x00, 0x01]), latin1('x')), null)
  assert.equal(parseLocalStorageRecord(keyFor('http://localhost:3000', 'mp_session'), null)?.value, null)
})

test('localImport：同键冲突以新者胜；删除记录取消早先写入', () => {
  const records = [
    { origin: 'http://localhost:3000', key: 'mp_track_library_v1', value: '[]', order: 1 },
    { origin: 'http://localhost:3000', key: 'mp_track_library_v1', value: '[{"id":"new"}]', order: 3 },
    { origin: 'http://127.0.0.1:3000', key: 'totoro_theme_mode_v1', value: 'dark', order: 9 },
  ]
  const planned = planImport(records)
  assert.equal(planned.entries.mp_track_library_v1, '[{"id":"new"}]')
  assert.deepEqual(planned.origins, ['http://127.0.0.1:3000', 'http://localhost:3000'])

  const deleted = planImport([
    { origin: 'http://localhost:3000', key: 'mp_a', value: '1', order: 1 },
    { origin: 'http://localhost:3000', key: 'mp_a', value: null, order: 2 },
  ])
  assert.equal('mp_a' in deleted.entries, false, '晚出现的删除必须让该键不导入')
})

test('localImport：运行期标记不迁移（它们只描述旧 origin 的启动状态）', () => {
  const planned = planImport([
    { origin: 'http://localhost:3000', key: 'totoro_local_store_bootstrapped_v1', value: '1', order: 1 },
    { origin: 'http://localhost:3000', key: 'mp_device_profile', value: 'android-a', order: 1 },
  ])
  assert.equal('totoro_local_store_bootstrapped_v1' in planned.entries, false)
  assert.equal(planned.entries.mp_device_profile, 'android-a')
})

test('localImport：多个本机 origin 合并（localhost 与 127.0.0.1 是同一用户）', () => {
  const planned = planImport([
    { origin: 'http://localhost:3000', key: 'mp_device_profile', value: 'android-a', order: 1 },
    { origin: 'http://127.0.0.1:3000', key: 'totoro_theme_mode_v1', value: 'dark', order: 1 },
  ])
  assert.deepEqual(Object.keys(planned.entries).sort(), ['mp_device_profile', 'totoro_theme_mode_v1'])
  assert.equal(planned.considered, 2)
})

test('localImport：同一文件里旧值新值都活着时，按写入序号取最新（只比 order 会挑到旧的）', () => {
  // 真机现场：同一个 leveldb 里 mp_track_library_v1 有 23 条与 5 条两份，旧的先写、新的后写；
  // 若只按"文件新旧"比较，两条 order 相同 ⇒ 先出现的那条被当成结果（挑中了 5 条那份）
  const sameFile = [
    { origin: 'http://localhost:3309', key: 'mp_track_library_v1', value: '[]', order: 7, seq: 10 },
    { origin: 'http://localhost:3309', key: 'mp_track_library_v1', value: '["x","y"]', order: 7, seq: 99 },
  ]
  assert.equal(planImport(sameFile).entries.mp_track_library_v1, '["x","y"]', '序号大的胜出')

  // 反过来写（新值在后、序号更大）也必须取新值，不能取"最后出现的那条"以外的东西
  const reversed = [
    { origin: 'http://localhost:3309', key: 'mp_track_library_v1', value: '["x","y"]', order: 7, seq: 99 },
    { origin: 'http://localhost:3309', key: 'mp_track_library_v1', value: '[]', order: 7, seq: 10 },
  ]
  assert.equal(planImport(reversed).entries.mp_track_library_v1, '["x","y"]', '顺序不影响结果')
})

test('localImport：给了当前 origin 就只从它取值（老端口更新也不覆盖正在用的那份）', () => {
  const records = [
    // 老端口：更新到 11-30 的 23 条，文件更新（order 更大）
    { origin: 'http://127.0.0.1:3000', key: 'mp_track_library_v1', value: '[23 条]', order: 90 },
    // 用户此刻在用的端口：今晚导入的 22 条
    { origin: 'http://localhost:3309', key: 'mp_track_library_v1', value: '[22 条]', order: 10 },
  ]
  const planned = planImport(records, { currentOrigin: 'http://localhost:3309' })
  assert.equal(planned.entries.mp_track_library_v1, '[22 条]', '当前 origin 优先，即使它文件更旧')
  assert.equal(planned.pickedFromCurrent, true)

  // 不给 origin（旧行为）⇒ 仍是文件新者胜
  assert.equal(planImport(records).entries.mp_track_library_v1, '[23 条]')
})

test('localImport：当前 origin 只收窄取值，不阻断"它没有的键从别的 origin 补"', () => {
  const planned = planImport(
    [
      { origin: 'http://localhost:4100', key: 'mp_device_profile', value: 'android-new', order: 5 },
      { origin: 'http://127.0.0.1:3000', key: 'mp_track_library_v1', value: '[旧库]', order: 1 },
      { origin: 'http://127.0.0.1:3000', key: 'totoro_theme_mode_v1', value: 'dark', order: 1 },
    ],
    { currentOrigin: 'http://localhost:4100' },
  )
  assert.equal(planned.entries.mp_device_profile, 'android-new', '当前 origin 的值')
  assert.equal(planned.entries.mp_track_library_v1, '[旧库]', '当前 origin 没有的键仍从旧 origin 迁移')
  assert.equal(planned.entries.totoro_theme_mode_v1, 'dark')
})

test('localImport：当前 origin 里该键被删了，就不导入它（删除优先于别处的旧值）', () => {
  const planned = planImport(
    [
      { origin: 'http://localhost:4100', key: 'mp_track_library_v1', value: null, order: 5, seq: 1 },
      { origin: 'http://127.0.0.1:3000', key: 'mp_track_library_v1', value: '[旧库]', order: 1 },
    ],
    { currentOrigin: 'http://localhost:4100' },
  )
  assert.equal('mp_track_library_v1' in planned.entries, false)
})
