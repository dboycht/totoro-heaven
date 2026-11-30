/**
 * 配速曲线可视化数据（2026-11-30，用户口径「配速曲线可视化」）
 *
 * 图只是"看得见的形状"，但如果算错，用户会照着错图去选参数。钉四件事：
 *   ① 匀速 + 无抖动 ⇒ 一条水平线（且等于基准配速）；
 *   ② 形状方向与纯模块一致（慢启动起跑最慢、负分割单调变快……）；
 *   ③ 阴影带（±1σ）包住中位线，宽度随 σ 增大、σ=0 时退化成一条线；
 *   ④ 投影进 SVG：不出绘图区、纵向是"配速越大越靠上"。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PACE_CHART_FALLBACK_SEC_PER_KM,
  buildPaceCurveSeries,
  projectPaceSeries,
} from '../../utils/mp/paceCurveChart.ts'
import { PACE_CURVES } from '../../utils/mp/paceCurve.ts'

test('匀速 + 无抖动 ⇒ 水平线，且等于基准配速', () => {
  const s = buildPaceCurveSeries({ baseSecPerKm: 360, curve: 'flat', depth: 0.1, jitter: 0 })
  assert.equal(s.points.length, 81)
  for (const p of s.points) {
    assert.ok(Math.abs(p.paceSecPerKm - 360) < 1e-6, `匀速应恒为 360，实际 ${p.paceSecPerKm}`)
    assert.ok(Math.abs(p.fastSecPerKm - p.paceSecPerKm) < 1e-6, 'σ=0 时阴影带应退化成线')
    assert.ok(Math.abs(p.slowSecPerKm - p.paceSecPerKm) < 1e-6)
  }
  assert.ok(s.spreadPct < 1e-6, '匀速的幅度应为 0')
  assert.equal(s.startSecPerKm, 360)
  assert.equal(s.endSecPerKm, 360)
  // σ=0 ⇒ 抽样痕迹也应是一条水平线（没有随机抖动就没有毛刺）
  assert.equal(s.trace.length, s.points.length)
  for (const p of s.trace) assert.ok(Math.abs(p.paceSecPerKm - 360) < 1e-6, `σ=0 时痕迹应恒为 360，实际 ${p.paceSecPerKm}`)
})

/**
 * 🆕 2026-11-30（用户口径「曲线有点平滑了，添加一些随机抖动」）：
 * 图上画的是**一条抽样痕迹**（与生成器同一条 OU），不是只有理想化的计划线。
 */
test('抽样痕迹：同 seed 一致、换 seed 就不同、围绕计划线波动、ρ 越大越平滑', () => {
  const mk = (seed: number, rho = 0.88) =>
    buildPaceCurveSeries({ baseSecPerKm: 360, curve: 'natural', depth: 0.1, jitter: 0.1, rho, seed, samples: 121 })

  const a = mk(20261130)
  const b = mk(20261130)
  const c = mk(42)
  assert.deepEqual(a.trace, b.trace, '同 seed 必须逐点一致（图可复现）')
  assert.notDeepEqual(a.trace, c.trace, '换 seed 应得到另一条痕迹（「换一条」按钮才有意义）')

  // 痕迹必须**有毛刺**：相邻点的变化明显大于平滑计划线（否则又变成"平滑"了）
  const jitterOf = (xs: number[]) => {
    let sum = 0
    for (let i = 1; i < xs.length; i++) sum += Math.abs(xs[i]! - xs[i - 1]!)
    return sum / (xs.length - 1)
  }
  const traceJitter = jitterOf(a.trace.map((p) => p.paceSecPerKm))
  const planJitter = jitterOf(a.points.map((p) => p.paceSecPerKm))
  assert.ok(traceJitter > planJitter * 2, `痕迹应比计划线毛糙（痕迹 ${traceJitter.toFixed(2)} vs 计划 ${planJitter.toFixed(2)}）`)

  // 均值仍围绕基准（OU 是均值回复过程，不该整体漂走）
  const mean = a.trace.reduce((acc, p) => acc + p.paceSecPerKm, 0) / a.trace.length
  assert.ok(Math.abs(mean - 360) < 360 * 0.08, `痕迹均值 ${mean.toFixed(1)} 偏离基准 360 太多`)

  // 边界：夹在生成器的 [0.72, 1.32] 内 ⇒ 配速不会飞出 [360/1.32, 360/0.72]
  for (const p of a.trace) {
    assert.ok(p.paceSecPerKm >= 360 / 1.32 - 1e-6 && p.paceSecPerKm <= 360 / 0.72 + 1e-6, `配速 ${p.paceSecPerKm} 超出夹紧范围`)
  }

  // ρ 越大越平滑（同样的 σ、同样的 seed）
  const smooth = mk(20261130, 0.97)
  const rough = mk(20261130, 0.55)
  assert.ok(jitterOf(smooth.trace.map((p) => p.paceSecPerKm)) < jitterOf(rough.trace.map((p) => p.paceSecPerKm)), 'ρ 越大，痕迹应越平滑')
})

