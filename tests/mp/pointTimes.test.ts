/**
 * 轨迹点时间字段回归守卫（2026-09-17 补 —— 健壮化 A「安全网」）
 *
 * 为什么单独一个文件：`withPointTimes()` 是 **E33 那次事故的修复点** ——
 * 明细轨迹的点缺 `time` → 服务端回 `code:"1" GPS位置为空！` → 整条明细被拒 →
 * 云端 `pointList=null` → 详情页地图没有轨迹（真跑那条有 1121 个点）。
 *
 * 之前只有 `submitPayload.test.ts` 从"报文层面"间接覆盖（3 个键 + 格式 + 首末点），
 * 而**函数本身的边界**（空数组 / 单点 / 点数与时长不匹配 / 单调性 / 跨零点回绕）没有守卫。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { formatClock, withPointTimes } from '../../utils/mp/runData.ts'
import { distanceMeters } from '../../utils/mp/routeSimilarity.ts'

const point = (i: number) => ({ latitude: 31.9 + i * 0.00001, longitude: 118.78 + i * 0.00001 })
const DAY = new Date(2026, 8, 16, 6, 30, 0).getTime() // 2026-09-16 06:30:00 本地

test('withPointTimes：空数组返回空数组（不抛、不产生 NaN 时间）', () => {
  assert.deepEqual(withPointTimes([], DAY, 600), [])
})

test('withPointTimes：单点也能拿到合法时间（= 起跑时刻，不是 NaN/Invalid）', () => {
  const [only] = withPointTimes([{ latitude: 31.9, longitude: 118.78 }], DAY, 600)
  assert.equal(only?.time, '2026-09-16 06:30:00')
  assert.match(only!.time, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
})

test('withPointTimes：首点=起跑时刻、末点=起跑+时长（与报文口径一致）', () => {
  const duration = 960
  const pts = Array.from({ length: 4 }, (_, i) => point(i))
  const out = withPointTimes(pts, DAY, duration)
  assert.equal(out.length, 4)
  assert.equal(out[0]!.time, '2026-09-16 06:30:00')
  assert.equal(out[out.length - 1]!.time, '2026-09-16 06:46:00') // 06:30 + 16 分钟
})

test('withPointTimes：点数 = 时长+1 时严格 1 秒 1 点（~1Hz，与真机采样一致）', () => {
  const duration = 30
  const pts = Array.from({ length: duration + 1 }, (_, i) => point(i))
  const out = withPointTimes(pts, DAY, duration)
  const seconds = out.map((p) => Number(p.time.slice(17, 19)))
  for (let i = 1; i < seconds.length; i++) {
    assert.equal(seconds[i]! - seconds[i - 1]!, 1, `第 ${i} 段不是 1 秒：${out[i - 1]!.time} → ${out[i]!.time}`)
  }
})

test('withPointTimes：每点都带 YYYY-MM-DD HH:mm:ss 与 timestamp，且单调不减（对齐 v74 getCurrentTime）', () => {
  const pts = Array.from({ length: 121 }, (_, i) => point(i))
  const out = withPointTimes(pts, DAY, 120)
  for (const p of out) {
    assert.match(p.time, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
    assert.equal(typeof p.timestamp, 'number')
  }
  for (let i = 1; i < out.length; i++) {
    assert.ok(out[i]!.time >= out[i - 1]!.time, `时间回退：${out[i - 1]!.time} → ${out[i]!.time}`)
  }
})

test('withPointTimes：原坐标字段原样保留，且不修改传入数组（纯函数）', () => {
  const pts = [point(0), point(1)]
  const snapshot = JSON.stringify(pts)
  const out = withPointTimes(pts, DAY, 10)
  assert.equal(JSON.stringify(pts), snapshot, '入参被修改了')
  assert.equal(out[0]!.latitude, pts[0]!.latitude)
  assert.equal(out[0]!.longitude, pts[0]!.longitude)
})

test('v74 点时间带完整日期：跨零点后日期 +1、时间递增', () => {
  const start = new Date(2026, 8, 16, 23, 59, 30).getTime()
  const out = withPointTimes([point(0), point(1), point(2)], start, 120)
  assert.equal(out[0]!.time, '2026-09-16 23:59:30')
  assert.equal(out[2]!.time, '2026-09-17 00:01:30')
  assert.ok(out[2]!.time > out[0]!.time)
})

test('formatClock：补零到 HH:mm:ss（0 点 / 个位数分钟都补）', () => {
  assert.equal(formatClock(new Date(2026, 8, 16, 0, 5, 7).getTime()), '00:05:07')
  assert.equal(formatClock(new Date(2026, 8, 16, 23, 59, 59).getTime()), '23:59:59')
})

/**
 * 🆕 2026-11-30（真实路径"断点补时"）：归档只有坐标、没有逐点时间，
 * 回放时若按序号均分，一个 30~90 m 的 GPS 断点会被压进 1~2 秒 ⇒ 几十 m/s 的飞点。
 *
 * 判据：超过阈值的段按**全程平均速度**折算秒数，其余段均分剩余时间；总时长与首末点不变。
 */
