/**
 * v74 `MotionAnalyzer` v3_obs 遥测仿真（纯函数，零框架依赖）
 *
 * 官方依据（反编译 `appservice.app.js` 的 2D0EEA… 模块）：
 *   - `wx.startAccelerometer / startGyroscope({ interval: 'ui' })` 约 60 ms 一点；
 *   - 约 10 s 切一段，`_analyzeSegment` 产出 ac/gc/ar/ap/av/gr/hz/sp/gd/gs/iv/avc/tg；
 *   - `_buildSummary` 汇总并按标签时长占比计算 observedRiskScore / observedLabel。
 *
 * 本模块只生成**聚合后的正常跑步段**（官方不上传原始 sensor 样本），并保持：
 *   1. 给定 `startMs/km/durationSeconds` 时完全确定（同一次运行重复构造一致）；
 *   2. 若传入已带时间的点列 `points`，每段 `gd` 按点的毫秒 `timestamp`（或完整 `time`）实际归属，
 *      `gpsActiveDistM` 再按上报里程微调，使遥测与 `pointList` 的时间分桶自洽；
 *   3. 没有点列时按段权重把 `km×1000` 分到各段（兼容纯预览/单测调用）；
 *   4. 传感器读数按正常跑步的生理量级生成，且汇总公式与官方 `_buildSummary` 同序。
 */
import type { MpMotionTelemetry, MpMotionTelemetrySegment } from '../../src/mp/types'

export interface MotionTelemetryProfile {
  brand: string
  model: string
  system: string
  wechatVersion: string
}

export interface MotionTelemetryPoint {
  latitude: number
  longitude: number
  time?: string
  timestamp?: number
}

export interface SimulateMotionTelemetryInput {
  /** 本次里程（公里） */
  km: number
  /** 本次时长（秒） */
  durationSeconds: number
  /** 0 阳光跑 / 1 自由跑（官方上报的 API runType 字符串） */
  runType: 0 | 1
  /** 起跑时刻（毫秒；用于段 ts 与确定性种子） */
  startMs: number
  /** 当前设备画像（brand/model/system/wechatVersion 必须与成绩报文一致） */
  profile: MotionTelemetryProfile
  /** 可选随机种子（只用于测试/对照） */
  seed?: number
  /** 可选：预计提交的轨迹点；给定时按每点时间归属 gd，让遥测与 pointList 对得上 */
  points?: MotionTelemetryPoint[]
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))
const round = (n: number, digits = 2): number => {
  const p = 10 ** digits
  return Math.round(n * p) / p
}

/** 确定性 Mulberry32（与仓库其他生成器同族；不用 Math.random，保证同场重建一致） */
function createRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 近似标准正态（Box-Muller；缓存第二个样本没有收益，这里每次取一对用 cos 分量） */
function gaussian(rng: () => number): number {
  const u = Math.max(1e-9, rng())
  const v = rng()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

function haversine(a: MotionTelemetryPoint, b: MotionTelemetryPoint): number {
  const rad = Math.PI / 180
  const dLat = (b.latitude - a.latitude) * rad
  const dLng = (b.longitude - a.longitude) * rad
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) * Math.sin(dLng / 2) ** 2
  return 2 * 6378137 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h))
}

/**
 * 确定性模拟轨迹点的 GPS accuracy（米，5~30，AR(1) 平滑 + 少量精度下降）。
 * 官方原始点 `accuracy` 来自定位回调；插值点可以没有，本仓库为每个点都补一份。
 */
export function simulatePointAccuracies(count: number, seed: number): number[] {
  const n = Math.max(0, Math.floor(count))
  if (!n) return []
  const rng = createRng((seed ^ 0x51ed270b) >>> 0)
  let level = 11 + 3 * rng()
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    // 多数 7~16 m；约 4% 的点遇到短暂精度变差（16~26 m），AR(1) 让相邻点平滑过渡。
    const target = 7 + 9 * rng() + (rng() < 0.04 ? 8 + 10 * rng() : 0)
    level = level * 0.82 + target * 0.18 + gaussian(rng) * 0.55
    out.push(round(clamp(level, 5, 30), 1))
  }
  return out
}

