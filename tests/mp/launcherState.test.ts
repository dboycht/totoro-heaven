/**
 * 启动器「上次实际端口」记号（2026-12-14，HANDOVER 待办 20）
 *
 * 背景：端口段扫描只认 3000~3020 里的自己；服务被 Windows 系统保留段挤到 3309 时，
 * 第二次双击会打第二份 banner、并把共享解包目录 rmSync 重来 ⇒ 正在服务的实例开始 500。
 * 两个启动器（`pack/sea/launcher.mjs` / `pack/mac/launch.mjs`）import 同一份真源，本测试盯它。
 *
 * 判据（可执行）：
 *   ① 坏 JSON / 缺端口 / 越界端口 ⇒ 一律 null，绝不抛（读坏就当"没有记号"）；
 *   ② origin 只认本机 http(s)://localhost|127.0.0.1:<port>/，端口与 port 不一致时回落到 localhost；
 *   ③ `probeOrder` 第一项是上次端口，与候选段去重、非法值跳过 —— 3309 场景第一项必须是 3309；
 *   ④ 写出去的内容能被自己读回（format → parse 往返一致）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

type StateModule = typeof import('../../pack/sea/launcherState.mjs')

async function importState(): Promise<StateModule> {
  const { join, dirname } = await import('node:path')
  const { existsSync } = await import('node:fs')
  const { pathToFileURL, fileURLToPath } = await import('node:url')
  let dir = dirname(fileURLToPath(import.meta.url))
  let root = ''
  for (let i = 0; i < 6; i++) {
    dir = dirname(dir)
    if (existsSync(join(dir, 'package.json')) && existsSync(join(dir, 'pack', 'sea', 'launcherState.mjs'))) {
      root = dir
      break
    }
  }
  if (!root) throw new Error('找不到仓库根（package.json + pack/sea/launcherState.mjs）')
  return (await import(pathToFileURL(join(root, 'pack', 'sea', 'launcherState.mjs')).href)) as StateModule
}

test('launcherState：正常记号解析出端口与 origin', async () => {
  const { parseLauncherState } = await importState()
  assert.deepEqual(parseLauncherState('{"port":3309,"origin":"http://localhost:3309/"}'), {
    port: 3309,
    origin: 'http://localhost:3309/',
  })
})

test('launcherState：127.0.0.1 的 origin 原样保留（两份 localStorage 不能混）', async () => {
  const { parseLauncherState } = await importState()
  assert.deepEqual(parseLauncherState('{"port":3001,"origin":"http://127.0.0.1:3001/"}'), {
    port: 3001,
    origin: 'http://127.0.0.1:3001/',
  })
})

test('launcherState：origin 缺尾斜杠 / 端口不一致 / 非本机 / 不是字符串 ⇒ 回落 localhost:<port>', async () => {
  const { parseLauncherState } = await importState()
  const fallback = { port: 3310, origin: 'http://localhost:3310/' }
  assert.deepEqual(parseLauncherState('{"port":3310,"origin":"http://localhost:3310"}'), fallback)
  assert.deepEqual(parseLauncherState('{"port":3310,"origin":"http://localhost:3000/"}'), fallback)
  assert.deepEqual(parseLauncherState('{"port":3310,"origin":"http://192.168.1.9:3310/"}'), fallback)
  assert.deepEqual(parseLauncherState('{"port":3310,"origin":null}'), fallback)
})

test('launcherState：坏 JSON / 缺端口 / 越界端口 / 空内容一律 null，绝不抛', async () => {
  const { parseLauncherState } = await importState()
  for (const text of [
    '',
    '   ',
    'not json',
    '{}',
    'null',
    '[]',
    '{"port":0}',
    '{"port":-1}',
    '{"port":65536}',
    '{"port":"3000x"}',
    '{"port":null}',
    '{"port":true}',
  ]) {
    assert.equal(parseLauncherState(text), null, `应判为无记号: ${JSON.stringify(text)}`)
  }
  // 非字符串入参（fs 读失败时调用方直接传 undefined）同样不许抛
  assert.equal(parseLauncherState(undefined as unknown as string), null)
})

test('launcherState：format → parse 往返一致，且不带 origin 时补 localhost', async () => {
  const { formatLauncherState, parseLauncherState } = await importState()
  const text = formatLauncherState({ port: 3309, origin: 'http://127.0.0.1:3309/', pid: 4242, now: 0 })
  assert.deepEqual(parseLauncherState(text), { port: 3309, origin: 'http://127.0.0.1:3309/' })
  assert.match(text, /"pid":4242/)
  assert.match(text, /"savedAt":"1970-01-01T00:00:00.000Z"/)
  const bare = parseLauncherState(formatLauncherState({ port: 3005 }))
  assert.deepEqual(bare, { port: 3005, origin: 'http://localhost:3005/' })
})

test('launcherState：3309 场景 —— 上次端口排在候选段之前', async () => {
  const { probeOrder } = await importState()
  const order = probeOrder({ statePort: 3309, preferred: 3000 })
  assert.equal(order[0], 3309)
  assert.deepEqual(order.slice(1, 4), [3000, 3001, 3002])
  assert.equal(order.at(-1), 3020)
  assert.equal(new Set(order).size, order.length, '不能有重复端口')
})

test('launcherState：上次端口落在候选段里 ⇒ 只出现一次；没有记号 ⇒ 就是候选段', async () => {
  const { probeOrder } = await importState()
  const inSegment = probeOrder({ statePort: 3001, preferred: 3000 })
  assert.equal(inSegment[0], 3001)
  assert.equal(inSegment.filter((p) => p === 3001).length, 1)
  assert.deepEqual(probeOrder({ preferred: 3000 }), Array.from({ length: 21 }, (_, i) => 3000 + i))
  assert.deepEqual(probeOrder({ statePort: 0, preferred: 3000 }).slice(0, 2), [3000, 3001])
})

test('launcherState：quick 模式只探两项（持锁等待期不扫整段）', async () => {
  const { probeOrder } = await importState()
  assert.deepEqual(probeOrder({ statePort: 3309, preferred: 3000, span: 0 }), [3309, 3000])
  assert.deepEqual(probeOrder({ preferred: 3000, span: 0 }), [3000])
})
