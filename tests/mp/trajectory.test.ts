/**
 * 轨迹生成 + 数据自洽测试
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateCorridorRoute, buildTimeline } from '../../utils/mp/generateRoute.ts'
import { calculateRouteSimilarity, pathLengthMeters, distanceMeters, pointToSegmentDistance } from '../../utils/mp/routeSimilarity.ts'
import {
  buildRunStats,
  buildTimeFields,
  findSpeedOutliers,
  formatDuration,
  formatPace,
  parseDuration,
  parsePace,
  estimateKcal,
  estimateSteps,
} from '../../utils/mp/runData.ts'

/** 一条约 500m 的闭合矩形路线（模拟校园跑道） */
const loopRoute = () => {
  const lat0 = 32.0
  const lng0 = 118.0
  const dLat = 100 / 111320
  const dLng = 100 / (111320 * Math.cos((lat0 * Math.PI) / 180))
  return [
    { latitude: lat0, longitude: lng0 },
    { latitude: lat0 + dLat, longitude: lng0 },
    { latitude: lat0 + dLat, longitude: lng0 + dLng },
    { latitude: lat0, longitude: lng0 + dLng },
    { latitude: lat0, longitude: lng0 },
  ]
}

test('generateCorridorRoute：里程接近目标（±5%）', () => {
  const route = loopRoute()
  for (const km of [0.2, 0.5, 1, 2]) {
    const g = generateCorridorRoute(route, { targetKm: km, seed: 42 })
    const actual = Number(g.km)
    assert.ok(Math.abs(actual - km) / km < 0.05, `target=${km} 实际 ${actual} km`)
  }
})

test('generateCorridorRoute：抖动不产生锯齿（轨迹长度≈里程）', () => {
  const route = loopRoute()
  const g = generateCorridorRoute(route, { targetKm: 1, seed: 11 })
  const pts = g.points.map((p) => ({ latitude: p.latitude, longitude: p.longitude }))
  const lenKm = pathLengthMeters(pts) / 1000
  assert.ok(Math.abs(lenKm - 1) / 1 < 0.05, `轨迹长度 ${lenKm.toFixed(3)} km 偏离目标过大`)
})

test('generateCorridorRoute：抖动量级符合设定（不越出走廊）', () => {
  const route = loopRoute()
  const g = generateCorridorRoute(route, { targetKm: 0.6, seed: 13, jitterSigmaM: 2.2 })
  const official = route.map((p) => ({ latitude: p.latitude, longitude: p.longitude }))
  const score = calculateRouteSimilarity(official, g.points, 5, 25)
  assert.ok(score >= 0.95, `拟合度 ${score}`)
})

test('generateCorridorRoute：拟合度 ≥ 0.95（走廊内抖动）', () => {
  const route = loopRoute()
  const g = generateCorridorRoute(route, { targetKm: 0.5, seed: 7 })
  const score = calculateRouteSimilarity(
    route,
    g.points.map((p) => ({ latitude: p.latitude, longitude: p.longitude })),
  )
  assert.ok(score >= 0.95, `实际 ${score}`)
  assert.equal(g.fitDegree, Number(score).toFixed(2))
})

test('generateCorridorRoute：drift 开启后拟合度仍落进 0.97~1.00（2026-09-17 用户改口径）', () => {
  const route = loopRoute()
  const scores = [7, 11, 42, 2026, 20260914].map((seed) => {
    const g = generateCorridorRoute(route, { targetKm: 0.6, seed, drift: true })
    assert.ok(g.driftEpisodes > 0, `seed=${seed} 应至少产生一次精度下降期`)
    const pts = g.points.map((p) => ({ latitude: p.latitude, longitude: p.longitude }))
    return calculateRouteSimilarity(route, pts)
  })
  for (const [i, score] of scores.entries()) {
    // 2026-09-17 口径变更：**拟合度容差是 25 m** ⇒ 想把拟合度压到 0.8x 就必须偏离路线 25 m+（甩出跑道）。
    // 用户拍板"优先看起来在跑道上、接受更高的拟合度"；且本账号 2025 学年真跑记录大多就是 1.00/0.99。
    assert.ok(score >= 0.97, `第 ${i} 个种子的拟合度 ${score} 低于控幅下限 0.97`)
    assert.ok(score <= 1.0, `第 ${i} 个种子的拟合度 ${score} 超出上限 1.00`)
  }
})

/** 点到折线的最短距离（米）——用等距近似（小范围足够精确） */
const distToPolylineM = (p: { latitude: number; longitude: number }, poly: { latitude: number; longitude: number }[]) => {
  let best = Number.POSITIVE_INFINITY
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i - 1]!
    const b = poly[i]!
    const refLat = ((a.latitude + b.latitude) / 2) * (Math.PI / 180)
    const mPerDegLat = 111320
    const mPerDegLng = 111320 * Math.cos(refLat)
    const ax = a.longitude * mPerDegLng
    const ay = a.latitude * mPerDegLat
    const bx = b.longitude * mPerDegLng
    const by = b.latitude * mPerDegLat
    const px = p.longitude * mPerDegLng
    const py = p.latitude * mPerDegLat
    const dx = bx - ax
    const dy = by - ay
    const len2 = dx * dx + dy * dy
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2))
    const qx = ax + t * dx
    const qy = ay + t * dy
    best = Math.min(best, Math.hypot(px - qx, py - qy))
  }
  return best
}