function parseLocalDateTime(text: string | undefined): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})$/.exec(String(text ?? '').trim())
  if (!m) return null
  const ms = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6])).getTime()
  return Number.isFinite(ms) ? ms : null
}

function pointOffsetsMs(points: MotionTelemetryPoint[], startMs: number, durationSeconds: number): number[] | null {
  const n = points.length
  if (n < 3 || n > 20000) return null
  const spanMs = durationSeconds * 1000
  const fromTimestamps = points.every((p) => Number.isFinite(p.timestamp))
  let raw: number[]
  if (fromTimestamps) {
    raw = points.map((p) => Math.round(Number(p.timestamp) - startMs))
  } else {
    const parsed = points.map((p) => (p.time ? parseLocalDateTime(p.time) : null))
    if (parsed.some((v) => v === null)) return null
    raw = parsed.map((v) => (v as number) - startMs)
  }
  if (raw[0]! < -1500 || raw[0]! > 1500 || raw[n - 1]! < spanMs - 2500 || raw[n - 1]! > spanMs + 2500) return null
  for (let i = 1; i < n; i++) if (raw[i]! < raw[i - 1]!) return null
  raw[0] = 0
  return raw
}

/** 普通随机数——给测试/未来接入外部 RNG 留口；默认由 createRng 驱动 */
function normalNoise(rng: () => number, scale: number): number {
  return clamp(gaussian(rng), -3, 3) * scale
}

/** 与官方 `_tagSegment` 同序（第一个命中即返回） */
function tagSegment(s: {
  st: string
  ar: number
  gr: number
  hz: number
  gs: number
  gd: number
  iv: number
  avc: number
  gyroAvailable: boolean
}): string {
  if (s.st === 'throttled') return 'THROTTLED'
  if (s.gd >= 20 && s.gs >= 3.6 && (s.ar < 0.25 || s.hz < 1.6)) return 'GPS_FAST_LOW_MOTION'
  if (s.gd >= 10 && s.gs >= 1.5 && s.ar < 0.08 && (!s.gyroAvailable || s.gr < 0.12)) return 'GPS_MOVE_SENSOR_STILL'
  if (s.hz >= 1.8 && s.iv > 0 && s.iv < 0.045 && s.avc > 0 && s.avc < 0.06) return 'MECHANICAL_SHAKER_SUSPECT'
  if (s.gd < 3 && s.gs < 0.3 && s.ar >= 0.3 && s.hz >= 1.8) return 'SENSOR_ACTIVE_GPS_ZERO'
  if (s.ar >= 0.2 && s.hz >= 2 && s.hz <= 4) return 'NORMAL_RUN_MOTION'
  if (s.ar >= 0.09 && s.ar < 0.45 && s.hz >= 1 && s.hz < 2) return 'WALK_MOTION'
  if (s.ar < 0.08) return 'STILL'
  return 'OTHER_MOTION'
}

const quantile = (values: number[], p: number): number => {
  if (!values.length) return 0
  const sorted = values.slice().sort((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))]!
}