/**
 * 🆕 2026-11-30（用户第二轮口径「小抖动，不是全是毛刺」）：
 * 图上那条线要**略带起伏**，不是原始逐点噪声。平滑窗口把毛刺压掉、保留慢漂。
 */
test('痕迹平滑：窗口越大越平；均值不漂；同 seed 仍可复现', () => {
  const mk = (smooth: number) =>
    buildPaceCurveSeries({ baseSecPerKm: 360, curve: 'natural', depth: 0.1, jitter: 0.1, rho: 0.88, seed: 20261130, samples: 121, smooth })
  const rough = mk(0)
  const mild = mk(11)
  const softer = mk(21)
  const roughness = (s: ReturnType<typeof mk>) =>
    s.trace.reduce((acc, p, i) => (i ? acc + Math.abs(p.paceSecPerKm - s.trace[i - 1]!.paceSecPerKm) : acc), 0) / (s.trace.length - 1)
  assert.ok(roughness(mild) < roughness(rough), `窗口 11 应比不滑更平（${roughness(mild).toFixed(3)} vs ${roughness(rough).toFixed(3)}）`)
  assert.ok(roughness(softer) < roughness(mild), `窗口 21 应比 11 更平（${roughness(softer).toFixed(3)} vs ${roughness(mild).toFixed(3)}）`)

  // 平滑之后仍要"有起伏"（不许滑成一条直线）
  assert.ok(roughness(mild) > 0.05, `平滑后仍应有起伏，实测 ${roughness(mild).toFixed(3)}`)

  // 均值不漂（平滑是线性滤波，均值应基本不变）
  const mean = (s: ReturnType<typeof mk>) => s.trace.reduce((a, p) => a + p.paceSecPerKm, 0) / s.trace.length
  assert.ok(Math.abs(mean(mild) - mean(rough)) < 1, `平滑前后均值应一致（${mean(rough).toFixed(2)} vs ${mean(mild).toFixed(2)}）`)

  // 同 seed + 同窗口 ⇒ 逐点一致（「换一条」之外必须可复现）
  assert.deepEqual(mk(11).trace, mild.trace)
})

test('形状方向：慢启动起跑最慢、负分割单调变快、正分割单调变慢、中段加速中点最快', () => {
  const warm = buildPaceCurveSeries({ baseSecPerKm: 360, curve: 'warmup', depth: 0.12 })
  assert.ok(warm.startSecPerKm > warm.endSecPerKm, `慢启动：起跑 ${warm.startSecPerKm.toFixed(1)} 应慢于终点 ${warm.endSecPerKm.toFixed(1)}`)

  const neg = buildPaceCurveSeries({ baseSecPerKm: 360, curve: 'negative', depth: 0.12 })
  for (let i = 1; i < neg.points.length; i++) {
    assert.ok(neg.points[i]!.paceSecPerKm <= neg.points[i - 1]!.paceSecPerKm + 1e-6, '负分割应单调变快（配速数值单调减小）')
  }

  const pos = buildPaceCurveSeries({ baseSecPerKm: 360, curve: 'positive', depth: 0.12 })
  for (let i = 1; i < pos.points.length; i++) {
    assert.ok(pos.points[i]!.paceSecPerKm >= pos.points[i - 1]!.paceSecPerKm - 1e-6, '正分割应单调变慢')
  }

  const surge = buildPaceCurveSeries({ baseSecPerKm: 360, curve: 'surge', depth: 0.12 })
  assert.ok(surge.midSecPerKm < surge.startSecPerKm, '中段加速：中点应比起跑快')
  assert.ok(surge.midSecPerKm < surge.endSecPerKm, '中段加速：中点应比终点快')
})