/** 语义别名：到"闭合路线"的最短距离（实现同 `distToPolylineM`，只是读起来更贴合闭环绕圈场景） */
const distToLoopM = distToPolylineM

test('★ generateCorridorRoute：**直道必须是直的**（段内横向偏移近似恒定）—— 2026-09-17 用户要求', () => {
  // 夹具是 100 m 的正方形环：四条边都是**纯直道**，最适合验证"直道不抖"。
  const route = loopRoute()
  for (const seed of [7, 42, 20260914]) {
    const g = generateCorridorRoute(route, { targetKm: 0.8, stepM: 3, seed, drift: true })
    const pts = g.points.map((p) => ({ latitude: Number(p.latitude), longitude: Number(p.longitude) }))
    // 取第一条边（route[0]→route[1]）：收集"走在这条边上"的轨迹点（投影参数 t∈[0.15,0.85] 且离边 <15 m）
    const A = route[0]!
    const B = route[1]!
    const mLat = 111320
    const mLng = 111320 * Math.cos((((A.latitude + B.latitude) / 2) * Math.PI) / 180)
    const ax = A.longitude * mLng, ay = A.latitude * mLat
    const bx = B.longitude * mLng, by = B.latitude * mLat
    const dx = bx - ax, dy = by - ay
    const len2 = dx * dx + dy * dy
    const lat: number[] = []
    for (const p of pts) {
      const px = p.longitude * mLng, py = p.latitude * mLat
      const t = ((px - ax) * dx + (py - ay) * dy) / len2
      if (t < 0.15 || t > 0.85) continue
      const qx = ax + t * dx, qy = ay + t * dy
      const d = Math.hypot(px - qx, py - qy)
      if (d < 15) lat.push(d)
    }
    assert.ok(lat.length > 10, `seed=${seed} 落在第一条边上的点太少（${lat.length}）`)
    const spread = Math.max(...lat) - Math.min(...lat)
    /**
     * 判据拆成两条（2026-09-18 校准；起因：加入"逐圈漂移"后本测试从 1.4 m 变 1.7 m 判失败）：
     *
     * ① **圈内抖动**（旧算法"左右抖动太假"的真问题）：相邻采样点的横向偏移变化必须很小。
     *    真跑实测逐点横向变化约 0.175 m/点；旧算法的"波浪"是 2~3 m 级摆动 ⇒ 这条会爆。
     * ② **整体散布**上限：允许"逐圈漂移"造成的圈间平行错开（上限 2.2 m ⇒ 散布 ≤ ~2.2 m），
     *    但超过 3.5 m 就说明不是"平行错开"而是"歪了"。
     * ⚠️ 只靠 ① 不够（缓慢摆动也能骗过），只靠 ② 会误杀逐圈漂移 ⇒ 两条都要。
     */
    let jitterSum = 0
    let jitterN = 0
    for (let i = 1; i < lat.length; i++) {
      jitterSum += Math.abs(lat[i]! - lat[i - 1]!)
      jitterN++
    }
    const jitterPerStep = jitterN ? jitterSum / jitterN : 0
    assert.ok(jitterPerStep <= 0.4, `seed=${seed} 圈内逐点横向抖动 ${jitterPerStep.toFixed(2)} m/点（>0.4 就是"波浪"，直道看着不直）`)
    assert.ok(spread <= 3.5, `seed=${seed} 直道段内横向偏移散布 ${spread.toFixed(2)} m（>3.5 说明不是平行错开而是歪了）`)
  }
})

test('★ generateCorridorRoute：轨迹必须**留在路线上**（单点偏离 ≤ 10 m）—— "在跑道上"的回归守卫', () => {
  const route = loopRoute()
  for (const seed of [7, 11, 42, 2026, 20260914]) {
    const g = generateCorridorRoute(route, { targetKm: 0.6, stepM: 3, seed, drift: true })
    const pts = g.points.map((p) => ({ latitude: Number(p.latitude), longitude: Number(p.longitude) }))
    const devs = pts.map((p) => distToPolylineM(p, route))
    const worst = Math.max(...devs)
    const p95 = devs.slice().sort((x, y) => x - y)[Math.floor(devs.length * 0.95)]!
    // 判据来源（2026-09-17 实测）：旧算法最大偏离 46~77 m ⇒ 手机上能看出"甩出跑道、一眼假"。
    // 现在 (a) 偏移向量按 MAX_OFF_ROUTE_M=6 截断、(b) 圆角、(c) 抖动按弧长锁定 ⇒ 应稳定在个位数米。
    assert.ok(worst <= 10, `seed=${seed} 最大偏离 ${worst.toFixed(1)} m（>10 m 就会看起来不在跑道上）`)
    assert.ok(p95 <= 8, `seed=${seed} P95 偏离 ${p95.toFixed(1)} m（>8 m 偏松）`)
  }
})

