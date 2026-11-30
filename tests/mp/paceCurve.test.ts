/**
 * 配速曲线（全程速度轮廓）单测 —— 2026-11-30，用户口径「配速曲线 + 两个滑杆」
 *
 * 为什么值得单独钉：曲线是**乘性**的，只要均值不为 1，"慢启动"就会顺带把整场平均配速拉慢
 * ⇒ 时长窗、里程、拟合度全跟着动（服务端按 `usedTime` 判窗口）。
 * 所以这里先钉死"形状像不像"，再钉死"总账不变"。
 *
 * 四条判据：
 *   ① 预设表与参数归一化（坏值回落默认，绝不抛错）；
 *   ② 形状方向：慢启动前段慢、负分割后段快、正分割后段慢、中段加速在中点最快；
 *   ③ **零均值**：每个预设归一化后采样均值 = 1（±0.5%）；
 *   ④ 接进生成器后：总里程不变、同 seed 可复现、不产生飞点、慢启动确实"前疏后密"。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_PACE_CURVE,
  PACE_CURVES,
  PACE_CURVE_DEPTH_DEFAULT,
  PACE_CURVE_DEPTH_MAX,
  PACE_CURVE_DEPTH_MIN,
  SPEED_JITTER_DEFAULT,
  SPEED_JITTER_MAX,
  SPEED_JITTER_MIN,
  SPEED_RHO_DEFAULT,
  SPEED_RHO_MAX,
  SPEED_RHO_MIN,
  clampPaceCurveDepth,
  clampSpeedJitter,
  clampSpeedRho,
  envelopeMean,
  normalizePaceCurveId,
  normalizedSpeedEnvelope,
  rawSpeedEnvelope,
} from '../../utils/mp/paceCurve.ts'
import { generateCorridorRoute } from '../../utils/mp/generateRoute.ts'
import { distanceMeters } from '../../utils/mp/routeSimilarity.ts'

test('预设表：flat 必须存在、id 唯一；默认 = 休闲典型（2026-11-30 用户截图定的默认参数）', () => {
  assert.equal(DEFAULT_PACE_CURVE, 'natural')
  // 默认参数：±9% / σ=6% / ρ=0.70（2026-11-30 定稿）
  assert.equal(PACE_CURVE_DEPTH_DEFAULT, 0.09)
  assert.equal(SPEED_JITTER_DEFAULT, 0.06)
  assert.equal(SPEED_RHO_DEFAULT, 0.7)
  const ids = PACE_CURVES.map((c) => c.id)
  assert.equal(new Set(ids).size, ids.length, `预设 id 重复：${ids.join(', ')}`)
  assert.ok(ids.includes('flat'), '缺少 flat（"关掉曲线形状"的安全默认）')
  for (const c of PACE_CURVES) {
    assert.ok(c.label.length > 0, `${c.id} 缺 label`)
    assert.ok(c.note.length > 0, `${c.id} 缺 note`)
  }
})

test('参数归一化：夹紧 + 步长取整；坏值一律回落默认（不许抛）', () => {
  assert.equal(clampPaceCurveDepth(0.5), PACE_CURVE_DEPTH_MAX)
  assert.equal(clampPaceCurveDepth(-1), PACE_CURVE_DEPTH_MIN)
  assert.equal(clampPaceCurveDepth(0.064), 0.06)
  assert.equal(clampPaceCurveDepth(Number.NaN), PACE_CURVE_DEPTH_DEFAULT)
  assert.equal(clampPaceCurveDepth('0.08'), 0.08)
  assert.equal(clampSpeedJitter(5), SPEED_JITTER_MAX)
  assert.equal(clampSpeedJitter(-5), SPEED_JITTER_MIN)
  assert.equal(clampSpeedJitter(NaN), SPEED_JITTER_DEFAULT)
  assert.equal(clampSpeedRho(0.2), SPEED_RHO_MIN)
  assert.equal(clampSpeedRho(2), SPEED_RHO_MAX)
  assert.equal(clampSpeedRho(NaN), SPEED_RHO_DEFAULT)
  // 十进制步长不许漏出 0.30000000000000004 这种尾巴（会显示成 30.000000000000004%）
  assert.equal(clampSpeedJitter(0.12), 0.12)
  assert.equal(clampSpeedJitter(0.07), 0.07)
  assert.equal(clampSpeedJitter(0.3), SPEED_JITTER_MAX, '0.3 超过上限 ⇒ 夹到 0.2')
  assert.equal(normalizePaceCurveId('negative'), 'negative')
  assert.equal(normalizePaceCurveId('nope'), DEFAULT_PACE_CURVE)
  assert.equal(normalizePaceCurveId(undefined), DEFAULT_PACE_CURVE)
})

test('形状方向：慢启动前段慢、负分割后段快、正分割后段慢、中段加速在中点最快', () => {
  const d = 0.12
  // flat：处处 1
  for (const t of [0, 0.25, 0.5, 0.75, 1]) assert.equal(rawSpeedEnvelope(t, 'flat', d), 1)

  // 慢启动：t=0 最慢，平滑收敛到 1（**不再**在某一点突然切换 —— 用户 2026-11-30 反馈"突兀"）
  assert.ok(rawSpeedEnvelope(0, 'warmup', d) < rawSpeedEnvelope(0.1, 'warmup', d), '慢启动应从最慢开始加速')
  assert.ok(rawSpeedEnvelope(0.1, 'warmup', d) < rawSpeedEnvelope(0.35, 'warmup', d), '过渡应是渐变')
  assert.equal(rawSpeedEnvelope(1, 'warmup', d), 1, '过渡完成后回到 1')
  for (let i = 1; i <= 40; i++) {
    assert.ok(rawSpeedEnvelope(i / 40, 'warmup', d) >= rawSpeedEnvelope((i - 1) / 40, 'warmup', d) - 1e-12, '慢启动应单调不减（不许来回抖）')
  }

  // 休闲典型：起跑偏慢 + 末段掉速（两端都低于中段）
  const nat = (t: number) => rawSpeedEnvelope(t, 'natural', d)
  assert.ok(nat(0) < nat(0.4), '休闲典型：起跑应慢于中段')
  assert.ok(nat(1) < nat(0.5), '休闲典型：末段应慢于中段')

  // 负分割：单调升；正分割：单调降
  assert.ok(rawSpeedEnvelope(0, 'negative', d) < rawSpeedEnvelope(1, 'negative', d))
  assert.ok(rawSpeedEnvelope(0, 'positive', d) > rawSpeedEnvelope(1, 'positive', d))
  for (let i = 1; i <= 40; i++) {
    assert.ok(rawSpeedEnvelope(i / 40, 'negative', d) >= rawSpeedEnvelope((i - 1) / 40, 'negative', d) - 1e-12)
    assert.ok(rawSpeedEnvelope(i / 40, 'positive', d) <= rawSpeedEnvelope((i - 1) / 40, 'positive', d) + 1e-12)
  }

  // 中段加速：中点最高，两端回到 1
  const mid = rawSpeedEnvelope(0.5, 'surge', d)
  assert.ok(mid > rawSpeedEnvelope(0, 'surge', d), '中段加速应比起点快')
  assert.ok(mid > rawSpeedEnvelope(1, 'surge', d), '中段加速应比终点快')
  assert.ok(rawSpeedEnvelope(0, 'surge', d) < 1.001 && rawSpeedEnvelope(1, 'surge', d) > 0.999)
})

test('平滑度：每个预设逐点变化足够小 —— 图上不能出现折角（用户 2026-11-30 反馈"突兀"）', () => {
  const d = 0.12
  const n = 1000
  for (const c of PACE_CURVES) {
    let maxStep = 0
    for (let i = 1; i <= n; i++) {
      maxStep = Math.max(maxStep, Math.abs(rawSpeedEnvelope(i / n, c.id, d) - rawSpeedEnvelope((i - 1) / n, c.id, d)))
    }
    // 分段线性（旧实现）在拐点处会有一个 0.2d 级的跳变；平滑函数每 0.1% 步长的变化应远小于它
    assert.ok(maxStep < 0.0015, `${c.id} 逐点最大变化 ${maxStep.toFixed(5)} 过大 ⇒ 曲线有折角`)
  }
})

test('零均值：每个预设归一化后采样均值 = 1（±0.5%）—— 这决定"总时长不变"', () => {
  for (const c of PACE_CURVES) {
    const mean = envelopeMean(c.id, 0.12)
    let sum = 0
    const n = 400
    for (let i = 0; i <= n; i++) sum += normalizedSpeedEnvelope(i / n, c.id, 0.12, mean)
    const avg = sum / (n + 1)
    assert.ok(Math.abs(avg - 1) <= 0.005, `${c.id} 归一化后均值 ${avg.toFixed(4)} 应为 1`)
    // 边界：曲线幅度 ≤0.15 时系数不应超出生成器的夹紧区间
    for (let i = 0; i <= 40; i++) {
      const f = normalizedSpeedEnvelope(i / 40, c.id, PACE_CURVE_DEPTH_MAX, envelopeMean(c.id, PACE_CURVE_DEPTH_MAX))
      assert.ok(f > 0.6 && f < 1.4, `${c.id} 在 t=${(i / 40).toFixed(2)} 处系数 ${f.toFixed(3)} 越界`)
    }
  }
})

/** 一条 400 m 直线（闭合后往返）用来量点距分布 */
const STRAIGHT = [
  { latitude: 32, longitude: 118 },
  { latitude: 32 + 400 / 111320, longitude: 118 },
]