const median = (values: number[]): number => {
  if (!values.length) return 0
  const sorted = values.slice().sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 !== 0 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

/**
 * 把时长切成 10s 左右的段：每段 10.00~10.07s 且精确到 0.01s，总和严格等于 duration。
 * 末段约 2.5~10s（官方 `_flushCurrentSegment(…,2000)` 会丢掉 <2s 的残尾，故尾部留 ≥2.5s）。
 */
function buildSegmentPlan(durationSeconds: number, rng: () => number): { startMs: number; dtMs: number }[] {
  const totalMs = durationSeconds * 1000
  const plan: { startMs: number; dtMs: number }[] = []
  let cursor = 0
  let remain = totalMs
  while (remain > 10080) {
    let dtMs = 10000 + Math.floor(rng() * 8) * 10 // 10.00~10.07s，10ms 粒度
    if (remain - dtMs < 2500) dtMs = remain - 2500
    if (dtMs < 8000) dtMs = remain
    dtMs = Math.max(10, Math.floor(dtMs / 10) * 10)
    plan.push({ startMs: cursor, dtMs })
    cursor += dtMs
    remain -= dtMs
  }
  if (remain > 0) plan.push({ startMs: cursor, dtMs: remain })
  if (!plan.length) plan.push({ startMs: 0, dtMs: Math.max(10, totalMs) })
  return plan
}

export function simulateMotionTelemetry(input: SimulateMotionTelemetryInput): MpMotionTelemetry {
  const duration = Math.max(1, Math.round(Number(input.durationSeconds) || 1))
  const km = Number.isFinite(input.km) && input.km > 0 ? input.km : 0
  const reportedMeters = round(km * 1000, 2)
  const startMs = Math.round(Number(input.startMs) || 0)
  const seed =
    input.seed !== undefined
      ? input.seed
      : (Math.floor(startMs) ^ Math.round(duration * 31) ^ Math.round(km * 1000 * 17)) >>> 0
  const planRng = createRng(seed)
  const rng = createRng((seed ^ 0x9e3779b9) >>> 0)

  const plan = buildSegmentPlan(duration, planRng)
  const cumEnd: number[] = []
  let accMs = 0
  for (const item of plan) {
    accMs += item.dtMs
    cumEnd.push(accMs)
  }

  // ---- 1) 每段 GPS 位移：优先按点列的真实毫秒时间分桶（与服务端能算的 pointList 时间窗一致） ----
  const gdRaw = plan.map(() => 0)
  let usedPoints = false
  if (Array.isArray(input.points) && input.points.length) {
    const offsets = pointOffsetsMs(input.points, startMs, duration)
    if (offsets) {
      for (let i = 1; i < input.points.length; i++) {
        let idx = cumEnd.findIndex((end) => offsets[i]! <= end)
        if (idx < 0) idx = plan.length - 1
        gdRaw[idx] = gdRaw[idx]! + haversine(input.points[i - 1]!, input.points[i]!)
      }
      const rawTotal = gdRaw.reduce((a, b) => a + b, 0)
      if (rawTotal > 0 && reportedMeters > 0 && rawTotal >= reportedMeters * 0.85 && rawTotal <= reportedMeters * 1.15) {
        const scale = reportedMeters / rawTotal
        for (let i = 0; i < gdRaw.length; i++) gdRaw[i] = gdRaw[i]! * scale
        usedPoints = true
      }
    }
  }
  if (!usedPoints) {
    // 没有可用点列（或点列与申报里程差 >15%）：按段权重分配，同样保证总和精确等于 km×1000。
    const weights = plan.map(() => 0.97 + rng() * 0.06)
    const weightSum = weights.reduce((a, b) => a + b, 0)
    let allocated = 0
    for (let i = 0; i < plan.length; i++) {
      const gd = i === plan.length - 1 ? round(reportedMeters - allocated, 2) : round((reportedMeters * weights[i]!) / weightSum, 2)
      gdRaw[i] = gd
      allocated += gd
    }
    if (plan.length) gdRaw[plan.length - 1] = round(reportedMeters - gdRaw.slice(0, -1).reduce((a, b) => a + b, 0), 2)
  }

  // ---- 2) 生成正常跑步的传感器聚合量（步频随平均速度缩放；用慢变相位而非逐段独立白噪声） ----
  const avgSpeedMps = duration > 0 ? reportedMeters / duration : 0
  const baseHz = clamp(avgSpeedMps / 0.96, 2.45, 3.05)
  const phase = rng() * Math.PI * 2
  const segments: MpMotionTelemetrySegment[] = plan.map((item, index) => {
    const dtSec = item.dtMs / 1000
    const progress = (item.startMs + item.dtMs / 2) / (duration * 1000)
    const warmup = progress < 0.035 ? -0.1 * (1 - progress / 0.035) : 0
    const cooldown = progress > 0.985 ? -0.07 * ((progress - 0.985) / 0.015) : 0
    const cadence = clamp(
      baseHz +
        0.1 * Math.sin(progress * Math.PI * 2 * 1.05 + phase) +
        0.03 * Math.sin(progress * Math.PI * 2 * 4.3 + phase * 0.7) +
        normalNoise(rng, 0.022) +
        warmup +
        cooldown,
      2.3,
      3.35,
    )
    const sp = Math.max(1, Math.round(cadence * dtSec))
    const hz = round(sp / dtSec, 2)

    // ar：加速度幅值围绕均值波动的 RMS（g）；ap：|偏差|的 95% 分位 ≈1.96·ar（自然分布取 1.86~1.98）
    const ar = round(clamp(0.37 + 0.08 * ((cadence - 2.76) / 0.2) + 0.045 * Math.sin(progress * Math.PI * 2 * 0.9 + phase * 1.3) + normalNoise(rng, 0.025), 0.25, 0.55), 4)
    const av = round(ar * ar, 4)
    const ap = round(ar * (1.86 + 0.12 * rng()), 4)
    const gr = round(clamp(1.05 + 0.34 * Math.sin(progress * Math.PI * 2 * 1.35 + phase * 0.6) + normalNoise(rng, 0.18) + 0.25 * ((cadence - 2.76) / 0.2), 0.55, 1.85), 4)
    // 峰值间隔 CV / 峰值幅度 CV 留在自然跑步区间；避开机械摇步器的 <0.045 / <0.06 双低阈值。
    const iv = round(0.07 + 0.035 * rng() + 0.012 * Math.sin(progress * 24 + phase), 4)
    const avc = round(0.15 + 0.13 * rng(), 4)
    const ac = Math.max(6, Math.round(item.dtMs / 60))
    const gc = Math.max(6, Math.round(item.dtMs / 60))
    const gd = round(gdRaw[index]!, 2)
    const gs = round(gd / dtSec, 2)
    const tg = tagSegment({ st: 'active', ar, gr, hz, gs, gd, iv, avc, gyroAvailable: gc >= 5 })
    return {
      ts: startMs + item.startMs,
      dt: round(dtSec, 2),
      st: 'active',
      fg: 1,
      ac,
      gc,
      ar,
      ap,
      av,
      gr,
      hz,
      sp,
      gd,
      gs,
      iv,
      avc,
      tg,
    }
  })

  // ---- 3) 严格按官方 _buildSummary 口径回算汇总（只含 active 段，因为本仿真不生成 throttled） ----
  let activeSec = 0
  let totalAccPoints = 0
  let totalGyroPoints = 0
  let allGpsDist = 0
  let activeGpsDist = 0
  let weightedAr = 0
  let weightedAv = 0
  let weightedGr = 0
  let gyroWeight = 0
  let cadenceNumerator = 0
  let cadenceDenominator = 0
  let estimatedSteps = 0
  let maxGs = 0
  let fastLowSec = 0
  let moveStillSec = 0
  let gpsZeroSec = 0
  let shakerSec = 0
  let walkSec = 0
  let normalSec = 0
  const arValues: number[] = []
  const cadenceValues: number[] = []
  const observedTags = new Set<string>()
  for (const s of segments) {
    totalAccPoints += s.ac
    totalGyroPoints += s.gc
    allGpsDist += s.gd
    if (s.gs > maxGs) maxGs = s.gs
    activeSec += s.dt
    activeGpsDist += s.gd
    weightedAr += s.ar * s.dt
    weightedAv += s.av * s.dt
    if (s.gc >= 5) {
      weightedGr += s.gr * s.dt
      gyroWeight += s.dt
    }
    arValues.push(s.ar)
    if (s.hz > 0) {
      const spm = 60 * s.hz
      cadenceValues.push(spm)
      cadenceNumerator += spm * s.dt
      cadenceDenominator += s.dt
    }
    estimatedSteps += s.sp
    if (s.tg === 'GPS_FAST_LOW_MOTION') { fastLowSec += s.dt; observedTags.add(s.tg) }
    else if (s.tg === 'GPS_MOVE_SENSOR_STILL') { moveStillSec += s.dt; observedTags.add(s.tg) }
    else if (s.tg === 'SENSOR_ACTIVE_GPS_ZERO') { gpsZeroSec += s.dt; observedTags.add(s.tg) }
    else if (s.tg === 'MECHANICAL_SHAKER_SUSPECT') { shakerSec += s.dt; observedTags.add(s.tg) }
    else if (s.tg === 'WALK_MOTION') walkSec += s.dt
    else if (s.tg === 'NORMAL_RUN_MOTION') normalSec += s.dt
  }
  const activeCount = segments.length
  let riskScore = 0
  let observedLabel = 'normal'
  if (activeCount > 0 && activeSec > 0) {
    const k = (100 * fastLowSec) / activeSec
    const u = (100 * moveStillSec) / activeSec
    const z = (100 * gpsZeroSec) / activeSec
    const j = (100 * shakerSec) / activeSec
    const q = (100 * walkSec) / activeSec
    const x = (100 * normalSec) / activeSec
    let score = 1.15 * k + 1.25 * u + 0.9 * z + 1 * j + 0.35 * q
    if (activeCount < 4 && activeSec < 35) score *= 0.5
    riskScore = Math.min(100, Math.max(0, Math.round(score)))
    if (u >= 30) observedLabel = 'observe_still_gps'
    else if (k >= 25) observedLabel = 'observe_vehicle'
    else if (j >= 35 || (z >= 45 && allGpsDist < 150)) observedLabel = 'observe_shaker'
    else if (q >= 65 && x < 15) observedLabel = 'observe_walk'
    else if (riskScore >= 40) observedLabel = 'observe_abnormal'
  } else {
    observedLabel = totalAccPoints < 20 ? 'observe_no_sensor' : 'observe_throttled'
  }
  const denominator = Math.max(1, activeSec)
  return {
    algoVersion: 'v3_obs',
    runType: String(input.runType),
    sensorStatus: totalAccPoints < 20 ? 'no_acc' : 'ok',
    accAvailable: totalAccPoints >= 20,
    gyroAvailable: totalGyroPoints >= 10,
    deviceBrand: input.profile.brand,
    deviceModel: input.profile.model,
    deviceSystem: input.profile.system,
    wxVersion: input.profile.wechatVersion,
    durationSec: duration,
    activeSensorSec: Math.round(activeSec),
    throttledSec: 0,
    pausedSec: 0,
    validSensorPct: 100,
    totalAccPoints,
    totalGyroPoints,
    avgAccHz: round(totalAccPoints / denominator, 2),
    avgGyroHz: round(totalGyroPoints / denominator, 2),
    accRmsAvg: round(weightedAr / denominator, 4),
    accRmsP90: round(quantile(arValues, 0.9), 4),
    accVarAvg: round(weightedAv / denominator, 4),
    gyroRmsAvg: gyroWeight > 0 ? round(weightedGr / gyroWeight, 4) : 0,
    cadenceSpmAvg: cadenceDenominator > 0 ? round(cadenceNumerator / cadenceDenominator, 2) : 0,
    cadenceSpmMedian: round(median(cadenceValues), 2),
    estimatedSteps,
    gpsActiveDistM: round(allGpsDist, 2),
    gpsAvgSpeedKmh: round((allGpsDist / denominator) * 3.6, 2),
    gpsMaxSpeedKmh: round(maxGs * 3.6, 2),
    stepStrideM: estimatedSteps > 10 && activeGpsDist > 0 ? round(activeGpsDist / estimatedSteps, 3) : 0,
    observedRiskScore: riskScore,
    observedLabel,
    observedTags: Array.from(observedTags),
    segments,
  }
}
