/**
 * 高保真跑步轨迹生成（v74 实测有效的轨迹口径；纯函数、零框架依赖）
 *
 * 旧的 `generateCorridorRoute()` 用固定步长 + 按序号均分时间；上传后点与点之间几乎严格 1s 一个、
 * 每步距离方差也过小。v74 的真机点列实际具有：
 *   - 约 0.9~1.15s 的随机定位回调间隔，偶发 2~4.5s 的空档；
 *   - 1~3 段 3~15s 的短暂停留（期间位移很小）；
 *   - 1.6m 左右、时间强自相关的定位误差，以及 1~2 段 6~14m 的缓慢多路径漂移；
 *   - 每点完整的 `time:"YYYY-MM-DD HH:mm:ss"` 与毫秒 `timestamp`。
 *
 * 本文件是独立实现：只依赖线路点列和参数，不引用外部代码；同一种子确定性可复现，不给种子时每场随机。
 */
import { calculateRouteSimilarity, distanceMeters, type LatLng } from './routeSimilarity'

export interface RealisticTrackPoint {
  latitude: number
  longitude: number
  time: string
  timestamp: number
}

export interface RealisticTrackOptions {
  /** 官方线路点列（字符串或数字经纬度都可） */
  route: LatLng[]
  /** 目标里程（米）；生成后实测总长会被校准到其 ±3% 左右 */
  targetMeters: number
  /** 目标用时（秒，60~21600） */
  durationSeconds: number
  /** 起跑时刻（epoch ms）；首点 timestamp 等于它 */
  startMs: number
  /** 可选随机种子；省略时每场随机，固定时便于测试/复现 */
  seed?: number
}

export interface RealisticTrackResult {
  points: RealisticTrackPoint[]
  /** 0~1 两位小数字符串（按官方折线计算） */
  fitDegree: string
  /** 点列实测长度（米） */
  totalMeters: number
}

const MIN_INTERVAL_S = 0.9
const MAX_INTERVAL_S = 1.15
const GAP_CHANCE = 0.015
const GAP_MIN_S = 2
const GAP_MAX_S = 4.5
const PAUSE_MIN_S = 3
const PAUSE_MAX_S = 15
const GPS_SIGMA_M = 1.6
const DRIFT_MIN_M = 6
const DRIFT_MAX_M = 14
const METERS_PER_LAT_DEG = 111320

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))
const pad2 = (n: number): string => String(n).padStart(2, '0')
const round6 = (n: number): number => Math.round(n * 1e6) / 1e6

/** xorshift32：本模块独立使用的确定性 PRNG（非零种子） */
function makeRandom(seed: number): () => number {
  let state = (seed >>> 0) || 0x6d2b79f5
  return () => {
    state ^= state << 13
    state ^= state >>> 17
    state ^= state << 5
    return (state >>> 0) / 4294967296
  }
}

/** Box–Muller 生成近似标准正态（截断在 ±3σ） */
function standardNormal(random: () => number): number {
  const u = Math.max(1e-9, random())
  const v = random()
  return clamp(Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v), -3, 3)
}