/** 逐点步长（米） */
const stepsOf = (points: { latitude: string; longitude: string }[]): number[] => {
  const out: number[] = []
  for (let i = 1; i < points.length; i++) {
    out.push(distanceMeters(Number(points[i - 1]!.latitude), Number(points[i - 1]!.longitude), Number(points[i]!.latitude), Number(points[i]!.longitude)))
  }
  return out
}
const meanOf = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)

test('生成器接线：慢启动 ⇒ 前 25% 的点距明显小于后 25%（关掉随机抖动，只看形状）', () => {
  // 关掉高频抖动，避免它把形状淹掉
  const warm = generateCorridorRoute(STRAIGHT, {
    targetKm: 1,
    stepM: 3,
    seed: 20261130,
    drift: true,
    smoothRoute: 0,
    speedJitterRatio: 0,
    paceCurve: 'warmup',
    paceCurveDepth: 0.12,
  })
  const steps = stepsOf(warm.points)
  /**
   * ⚠️ 判据取"前 5% 的步 vs 后 10% 的步"，**不是** 25%：
   * 慢启动的偏慢窗口是 `t < 20%`（按**里程进度**），而点按**时间**均分 —— 前 25% 的步已经覆盖约 23% 的里程，
   * 把慢的那一段稀释掉了（实测 2.88 vs 3.00，只有 4%，会假红）。
   */
  const nEarly = Math.max(3, Math.floor(steps.length * 0.05))
  const nLate = Math.max(3, Math.floor(steps.length * 0.1))
  const early = meanOf(steps.slice(0, nEarly))
  const late = meanOf(steps.slice(steps.length - nLate))
  assert.ok(early < late * 0.95, `慢启动应前慢后快：前 5% 平均 ${early.toFixed(2)} m，后 10% ${late.toFixed(2)} m`)

  // 对照：匀速 + 无抖动 ⇒ 前后均值几乎相等（最后一步是收尾，排除）
  const flat = generateCorridorRoute(STRAIGHT, {
    targetKm: 1,
    stepM: 3,
    seed: 20261130,
    drift: true,
    smoothRoute: 0,
    speedJitterRatio: 0,
    paceCurve: 'flat',
  })
  const fs = stepsOf(flat.points).slice(0, -1)
  const fEarly = meanOf(fs.slice(0, nEarly))
  const fLate = meanOf(fs.slice(fs.length - nLate))
  assert.ok(Math.abs(fEarly - fLate) / fEarly < 0.05, `匀速时前后点距应一致：${fEarly.toFixed(2)} vs ${fLate.toFixed(2)} m`)
})