test('generateCorridorRoute：drift 不产生飞点（逐点速度 < 12 m/s）', () => {
  const route = loopRoute()
  for (const seed of [7, 42, 20260914]) {
    // 真实模式口径：步长 3m ≈ 1Hz（3 m/s），因此每点间隔 1 秒
    const g = generateCorridorRoute(route, { targetKm: 0.6, stepM: 3, seed, drift: true })
    const pts = g.points.map((p) => ({ latitude: p.latitude, longitude: p.longitude }))
    const totalSeconds = (Number(g.km) * 1000) / 3
    const timeline = buildTimeline(pts.length, totalSeconds)
    assert.deepEqual(findSpeedOutliers(pts, timeline), [], `seed=${seed} 出现飞点`)
  }
})

test('generateCorridorRoute：drift 下里程仍贴合目标（±5%）', () => {
  const route = loopRoute()
  for (const seed of [3, 42, 777]) {
    const g = generateCorridorRoute(route, { targetKm: 1, stepM: 3, seed, drift: true })
    const actual = Number(g.km)
    assert.ok(Math.abs(actual - 1) / 1 < 0.05, `seed=${seed} 实际 ${actual} km`)
  }
})

test('generateCorridorRoute：同种子结果可复现', () => {
  const route = loopRoute()
  const a = generateCorridorRoute(route, { targetKm: 0.3, seed: 123 })
  const b = generateCorridorRoute(route, { targetKm: 0.3, seed: 123 })
  assert.deepEqual(a.points, b.points)
  assert.equal(a.km, b.km)
})

test('generateCorridorRoute：不同种子结果不同', () => {
  const route = loopRoute()
  const a = generateCorridorRoute(route, { targetKm: 0.3, seed: 1 })
  const b = generateCorridorRoute(route, { targetKm: 0.3, seed: 2 })
  assert.notDeepEqual(a.points, b.points)
})

test('generateCorridorRoute：点坐标保持 6 位小数格式', () => {
  const g = generateCorridorRoute(loopRoute(), { targetKm: 0.2, seed: 5 })
  for (const p of g.points.slice(0, 5)) {
    assert.match(p.latitude, /^-?\d+\.\d{6}$/)
    assert.match(p.longitude, /^-?\d+\.\d{6}$/)
  }
})

test('generateCorridorRoute：路线点不足时报错', () => {
  assert.throws(() => generateCorridorRoute([{ latitude: 32, longitude: 118 }], { targetKm: 1 }), /官方路线点列不足/)
})

test('★ generateCorridorRoute：**第 1 圈贴预设车道线**（起跑点/入场点与预设一致）—— 2026-11-03 用户口径', () => {
  /**
   * 用户口径："基于预设，先出第一圈，然后生成后续的圈数"——模拟出的第 1 圈必须与用户在
   * 预设编辑里看到的圈一致（起跑点 = 几何第 0 点，形状 = 车道线本身）。
   * 判据（不传 lanePlan、drift:true 的默认口径）：
   *   ① 第 1 圈（弧长 < lapLengthM）的每个点到**车道线**的距离 ≤ 3 m（只剩 σ=0.6 的 GPS 细颗粒）；
   *   ② 第 2 圈起叠加车道偏移表（起始 v=1.2 m）⇒ 整圈平均偏离**明显大于**第 1 圈；
   *   ③ 没有 leadIn 时，轨迹首点也贴车道线（旧代码首点带车道偏移 ≈ 1.2 m 起）。
   */
  const route = loopRoute()
  const g = generateCorridorRoute(route, { targetKm: 1.2, seed: 42, jitterSigmaM: 0.6, drift: true })
  const pts = g.points.map((p) => ({ latitude: Number(p.latitude), longitude: Number(p.longitude) }))
  const lapM = Number(g.lapLengthM)
  assert.ok(lapM > 0, `lapLengthM=${lapM}`)
  /** 逐点到路线折线的最短距离（米） */
  const devOf = (p: { latitude: number; longitude: number }) => {
    let best = Number.POSITIVE_INFINITY
    for (let i = 0; i < route.length - 1; i++) {
      const d = pointToSegmentDistance(p.latitude, p.longitude, route[i]!.latitude, route[i]!.longitude, route[i + 1]!.latitude, route[i + 1]!.longitude)
      if (d < best) best = d
    }
    return best
  }
  /** 沿轨迹的累计弧长（用来分圈 —— 与生成器的圈号同一口径） */
  const cum: number[] = [0]
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1]! + distanceMeters(pts[i - 1]!.latitude, pts[i - 1]!.longitude, pts[i]!.latitude, pts[i]!.longitude))
  }
  const lap1Dev: number[] = []
  const lap2Dev: number[] = []
  for (let i = 0; i < pts.length; i++) {
    if (cum[i]! < lapM) lap1Dev.push(devOf(pts[i]!))
    else if (cum[i]! > lapM + 20) lap2Dev.push(devOf(pts[i]!))
  }
  assert.ok(lap1Dev.length > 20 && lap2Dev.length > 20, `两圈都得有点：第1圈 ${lap1Dev.length} / 第2圈 ${lap2Dev.length}`)
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length
  const lap1Max = Math.max(...lap1Dev)
  assert.ok(lap1Max <= 3, `第 1 圈最大偏离 ${lap1Max.toFixed(2)} m（只许 GPS 细颗粒，不许车道偏移）`)
  const m1 = mean(lap1Dev)
  const m2 = mean(lap2Dev)
  assert.ok(m2 > m1 + 0.5, `第 2 圈平均偏离 ${m2.toFixed(2)} m 应明显大于第 1 圈 ${m1.toFixed(2)} m（车道偏移表回来了）`)
  // ③ 首点贴车道线（没有进场段时首点就是起跑点一带）
  assert.ok(devOf(pts[0]!) <= 3, `首点偏离车道线 ${devOf(pts[0]!)!.toFixed(2)} m（应只剩抖动）`)
})