const atMeters = (m: number) => ({ latitude: 31.9 + m / 111320, longitude: 118.78 })
/** 造一条：200 段 3 m + 一段 30 m 断点（总长 630 m）。span=252 s ⇒ 平均 2.5 m/s */
const gapPath = () => {
  const pts = [atMeters(0)]
  let m = 0
  for (let i = 0; i < 100; i++) pts.push(atMeters((m += 3)))
  pts.push(atMeters((m += 30))) // 断点段
  for (let i = 0; i < 100; i++) pts.push(atMeters((m += 3)))
  return pts
}

test('withPointTimes：断点按平均速度补时（不再把 30 m 压进 1 秒）', () => {
  const pts = gapPath()
  const span = 252 // 630 m ÷ 2.5 m/s
  const out = withPointTimes(pts, DAY, span)
  assert.equal(out.length, pts.length)
  assert.equal(out[0]!.time, '2026-09-16 06:30:00')
  const startS = (t: string) => {
    const [h, m, s] = t.slice(-8).split(':').map(Number)
    return h! * 3600 + m! * 60 + s!
  }
  const t0 = startS(out[0]!.time)
  // 末点必须正好 = 起跑 + 时长
  assert.equal(startS(out[out.length - 1]!.time) - t0, span)

  // 逐段隐含速度：断点段应≈ 2.5 m/s（而不是 30 倍），普通段也在合理范围
  const speeds: number[] = []
  for (let i = 1; i < out.length; i++) {
    const d = distanceMeters(out[i - 1]!.latitude, out[i - 1]!.longitude, out[i]!.latitude, out[i]!.longitude)
    const dt = startS(out[i]!.time) - startS(out[i - 1]!.time)
    speeds.push(dt > 0 ? d / dt : 0)
  }
  const gapIdx = 100 // 第 100 段就是那个 30 m 断点
  assert.ok(Math.abs(speeds[gapIdx]! - 2.5) / 2.5 < 0.2, `断点段速度 ${speeds[gapIdx]!.toFixed(2)} m/s 应≈ 2.5`)
  assert.ok(speeds[gapIdx]! < 12, `断点段速度 ${speeds[gapIdx]!.toFixed(2)} 仍是飞点`)
  // 普通段（3 m）也落在平均速度附近，且没有任何一段超过 12 m/s
  assert.ok(Math.max(...speeds) < 12, `出现飞点：最大 ${Math.max(...speeds).toFixed(2)} m/s`)
  assert.ok(speeds.every((v) => v > 0.5), '出现了 0 速度段（时间没推进）')
})

test('withPointTimes：等间隔点（生成轨迹）与旧口径逐点一致；关掉阈值即回到等分', () => {
  // 3 m 间隔 ⇒ 全部低于阈值 ⇒ 应与"按序号均分"完全相同
  const pts = Array.from({ length: 101 }, (_, i) => atMeters(i * 3))
  const out = withPointTimes(pts, DAY, 300)
  for (let i = 0; i < pts.length; i++) {
    const expected = new Date(DAY + Math.round((300 * i) / (pts.length - 1)) * 1000)
    const hh = String(expected.getHours()).padStart(2, '0')
    const mm = String(expected.getMinutes()).padStart(2, '0')
    const ss = String(expected.getSeconds()).padStart(2, '0')
    const date = `${expected.getFullYear()}-${String(expected.getMonth() + 1).padStart(2, '0')}-${String(expected.getDate()).padStart(2, '0')}`
    assert.equal(out[i]!.time, `${date} ${hh}:${mm}:${ss}`, `第 ${i} 点与等分口径不一致`)
  }

  // 显式关掉 ⇒ 断点段又被压回 1 秒级（旧的错误行为，仅用于对照）
  const withGap = gapPath()
  const naive = withPointTimes(withGap, DAY, 252, { gapThresholdM: Infinity })
  const s = (t: string) => {
    const [h, m, sec] = t.slice(-8).split(':').map(Number)
    return h! * 3600 + m! * 60 + sec!
  }
  const dt = s(naive[101]!.time) - s(naive[100]!.time)
  assert.ok(dt <= 2, `关掉阈值后断点段应被压到 1~2 秒，实际 ${dt} 秒（这正是要修的问题）`)
})

test('withPointTimes：断点太慢/点数太少时退回等分（绝不产出负时长）', () => {
  // 极长断点 + 极短时长 ⇒ 断点折算会把时长吃光 ⇒ 必须退回等分
  const pts = [atMeters(0), atMeters(3), atMeters(200), atMeters(203)]
  const out = withPointTimes(pts, DAY, 10)
  assert.equal(out.length, 4)
  const s = (t: string) => {
    const [h, m, sec] = t.slice(-8).split(':').map(Number)
    return h! * 3600 + m! * 60 + sec!
  }
  for (let i = 1; i < out.length; i++) assert.ok(s(out[i]!.time) >= s(out[i - 1]!.time), '时间回退')
  assert.equal(s(out[out.length - 1]!.time) - s(out[0]!.time), 10)
})