test('生成器接线：曲线不改变总里程/点数；同 seed 可复现；无飞点', () => {
  const opts = {
    targetKm: 1,
    stepM: 3,
    seed: 20261130,
    drift: true,
    smoothRoute: 0,
    paceCurve: 'negative' as const,
    paceCurveDepth: 0.12,
  }
  const a = generateCorridorRoute(STRAIGHT, opts)
  const b = generateCorridorRoute(STRAIGHT, opts)
  assert.deepEqual(a.points, b.points, '同 seed 必须逐点一致（预览与实发同源）')
  assert.ok(Math.abs(Number(a.km) - 1) < 0.05, `目标 1 km 实际 ${a.km} km（曲线不应改总里程）`)

  // 点数与"匀速"同量级：曲线只改分布，不改总点数
  const flat = generateCorridorRoute(STRAIGHT, { ...opts, paceCurve: 'flat' })
  assert.ok(Math.abs(a.points.length - flat.points.length) <= 3, `点数差异过大：曲线 ${a.points.length} vs 匀速 ${flat.points.length}`)

  const maxStep = Math.max(...stepsOf(a.points))
  assert.ok(maxStep < 12, `最大单步 ${maxStep.toFixed(2)} m ⇒ 会出现飞点（1 秒/点 ⇒ 速度 = 步长）`)
})