function formatDateTime(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

interface Lap {
  nodes: { latitude: number; longitude: number }[]
  cumulative: number[]
  total: number
}

/** 把官方折线整理成闭合跑道：末点离起点 ≤150m 补首点；否则按原路往返（去程+回程）。 */
function makeLap(route: LatLng[]): Lap {
  if (!Array.isArray(route) || route.length < 2) throw new Error('官方线路至少需要 2 个点')
  const raw = route.map((p) => ({ latitude: Number(p.latitude), longitude: Number(p.longitude) }))
  if (raw.some((p) => !Number.isFinite(p.latitude) || !Number.isFinite(p.longitude))) throw new Error('官方线路含非法经纬度')
  const first = raw[0]!
  const last = raw[raw.length - 1]!
  const closed = distanceMeters(last.latitude, last.longitude, first.latitude, first.longitude) <= 150
  const nodes = closed ? [...raw, first] : [...raw, ...raw.slice(1, -1).reverse(), first]
  const cumulative = [0]
  for (let i = 1; i < nodes.length; i++) {
    const a = nodes[i - 1]!
    const b = nodes[i]!
    cumulative.push(cumulative[i - 1]! + distanceMeters(a.latitude, a.longitude, b.latitude, b.longitude))
  }
  const total = cumulative[cumulative.length - 1]!
  if (!(total >= 20)) throw new Error('官方线路总长不足 20m')
  return { nodes, cumulative, total }
}

function locateOnLap(lap: Lap, distance: number): { latitude: number; longitude: number } {
  const d = ((distance % lap.total) + lap.total) % lap.total
  // 线性查找即可：官方线路一般 7~24 个点。
  let seg = 0
  while (seg < lap.nodes.length - 2 && d > lap.cumulative[seg + 1]!) seg++
  const a = lap.nodes[seg]!
  const b = lap.nodes[seg + 1]!
  const segLen = lap.cumulative[seg + 1]! - lap.cumulative[seg]!
  const t = segLen > 0 ? clamp((d - lap.cumulative[seg]!) / segLen, 0, 1) : 0
  return { latitude: a.latitude + (b.latitude - a.latitude) * t, longitude: a.longitude + (b.longitude - a.longitude) * t }
}

/** 生成从 0 到 duration*1000 的非均匀毫秒时间表（含 0 与末点）。 */
function makeTimeline(durationSeconds: number, random: () => number): number[] {
  const totalMs = durationSeconds * 1000
  const offsets = [0]
  let elapsed = 0
  while (totalMs - elapsed > 1200) {
    let step = random() < GAP_CHANCE ? GAP_MIN_S + random() * (GAP_MAX_S - GAP_MIN_S) : MIN_INTERVAL_S + random() * (MAX_INTERVAL_S - MIN_INTERVAL_S)
    step = Math.min(step, (totalMs - elapsed) / 1000)
    const next = Math.min(totalMs, elapsed + Math.round(step * 1000))
    if (next > offsets[offsets.length - 1]!) offsets.push(next)
    elapsed = next
  }
  if (offsets[offsets.length - 1] !== totalMs) offsets.push(totalMs)
  return offsets
}

/** 选 1~3 个短暂停留窗，返回每个采样区间是否处于停留（位移乘 0.05~0.25）。 */
function markPauses(offsets: number[], random: () => number): boolean[] {
  const paused = new Array<boolean>(Math.max(0, offsets.length - 1)).fill(false)
  const count = 1 + Math.floor(random() * 3)
  for (let n = 0; n < count; n++) {
    const start = Math.floor(random() * Math.max(1, offsets.length - 3))
    let remainingMs = (PAUSE_MIN_S + random() * (PAUSE_MAX_S - PAUSE_MIN_S)) * 1000
    for (let i = start; i < paused.length && remainingMs > 0; i++) {
      paused[i] = true
      remainingMs -= offsets[i + 1]! - offsets[i]!
    }
  }
  return paused
}

/** 相邻点权重：正常段速度做缓慢 AR(1) 波动，停留段只移动很小距离。 */
function makeStepWeights(offsets: number[], paused: boolean[], random: () => number): number[] {
  let slowState = 0
  const weights: number[] = []
  for (let i = 0; i < offsets.length - 1; i++) {
    const seconds = (offsets[i + 1]! - offsets[i]!) / 1000
    if (paused[i]) {
      weights.push((0.05 + random() * 0.2) * seconds)
      continue
    }
    slowState = slowState * 0.9 + standardNormal(random) * 0.025
    const pace = clamp(1 + slowState + standardNormal(random) * 0.035, 0.72, 1.28)
    weights.push(pace * seconds)
  }
  return weights
}

/** 生成每个点的北/东向米偏移：AR(1) 基础噪声 + 1~2 段正弦包络的多路径漂移。 */
function makeOffsets(count: number, random: () => number): { north: number; east: number }[] {
  const offsets: { north: number; east: number }[] = []
  let north = standardNormal(random) * GPS_SIGMA_M
  let east = standardNormal(random) * GPS_SIGMA_M
  for (let i = 0; i < count; i++) {
    north = north * 0.9 + standardNormal(random) * GPS_SIGMA_M * 0.44
    east = east * 0.9 + standardNormal(random) * GPS_SIGMA_M * 0.44
    offsets.push({ north, east })
  }
  const bursts = 1 + Math.floor(random() * 2)
  for (let b = 0; b < bursts; b++) {
    const len = 20 + Math.floor(random() * 25)
    const start = Math.floor(random() * Math.max(1, count - len))
    const amplitude = DRIFT_MIN_M + random() * (DRIFT_MAX_M - DRIFT_MIN_M)
    const angle = random() * Math.PI * 2
    const dNorth = Math.sin(angle) * amplitude
    const dEast = Math.cos(angle) * amplitude
    for (let k = 0; k < len && start + k < count; k++) {
      const envelope = Math.sin(((k + 1) / (len + 1)) * Math.PI)
      offsets[start + k]!.north += dNorth * envelope
      offsets[start + k]!.east += dEast * envelope
    }
  }
  // 限制漂移峰值的偏移半径，避免个别点被甩出 14m 以内。
  for (const p of offsets) {
    const r = Math.hypot(p.north, p.east)
    if (r > DRIFT_MAX_M) {
      p.north *= DRIFT_MAX_M / r
      p.east *= DRIFT_MAX_M / r
    }
  }
  return offsets
}

function measureTrack(points: { latitude: number; longitude: number }[]): number {
  let sum = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!
    const b = points[i]!
    sum += distanceMeters(a.latitude, a.longitude, b.latitude, b.longitude)
  }
  return sum
}