test('★ generateCorridorRoute：有进场段时 loopStartIndex 处的点与起跑点重合（逐点一致）', () => {
  const route = loopRoute()
  const entry = { latitude: route[0]!.latitude + 40 / 111320, longitude: route[0]!.longitude }
  const g = generateCorridorRoute(route, { targetKm: 0.7, seed: 7, leadIn: [entry] })
  assert.ok(g.loopStartIndex > 0, `loopStartIndex=${g.loopStartIndex}（有进场段必须 > 0）`)
  const atStart = g.points[g.loopStartIndex]!
  assert.ok(
    distanceMeters(Number(atStart.latitude), Number(atStart.longitude), route[0]!.latitude, route[0]!.longitude) < 0.5,
    'loopStartIndex 处的点应就是车道线第 0 点（起跑点本身，无偏移无抖动）',
  )
  const first = g.points[0]!
  assert.ok(
    distanceMeters(Number(first.latitude), Number(first.longitude), entry.latitude, entry.longitude) < 0.5,
    '轨迹首点应是进场点本身',
  )
  /**
   * 🆕 2026-11-04（E99 回归钉子，探针 verify_lead_in_start 抓到的死分支）：
   * 进场段必须**一步一步走**（多个插值点），不许从进场点一步跳到起跑点。
   * 判据：40 m 进场段 + 默认 2 m 步长 ⇒ 进场段至少 5 个点；相邻点最大位移 < 10 m（一次跳变会是 ~40 m）。
   */
  assert.ok(g.loopStartIndex >= 5, `进场段点数（loopStartIndex=${g.loopStartIndex}）应 ≥ 5（40 m ÷ 2 m 步长）`)
  let worst = 0
  for (let i = 1; i <= g.loopStartIndex; i++) {
    const a = g.points[i - 1]!
    const b = g.points[i]!
    worst = Math.max(worst, distanceMeters(Number(a.latitude), Number(a.longitude), Number(b.latitude), Number(b.longitude)))
  }
  assert.ok(worst < 10, `进场段相邻点最大位移 ${worst.toFixed(1)} m（不许出现"一步跳到起跑点"）`)
})

test('generateCorridorRoute：目标里程非法时报错', () => {
  assert.throws(() => generateCorridorRoute(loopRoute(), { targetKm: 0 }), /目标里程必须大于 0/)
})

test('buildTimeline：等间隔且首尾对齐', () => {
  const t = buildTimeline(5, 100)
  assert.equal(t.length, 5)
  assert.equal(t[0], 0)
  assert.equal(t[4], 100000)
  assert.equal(t[2], 50000)
})

test('findSpeedOutliers：正常速度无异常点', () => {
  const route = loopRoute()
  const g = generateCorridorRoute(route, { targetKm: 0.5, seed: 9 })
  const pts = g.points.map((p) => ({ latitude: p.latitude, longitude: p.longitude }))
  const total = (Number(g.km) * 1000) / (3 * 1000 / 3600) // 配速 5'00"/km
  const timeline = buildTimeline(pts.length, total)
  assert.deepEqual(findSpeedOutliers(pts, timeline), [])
})

test('findSpeedOutliers：人为瞬移会被检出', () => {
  const pts = [
    { latitude: 32.0, longitude: 118.0 },
    { latitude: 32.01, longitude: 118.0 }, // 约 1.1km
  ]
  const bad = findSpeedOutliers(pts, [0, 1000], 12)
  assert.deepEqual(bad, [1])
})

test('formatDuration / parseDuration 往返一致', () => {
  for (const s of [0, 59, 60, 3599, 3600, 3725]) {
    assert.equal(parseDuration(formatDuration(s)), s)
  }
  assert.equal(formatDuration(3725), '01:02:05')
})

test('formatPace / parsePace 往返一致', () => {
  assert.equal(formatPace(330), `5'30"`)
  assert.equal(parsePace(`5'30"`), 330)
  assert.equal(parsePace(formatPace(245)), 245)
})

