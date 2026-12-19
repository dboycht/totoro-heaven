/**
 * v74 `MotionAnalyzer` v3_obs 遥测仿真（纯函数，零框架依赖）
 *
 * 依据：`_mp-analyze/v74/extracted_v74/app-service.js` 的模块 `2D0EEA020A0D562F4B688205E3F50C17.js`
 * （`_analyzeSegment` / `_tagSegment` / `_mergeTwoSegments` / `_buildSummary`）。
 *
 * 口径：
 *   - 官方是手机加速度计/陀螺仪 ~16.7Hz 采样后按约 10s 分段聚合，**不上传原始 x/y/z 采样**；
 *   - 这里按“正常跑步”生成同等结构的**聚合段**（`ar/ap/av/gr/hz/sp/iv/avc/gd/gs`），再走官方
 *     同序的分段标签与风险汇总算法（`observedRiskScore` / `observedLabel` / `observedTags`）；
 *   - 全程固定确定性伪随机（种子来自 `startMs`），同一笔运行重复构造得到同一份遥测；
 *   - 不用随机值硬凑一个与里程/时长无关的“正常”：`gpsActiveDistM`、`durationSec`、`estimatedSteps`
 *     与本次 `km` / `durationSeconds` 同源；`device*` 取当前设备画像（与 `phoneInfo` / `version` 对齐）。
 */
import type { MpMotionTelemetry, MpMotionTelemetrySegment } from '../../src/mp/types'

export interface MotionTelemetryProfile {
  brand: string
  model: string
  system: string
  wechatVersion: string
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
}

const SAMPLE_HZ = 1000 / 60 // wx.startAccelerometer({ interval: "ui" }) ≈ 16.67Hz

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n))
const round = (n: number, digits = 2): number => {
  const p = 10 ** digits
  return Math.round(n * p) / p
}

/** 确定性 Mulberry32（避免 Math.random 让同一次运行两次构造不一致） */
function createRng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** 确定性模拟轨迹点的 GPS accuracy（米，5~30）；用于官方原始点形态的 `pointList[].accuracy` */
export function simulatePointAccuracies(count: number, seed: number): number[] {
  const rng = createRng((seed ^ 0x9e3779b9) >>> 0)
  return Array.from({ length: Math.max(0, count) }, () => round(5 + rng() * 25, 1))
}