test('阴影带：包住中位线，宽度随 σ 增大；σ 越界被夹紧', () => {
  for (const curve of PACE_CURVES.map((c) => c.id)) {
    const s = buildPaceCurveSeries({ baseSecPerKm: 360, curve, depth: 0.1, jitter: 0.1 })
    for (const p of s.points) {
      assert.ok(p.fastSecPerKm <= p.paceSecPerKm + 1e-6, `${curve}: 快边界应 ≤ 中位线`)
      assert.ok(p.slowSecPerKm >= p.paceSecPerKm - 1e-6, `${curve}: 慢边界应 ≥ 中位线`)
    }
  }
  const thin = buildPaceCurveSeries({ baseSecPerKm: 360, curve: 'flat', jitter: 0.02 })
  const thick = buildPaceCurveSeries({ baseSecPerKm: 360, curve: 'flat', jitter: 0.1 })
  const width = (s: ReturnType<typeof buildPaceCurveSeries>) => s.points[0]!.slowSecPerKm - s.points[0]!.fastSecPerKm
  assert.ok(width(thick) > width(thin), 'σ 越大阴影带越宽')
  // 越界 σ（0.5）也不会把速度系数压到 0 以下（配速不会变成 Infinity/NaN）
  const wild = buildPaceCurveSeries({ baseSecPerKm: 360, curve: 'flat', jitter: 0.5 })
  for (const p of wild.points) assert.ok(Number.isFinite(p.paceSecPerKm) && Number.isFinite(p.slowSecPerKm))
})

test('兜底与边界：基准配速非法 ⇒ 6\'00"/km；采样点数被夹住；幅度 0 ⇒ 恒为基准', () => {
  const fallback = buildPaceCurveSeries({ baseSecPerKm: 0, curve: 'warmup', depth: 0.1 })
  assert.equal(fallback.baseSecPerKm, PACE_CHART_FALLBACK_SEC_PER_KM)
  const nan = buildPaceCurveSeries({ baseSecPerKm: Number.NaN, curve: 'warmup', depth: 0.1 })
  assert.equal(nan.baseSecPerKm, PACE_CHART_FALLBACK_SEC_PER_KM)

  assert.equal(buildPaceCurveSeries({ samples: 1 }).points.length, 9, '采样点下限 9')
  assert.equal(buildPaceCurveSeries({ samples: 9999 }).points.length, 401, '采样点上限 401')

  const noDepth = buildPaceCurveSeries({ baseSecPerKm: 360, curve: 'warmup', depth: 0 })
  for (const p of noDepth.points) assert.ok(Math.abs(p.paceSecPerKm - 360) < 1e-6)
})

test('投影：所有点落在绘图区内；配速越大（越慢）⇒ y 越小（越靠上）', () => {
  const s = buildPaceCurveSeries({ baseSecPerKm: 360, curve: 'warmup', depth: 0.12, jitter: 0.06 })
  const box = { width: 560, height: 168 }
  const p = projectPaceSeries(s, box)
  const pad = { left: 46, right: 10, top: 10, bottom: 20 }
  for (const pt of [...p.line, ...p.band]) {
    assert.ok(pt.x >= pad.left - 1e-6 && pt.x <= box.width - pad.right + 1e-6, `x=${pt.x} 越界`)
    assert.ok(pt.y >= pad.top - 1e-6 && pt.y <= box.height - pad.bottom + 1e-6, `y=${pt.y} 越界`)
  }
  // 起跑最慢（配速最大）⇒ 其 y 必须是全程最小（最靠上）
  const startY = p.line[0]!.y
  assert.ok(startY < p.line[p.line.length - 1]!.y, '慢启动的起跑应画在终点上方（越往上越慢）')
  assert.equal(p.yTicks.length, 3)
  assert.ok(p.yMax > p.yMin)
})