test('buildRunStats：3km / 18min 数据自洽', () => {
  const s = buildRunStats({ distanceKm: 3, durationSeconds: 1080, weightKg: 65 })
  assert.equal(s.km, '3.00')
  assert.equal(s.usedTime, '00:18:00')
  assert.equal(s.avgSpeed, `6'00"`)
  assert.equal(s.ok, true, JSON.stringify(s.problems))
  assert.ok(Number(s.steps) > 0)
  assert.ok(Number(s.kcal) > 0)
})

test('buildRunStats：飞点速度被标记', () => {
  const s = buildRunStats({ distanceKm: 5, durationSeconds: 60 })
  assert.equal(s.ok, false)
  assert.ok(s.problems.some((p) => p.includes('12 m/s')))
})

test('buildRunStats：零里程/零时长被标记', () => {
  const s = buildRunStats({ distanceKm: 0, durationSeconds: 0 })
  assert.equal(s.ok, false)
  assert.equal(s.problems.length >= 2, true)
})

test('estimateSteps / estimateKcal 基本合理性', () => {
  const steps = estimateSteps(3)
  assert.ok(steps > 3 * 1200 * 0.9 && steps < 3 * 1200 * 1.1, `实际 ${steps}`)
  assert.equal(estimateKcal(60, 3600, 8), 480)
})

test('buildTimeFields：拆分与格式化符合源码口径', () => {
  const start = new Date(2026, 8, 14, 7, 5, 3).getTime() // 2026-09-14 07:05:03
  const end = start + 30 * 60 * 1000
  const t = buildTimeFields(start, end)
  assert.equal(t.evaluateDate, '2026-09-14')
  assert.equal(t.startTime, '07:05:03')
  assert.equal(t.endTime, '07:35:03')
  assert.equal(t.createTimeISO, '2026-09-14T07:05:03')
})

test('端到端：生成轨迹 → 构造成绩 → 速度无异常', () => {
  const route = loopRoute()
  const g = generateCorridorRoute(route, { targetKm: 1.5, seed: 2026 })
  const pts = g.points.map((p) => ({ latitude: p.latitude, longitude: p.longitude }))
  const pathLen = pathLengthMeters(pts)
  const durationSeconds = (pathLen / 1000) * 360 // 配速 6'00"/km
  const stats = buildRunStats({ distanceKm: pathLen / 1000, durationSeconds, weightKg: 65 })
  assert.equal(stats.ok, true, JSON.stringify(stats.problems))
  const timeline = buildTimeline(pts.length, durationSeconds)
  assert.deepEqual(findSpeedOutliers(pts, timeline), [])
  assert.ok(Number(g.fitDegree) >= 0.95)
})

test('★ generateCorridorRoute：**多圈不许完全重合**（用户 2026-09-18：8 圈落在同一个圈上）', () => {
  // 夹具周长 400 m，目标 3.2 km ⇒ 恰好 8 圈（与用户实跑同量级）
  const route = loopRoute()
  const stepM = 3
  const laps = 8
  for (const seed of [20260914, 7, 2026]) {
    const g = generateCorridorRoute(route, { targetKm: 3.2, stepM, seed, drift: true })
    const pts = g.points.map((p) => ({ latitude: Number(p.latitude), longitude: Number(p.longitude) }))

    // 按"走出来的弧长"切圈（不除以 400：轨迹略长于名义周长，除固定值会串圈）
    const perLap: { sum: number; n: number }[] = []
    let acc = 0
    let lap = 0
    for (let i = 0; i < pts.length; i++) {
      if (i > 0) acc += distanceMeters(pts[i - 1]!.latitude, pts[i - 1]!.longitude, pts[i]!.latitude, pts[i]!.longitude)
      lap = Math.floor(acc / 400)
      if (!perLap[lap]) perLap[lap] = { sum: 0, n: 0 }
      perLap[lap]!.sum += distToLoopM(pts[i]!, route)
      perLap[lap]!.n++
    }
    const means = perLap.slice(0, laps).map((x) => (x && x.n ? x.sum / x.n : 0))

    // ① 不许"都落在同一个圈"：各圈到模板的平均距离必须**互不相同**
    const uniq = new Set(means.map((m) => m.toFixed(2)))
    assert.ok(uniq.size >= 6, `seed=${seed} 各圈平均偏离太雷同（${uniq.size} 种）：${means.map((m) => m.toFixed(2)).join(', ')}`)

    // ② **圈间平滑**：相邻两圈的位移差不得明显超过"逐圈漂移的封顶值"。
    //    ⚠️ 阈值**跟着幅度走**（不是写死）：把 `lapDriftMaxM` 调大时这里自动放宽，调小时自动收紧。
    //    真正的"左右剧烈晃动"是**几十米级**（旧算法每圈错开 30~86 m）⇒ 这条一定会爆。
    //    🆕 2026-11-03（"第 1 圈贴预设车道线"）：第 1 圈偏移恒为 0，第 1→2 圈的落差因此**多了车道
    //    偏移表的幅度**（≤ 3.5 m）⇒ 只有第一个圈边界的容忍度放宽这么多，其余圈边界口径不变。
    const driftCap = Math.max(...g.lapDriftM.map((v) => Math.abs(v)), 0.5)
    for (let i = 1; i < means.length; i++) {
      const allowance = driftCap + (i === 1 ? 3.5 + 0.35 : 0.35)
      const d = Math.abs(means[i]! - means[i - 1]!)
      assert.ok(
        d <= allowance,
        `seed=${seed} 第 ${i}→${i + 1} 圈跳了 ${d.toFixed(2)} m（容忍 ${allowance.toFixed(2)} m）：${means.map((m) => m.toFixed(2)).join(', ')}`,
      )
    }

    // ③ 幅度受控：每圈平均偏离 ≤ maxOffRouteM（5 m）⇒ 始终在跑道宽度内
    for (const m of means) assert.ok(m <= 5.01, `seed=${seed} 某圈平均偏离 ${m.toFixed(2)} m 超上限：${means.map((x) => x.toFixed(2)).join(', ')}`)

    // ④ 逐圈漂移量本身要有波动且不越界（上限 = `lapDriftMaxM`，默认 2.2 m）
    const drifts = g.lapDriftM
    assert.equal(drifts.length >= laps, true, `lapDriftM 长度不足：${drifts.length}`)
    assert.ok(new Set(drifts.slice(0, laps).map((v) => v.toFixed(2))).size >= 5, `逐圈漂移量太雷同：${drifts.join(', ')}`)
    for (const v of drifts) assert.ok(Math.abs(v) <= 2.21, `逐圈漂移 ${v} 超出 ±2.2 m 上限`)
  }
})