/** 与官方 `_tagSegment` 同序（第一个命中即返回） */
function tagSegment(s: {
  st: string
  fg: number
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
  if (s.gd >= 10 && s.gs >= 1.5 && s.ar < 0.08 && (!s.gyroAvailable || s.gr < 0.12)) {
    return 'GPS_MOVE_SENSOR_STILL'
  }
  if (s.hz >= 1.8 && s.iv > 0 && s.iv < 0.045 && s.avc > 0 && s.avc < 0.06) {
    return 'MECHANICAL_SHAKER_SUSPECT'
  }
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

/** 把总时长切成官方口味的 ~10s 段（最多 180 段，末段太短并入前段） */
function segmentDurations(durationSeconds: number): number[] {
  const duration = Math.max(1, Math.round(durationSeconds))
  const chunk = Math.max(10, Math.ceil(duration / 180))
  const out: number[] = []
  for (let remain = duration; remain > 0; ) {
    const d = Math.min(chunk, remain)
    out.push(d)
    remain -= d
  }
  if (out.length > 1 && out[out.length - 1]! < 2) {
    out[out.length - 2] = out[out.length - 2]! + out[out.length - 1]!
    out.pop()
  }
  return out
}

export function simulateMotionTelemetry(input: SimulateMotionTelemetryInput): MpMotionTelemetry {
  const duration = Math.max(1, Math.round(input.durationSeconds))
  const km = Number.isFinite(input.km) && input.km > 0 ? input.km : 0
  const gpsTotalM = round(km * 1000, 2)
  const speedKmh = duration > 0 ? (gpsTotalM / 1000) / (duration / 3600) : 0
  const seed =
    input.seed !== undefined
      ? input.seed
      : (Math.floor(input.startMs) ^ Math.round(duration * 31) ^ Math.round(km * 1000 * 17)) >>> 0
  const rng = createRng(seed)

  const ds = segmentDurations(duration)
  /** 距离按段分配（轻微速度抖动，最后一段补差保证总和精确 = km×1000） */
  const weights = ds.map(() => 0.97 + rng() * 0.06)
  const weightSum = weights.reduce((a, b) => a + b, 0)
  const gds: number[] = []
  let allocated = 0
  for (let i = 0; i < ds.length; i++) {
    const gd = i === ds.length - 1 ? round(gpsTotalM - allocated, 2) : round((gpsTotalM * weights[i]!) / weightSum, 2)
    gds.push(gd)
    allocated += gd
  }
  // 浮点累加可能让末段出现极小误差：修正到精确总里程
  if (gds.length) gds[gds.length - 1] = round(gpsTotalM - gds.slice(0, -1).reduce((a, b) => a + b, 0), 2)

  /** 步频：按速度落在正常跑步区间（150~185 spm），并给每段一点自然抖动 */
  const cadenceBaseSpm = clamp(155 + speedKmh, 150, 185)
  const segments: MpMotionTelemetrySegment[] = []
  let elapsed = 0
  for (let i = 0; i < ds.length; i++) {
    const dt = ds[i]!
    const gd = gds[i]!
    const gs = round(gd / dt, 2)
    const hz = round(clamp(cadenceBaseSpm / 60 + (rng() - 0.5) * 0.18, 2.2, 3.6), 2)
    const ar = round(1.9 + rng() * 0.6, 4)
    const av = round(ar * ar, 4)
    const ap = round(ar * (1.55 + rng() * 0.25), 4)
    const gr = round(0.16 + rng() * 0.08, 4)
    const iv = round(0.11 + rng() * 0.09, 4)
    const avc = round(0.2 + rng() * 0.12, 4)
    const ac = Math.max(0, Math.round(SAMPLE_HZ * dt))
    const gc = ac
    const tg = tagSegment({
      st: 'active',
      fg: 1,
      ar,
      gr,
      hz,
      gs,
      gd,
      iv,
      avc,
      gyroAvailable: gc >= 5,
    })
    segments.push({
      ts: input.startMs + elapsed * 1000,
      dt: round(dt, 2),
      st: 'active',
      fg: 1,
      ac,
      gc,
      ar,
      ap,
      av,
      gr,
      hz,
      sp: Math.max(1, Math.round(hz * dt)),
      gd,
      gs,
      iv,
      avc,
      tg,
    })
    elapsed += dt
  }

  const activeSec = segments.filter((s) => s.st !== 'throttled').reduce((a, s) => a + s.dt, 0)
  const throttledSec = segments.filter((s) => s.st === 'throttled').reduce((a, s) => a + s.dt, 0)
  const fullSec = activeSec + throttledSec
  const activeSegs = segments.filter((s) => s.st !== 'throttled')
  const totalAccPoints = segments.reduce((a, s) => a + s.ac, 0)
  const totalGyroPoints = segments.reduce((a, s) => a + s.gc, 0)
  const activeGpsDist = activeSegs.reduce((a, s) => a + s.gd, 0)
  const totalGpsDist = segments.reduce((a, s) => a + s.gd, 0)
  const estimatedSteps = activeSegs.reduce((a, s) => a + s.sp, 0)
  const gyroSegs = activeSegs.filter((s) => s.gc >= 5)
  const gyroSec = gyroSegs.reduce((a, s) => a + s.dt, 0)
  const cadenceSegs = activeSegs.filter((s) => s.hz > 0)
  const cadenceSec = cadenceSegs.reduce((a, s) => a + s.dt, 0)

  /** 与官方 `_buildSummary` 同口径的标签累计与风险分 */
  let fastLowMotionSec = 0
  let moveStillSec = 0
  let gpsZeroSec = 0
  let shakerSec = 0
  let walkSec = 0
  let normalSec = 0
  const observedTags = new Set<string>()
  for (const s of activeSegs) {
    if (s.tg === 'GPS_FAST_LOW_MOTION') {
      fastLowMotionSec += s.dt
      observedTags.add(s.tg)
    } else if (s.tg === 'GPS_MOVE_SENSOR_STILL') {
      moveStillSec += s.dt
      observedTags.add(s.tg)
    } else if (s.tg === 'SENSOR_ACTIVE_GPS_ZERO') {
      gpsZeroSec += s.dt
      observedTags.add(s.tg)
    } else if (s.tg === 'MECHANICAL_SHAKER_SUSPECT') {
      shakerSec += s.dt
      observedTags.add(s.tg)
    } else if (s.tg === 'WALK_MOTION') {
      walkSec += s.dt
    } else if (s.tg === 'NORMAL_RUN_MOTION') {
      normalSec += s.dt
    }
  }
  const activeCount = activeSegs.length
  let riskScore = 0
  let observedLabel = 'normal'
  if (activeCount > 0 && activeSec > 0) {
    const k = (100 * fastLowMotionSec) / activeSec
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
    else if (j >= 35 || (z >= 45 && totalGpsDist < 150)) observedLabel = 'observe_shaker'
    else if (q >= 65 && x < 15) observedLabel = 'observe_walk'
    else if (riskScore >= 40) observedLabel = 'observe_abnormal'
  } else {
    observedLabel = totalAccPoints < 20 ? 'observe_no_sensor' : 'observe_throttled'
  }

  const sensorStatus = totalAccPoints < 20 ? 'no_acc' : throttledSec > 0 ? 'partial_throttled' : 'ok'

  return {
    algoVersion: 'v3_obs',
    runType: String(input.runType),
    sensorStatus,
    accAvailable: totalAccPoints >= 20,
    gyroAvailable: totalGyroPoints >= 10,
    deviceBrand: input.profile.brand,
    deviceModel: input.profile.model,
    deviceSystem: input.profile.system,
    wxVersion: input.profile.wechatVersion,
    durationSec: duration,
    activeSensorSec: Math.round(activeSec),
    throttledSec: Math.round(throttledSec),
    pausedSec: 0,
    validSensorPct: fullSec > 0 ? round((activeSec / fullSec) * 100, 2) : 0,
    totalAccPoints,
    totalGyroPoints,
    avgAccHz: round(totalAccPoints / Math.max(1, fullSec), 2),
    avgGyroHz: round(totalGyroPoints / Math.max(1, fullSec), 2),
    accRmsAvg: activeSec > 0 ? round(activeSegs.reduce((a, s) => a + s.ar * s.dt, 0) / activeSec, 4) : 0,
    accRmsP90: round(quantile(activeSegs.map((s) => s.ar), 0.9), 4),
    accVarAvg: activeSec > 0 ? round(activeSegs.reduce((a, s) => a + s.av * s.dt, 0) / activeSec, 4) : 0,
    gyroRmsAvg: gyroSec > 0 ? round(gyroSegs.reduce((a, s) => a + s.gr * s.dt, 0) / gyroSec, 4) : 0,
    cadenceSpmAvg:
      cadenceSec > 0 ? round(cadenceSegs.reduce((a, s) => a + 60 * s.hz * s.dt, 0) / cadenceSec, 2) : 0,
    cadenceSpmMedian: round(median(cadenceSegs.map((s) => 60 * s.hz)), 2),
    estimatedSteps,
    gpsActiveDistM: round(totalGpsDist, 2),
    gpsAvgSpeedKmh: fullSec > 0 ? round((totalGpsDist / fullSec) * 3.6, 2) : 0,
    gpsMaxSpeedKmh: round(3.6 * Math.max(0, ...segments.map((s) => s.gs)), 2),
    stepStrideM: estimatedSteps > 10 && activeGpsDist > 0 ? round(activeGpsDist / estimatedSteps, 3) : 0,
    observedRiskScore: riskScore,
    observedLabel,
    observedTags: Array.from(observedTags),
    segments,
  }
}