/** 按目标里程/用时生成一条可提交的高保真闭合线路轨迹。 */
export function buildRealisticTrack(options: RealisticTrackOptions): RealisticTrackResult {
  const duration = Math.round(Number(options.durationSeconds))
  const target = Number(options.targetMeters)
  const startMs = Math.round(Number(options.startMs))
  if (!Number.isSafeInteger(duration) || duration < 60 || duration > 6 * 3600) throw new Error('用时超出 60s~6h 范围')
  if (!(target >= 200 && target <= 50000) || !Number.isFinite(startMs)) throw new Error('目标里程或起跑时刻无效')

  const lap = makeLap(options.route)
  const random = makeRandom(Number.isFinite(options.seed) ? Math.floor(Number(options.seed)) : Math.floor(Math.random() * 0xffffffff))
  const timeline = makeTimeline(duration, random)
  const paused = markPauses(timeline, random)
  const weights = makeStepWeights(timeline, paused, random)
  const weightTotal = weights.reduce((a, b) => a + b, 0)
  if (!(weightTotal > 0)) throw new Error('轨迹权重异常')
  // 移动距离之和固定 = target；靠 travel 缩放路线前进量来抵消 GPS 抖动多出来的链长。
  const increments = weights.map((w) => (w / weightTotal) * target)
  const noise = makeOffsets(timeline.length, random)
  const origin = random() * lap.total
  const cosLat = Math.cos((lap.nodes[0]!.latitude * Math.PI) / 180)

  const materialize = (travel: number): { latitude: number; longitude: number }[] => {
    const out: { latitude: number; longitude: number }[] = []
    let along = 0
    for (let i = 0; i < timeline.length; i++) {
      const base = locateOnLap(lap, origin + along * travel)
      const offset = noise[i]!
      let latitude = round6(base.latitude + offset.north / METERS_PER_LAT_DEG)
      let longitude = round6(base.longitude + offset.east / (METERS_PER_LAT_DEG * Math.max(0.01, cosLat)))
      const prev = out[i - 1]
      if (prev && prev.latitude === latitude && prev.longitude === longitude) longitude = round6(longitude + 0.000002)
      out.push({ latitude, longitude })
      if (i < increments.length) along += increments[i]!
    }
    return out
  }

  let travel = 1
  let coordinates = materialize(travel)
  for (let attempt = 0; attempt < 3; attempt++) {
    const measured = measureTrack(coordinates)
    const next = clamp(travel + (target - measured) / target, 0.7, 1.25)
    if (Math.abs(next - travel) < 0.001) break
    travel = next
    coordinates = materialize(travel)
  }
  const totalMeters = measureTrack(coordinates)
  const points: RealisticTrackPoint[] = coordinates.map((p, i) => {
    const timestamp = startMs + timeline[i]!
    return { latitude: p.latitude, longitude: p.longitude, timestamp, time: formatDateTime(timestamp) }
  })
  const fitDegree = calculateRouteSimilarity(options.route, points).toFixed(2)
  return { points, fitDegree, totalMeters: Math.round(totalMeters * 100) / 100 }
}