test('★ generateCorridorRoute：**圈内仍然"直道笔直"**（逐圈漂移不能变成波浪）', () => {
  const route = loopRoute()
  const stepM = 3
  const g = generateCorridorRoute(route, { targetKm: 3.2, stepM, seed: 20260914, drift: true })
  const pts = g.points.map((p) => ({ latitude: Number(p.latitude), longitude: Number(p.longitude) }))

  // 只看**第 1 圈内**：沿第一条边（纯直道）的横向偏移应当近似恒定（极差 ≤ 0.5 m）
  let acc = 0
  const offsets: number[] = []
  for (let i = 0; i < pts.length; i++) {
    if (i > 0) acc += distanceMeters(pts[i - 1]!.latitude, pts[i - 1]!.longitude, pts[i]!.latitude, pts[i]!.longitude)
    if (acc > 400) break // 只取第 1 圈
    const p = pts[i]!
    const A = { latitude: 32.0, longitude: 118.0 }
    const B = route[1]!
    const mLat = 111320
    const mLng = 111320 * Math.cos((32.0 * Math.PI) / 180)
    const ax = A.longitude * mLng, ay = A.latitude * mLat
    const bx = B.longitude * mLng, by = B.latitude * mLat
    const dx = bx - ax, dy = by - ay
    const len2 = dx * dx + dy * dy
    const px = p.longitude * mLng, py = p.latitude * mLat
    const t = ((px - ax) * dx + (py - ay) * dy) / len2
    if (t < 0.2 || t > 0.8) continue
    const qx = ax + t * dx, qy = ay + t * dy
    const d = Math.hypot(px - qx, py - qy)
    // ⚠️ 必须同时限制"离这条边的距离"：正方形环的**对边**投影参数与这条边相同（平行），
    //    不过滤距离就会把对边的点（约 100 m 外）算进来 ⇒ 极差算出 99 m 的假失败。
    if (d > 12) continue
    offsets.push(d)
  }
  assert.ok(offsets.length >= 8, `直道采样点太少：${offsets.length}`)
  const spread = Math.max(...offsets) - Math.min(...offsets)
  assert.ok(spread <= 1.0, `同一圈直道内的横向偏移极差 ${spread.toFixed(2)} m 过大（说明又变成波浪了）：${offsets.map((o) => o.toFixed(2)).join(', ')}`)
})

test('★ generateCorridorRoute：lapDrift=false 时回到"多圈重合"的旧行为（可回退）', () => {
  const route = loopRoute()
  const g = generateCorridorRoute(route, { targetKm: 3.2, stepM: 3, seed: 20260914, drift: true, lapDrift: false })
  const uniq = new Set(g.lapDriftM.map((v) => v.toFixed(2)))
  assert.equal(uniq.size, 1, `lapDrift=false 时逐圈漂移应恒为 0：${g.lapDriftM.join(', ')}`)
  assert.equal(g.lapDriftM[0], 0)
})

test('★ generateCorridorRoute：**未闭合路线（折返跑）**折返点两侧不许有横向阶跃（审计 F1 回归）', () => {
  /**
   * 一条 300 m 的**直线**（首末点相距 300 m ≫ 30 m ⇒ `closed=false`）：
   * `locate()` 会用折返（ping-pong）走 0→L→0→L…
   * 真实跑的一个"来回"才算一圈 ⇒ 漂移的圈号必须是 `floor(p / (2L))`。
   * 修之前用的是 `floor(p / L)`，于是折返点两侧漂移编号不同、符号相反 ⇒ 单步横向阶跃 ≈ 2×车道偏移。
   */
  const lat0 = 32.0
  const lng0 = 118.0
  const dLat = 300 / 111320
  const straight = [
    { latitude: lat0, longitude: lng0 },
    { latitude: lat0 + dLat, longitude: lng0 },
  ]
  const g = generateCorridorRoute(straight, { targetKm: 3.2, stepM: 3, seed: 20260914, drift: true, smoothRoute: 0 })
  const pts = g.points.map((p) => ({ latitude: Number(p.latitude), longitude: Number(p.longitude) }))

  // 逐点步长（米）：正常应 ≈ stepM(3) + 抖动；出现折返/阶跃时会明显更大
  const steps: number[] = []
  for (let i = 1; i < pts.length; i++) {
    steps.push(distanceMeters(pts[i - 1]!.latitude, pts[i - 1]!.longitude, pts[i]!.latitude, pts[i]!.longitude))
  }
  const maxStep = Math.max(...steps)
  // 判据：最大单步 ≤ 3× 步长（9 m）。修之前折返点单步达 6+ m **且方向左右翻转**；
  // 这里同时卡住"阶跃"与"点间距异常"两类问题（飞点守卫本身就是 ≤12 m/s 量级）。
  assert.ok(maxStep <= 9, `折返点出现阶跃：最大单步 ${maxStep.toFixed(2)} m（步长 3 m）`)

  // 更强的判据：折返点附近**横向（经度）方向**不应出现符号翻转的横向偏移跳变
  const lateral = pts.map((p) => (p.longitude - lng0) * 111320 * Math.cos((lat0 * Math.PI) / 180))
  const wrapIndex = steps.indexOf(Math.max(...steps)) // 折返发生处（步长最大点）
  const near = lateral.slice(Math.max(0, wrapIndex - 2), Math.min(lateral.length, wrapIndex + 3))
  const nearSpread = Math.max(...near) - Math.min(...near)
  assert.ok(nearSpread <= 3.5, `折返点附近横向偏移跨度 ${nearSpread.toFixed(2)} m 过大（漂移把折返当成两圈了）`)

  // lapLengthM 必须是"往返全长"（2×300 m），否则预览切圈也会错
  assert.ok(Math.abs(g.lapLengthM - 600) < 5, `未闭合路线的 lapLengthM 应为往返全长 600 m，实际 ${g.lapLengthM}`)
})

test('★ generateCorridorRoute：路线太短且 loop=false 时必须**显式报错**，不许静默给短轨迹（审计 F3）', () => {
  const lat0 = 32.0
  const lng0 = 118.0
  /**
   * `loop: false` 的语义 = **只走一遍**。若一遍走完还不够目标里程，就没有合法轨迹可给：
   *   · 修之前的行为：`locate()` 把位置**夹在终点**，轨迹于是"在原地抖动"直到凑够里程
   *     （物理上不可能，且调用方会把 `generated.km` 当真实里程 ⇒ 可能给出"没跑够却判通过"的错结果）；
   *   · 现在的行为：**显式抛错**，让调用方知道路线不够长。
   * 真实调用方（`composables/demo/runner.ts`）都用默认 `loop: true`，所以这只影响显式传参的用法。
   */
  const openShort = [
    { latitude: lat0, longitude: lng0 },
    { latitude: lat0 + 50 / 111320, longitude: lng0 },
  ]
  assert.throws(
    () => generateCorridorRoute(openShort, { targetKm: 3.2, stepM: 3, seed: 1, loop: false }),
    /路线太短/,
    'loop=false 且一遍走完不足目标里程时应显式报错',
  )
  // 同一路线用默认 loop=true 时正常（折返跑），不报错
  const folded = generateCorridorRoute(openShort, { targetKm: 0.3, stepM: 3, seed: 1 })
  assert.ok(Number(folded.km) > 0.2, `折返跑应正常出轨迹，实际 km=${folded.km}`)

  /**
   * ⚠️ 2026-09-18 发布前审计 L3 的回归：**判据要用"一遍的长度"，不能用到"往返全长"**。
   * 300 m 未闭合直线（smoothRoute:0 ⇒ 一遍 = 300 m）配 **0.5 km** 目标：
   * 落在 `[pathTotal, 2×pathTotal)` 这个窗口里 —— 旧写法拿 `lapLengthM`(=2×pathTotal≈600 m) 当门槛，
   * 于是**不抛错**，返回 km=0.50 而后面几百个点都是"终点原地抖动凑里程"。
   */
  const straight300 = [
    { latitude: lat0, longitude: lng0 },
    { latitude: lat0 + 300 / 111320, longitude: lng0 },
  ]
  assert.throws(
    () => generateCorridorRoute(straight300, { targetKm: 0.5, stepM: 3, seed: 1, loop: false, smoothRoute: 0 }),
    /路线太短/,
    '一遍只有 300 m 却要 0.5 km：必须抛错，不能靠终点原地抖动凑里程',
  )
})


/**
 * 🆕 2026-11-30（issue #21 第 3 项）：**纵向速度（步长）正态波动**。
 *
 * 背景：生成器原先每步固定 `stepM`，而明细点的时间戳按索引均分（1 秒/点）
 * ⇒ 相邻点之间算出来的瞬时速度**逐点完全相同**（零方差）。真机 GPS + 真人步频一定有起伏，
 * "每秒都精确等于名义配速"是最容易被统计出来的机器特征。
 *
 * 判据（四条都用可执行断言）：
 *   ① `speedJitterRatio: 0` ⇒ 旧行为（等步长，方差 ≈ 0）；
 *   ② 默认开启 ⇒ 步长**有可测的起伏**（变异系数落在 5%~25%，不是"噪声大到像瞬移"）；
 *   ③ 目标里程不受影响（`km` 仍由真实几何累计，抖动只改"点怎么分布"）；
 *   ④ 同 seed 可复现；且最大单步 < 12 m（飞点判据见 `runData.findSpeedOutliers`）。
 */
test('★ generateCorridorRoute：纵向速度波动 —— 关闭时等步长、开启时确有起伏（issue #21）', () => {
  const lat0 = 32.0
  const lng0 = 118.0
  const dLat = 400 / 111320
  const straight = [
    { latitude: lat0, longitude: lng0 },
    { latitude: lat0 + dLat, longitude: lng0 },
  ]
  const stepsOf = (pts: { latitude: string; longitude: string }[]) => {
    const out: number[] = []
    for (let i = 1; i < pts.length; i++) {
      out.push(distanceMeters(Number(pts[i - 1]!.latitude), Number(pts[i - 1]!.longitude), Number(pts[i]!.latitude), Number(pts[i]!.longitude)))
    }
    return out
  }
  const cv = (xs: number[]) => {
    const mean = xs.reduce((a, b) => a + b, 0) / xs.length
    const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length)
    return mean > 0 ? sd / mean : 0
  }

  // ① 关掉 ⇒ 旧行为：等步长（除了首点与折返/收尾，绝大多数步长一致）
  const off = generateCorridorRoute(straight, {
    targetKm: 1,
    stepM: 3,
    seed: 20260914,
    drift: true,
    smoothRoute: 0,
    speedJitterRatio: 0,
  })
  const offSteps = stepsOf(off.points).sort((a, b) => a - b)
  const offMid = offSteps.slice(2, -2) // 去掉首尾（收尾一步会略短）
  const offCv = cv(offMid)
  // ⚠️ 基线不是 0：横向 GPS 抖动本身也会让点距有 ~2% 的起伏（那是横向量，不是纵向速度）
  assert.ok(offCv < 0.05, `关掉速度波动时步长应基本恒定（<5%），实际变异系数 ${offCv.toFixed(4)}`)

  // ② 默认开启 ⇒ 起伏**明显变大**（相对基线至少 2 倍，且落在 6%~25%）
  // 显式给抖动参数：这里测的是"抖动确实有起伏"，不该依赖界面默认值（2026-11-30 默认改成 σ=1%）
  const on = generateCorridorRoute(straight, {
    targetKm: 1,
    stepM: 3,
    seed: 20260914,
    drift: true,
    smoothRoute: 0,
    speedJitterRatio: 0.1,
    speedRho: 0.88,
  })
  const onSteps = stepsOf(on.points)
  const onCv = cv(onSteps.slice(1))
  assert.ok(onCv > Math.max(0.06, offCv * 2), `开启后步长起伏应明显大于基线（${offCv.toFixed(4)}），实际 ${onCv.toFixed(4)}（可能没接线）`)
  assert.ok(onCv < 0.25, `起伏过大（>25%）会被当成异常配速，实际 ${onCv.toFixed(4)}`)

  // ③ 目标里程不受影响（抖动只改点分布，不改总长度）
  assert.ok(Math.abs(Number(on.km) - 1) < 0.05, `目标 1 km 实际 ${on.km} km（不应因抖动跑偏）`)
  assert.ok(Math.abs(Number(off.km) - 1) < 0.05, `关掉时目标 1 km 实际 ${off.km} km`)

  // ④ 同 seed 可复现 + 无飞点（1 秒/点 ⇒ 步长即速度，必须 < 12 m/s）
  const again = generateCorridorRoute(straight, {
    targetKm: 1,
    stepM: 3,
    seed: 20260914,
    drift: true,
    smoothRoute: 0,
    speedJitterRatio: 0.1,
    speedRho: 0.88,
  })
  assert.deepEqual(again.points, on.points, '同 seed 必须逐点一致（演示预览与实发同源）')
  const maxStep = Math.max(...onSteps)
  assert.ok(maxStep < 12, `最大单步 ${maxStep.toFixed(2)} m ⇒ 会出现飞点`)
})
