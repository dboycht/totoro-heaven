/**
 * 提交数据构造与自洽性校验
 *
 * 背景：小程序服务端会（可能）校验「里程 × 时长 × 配速 × 步数」是否互相算得通，
 *       并且客户端本身有「瞬时速度 > 12 m/s 视为飞点」的同类规则。
 *       这里集中做数字格式化 + 自洽校验，避免提交出算术上不可能的数据。
 *
 * 逆向依据：`_mp-analyze/小程序逆向分析.md` 第 5.2 节（速度阈值）与第 5.4 节（cheatScore）
 */

import { distanceMeters, pathLengthMeters, type LatLng } from './routeSimilarity'

/** 秒 → HH:mm:ss */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds))
  const hh = Math.floor(s / 3600)
  const mm = Math.floor((s % 3600) / 60)
  const ss = s % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(hh)}:${pad(mm)}:${pad(ss)}`
}

/** HH:mm:ss → 秒（非法返回 0） */
export function parseDuration(text: string): number {
  const parts = String(text || '').split(':').map((x) => Number(x) || 0)
  if (parts.length === 3) return parts[0]! * 3600 + parts[1]! * 60 + parts[2]!
  if (parts.length === 2) return parts[0]! * 60 + parts[1]!
  return 0
}

/** 秒/公里 → 配速字符串 5'30" */
export function formatPace(secPerKm: number): string {
  if (!Number.isFinite(secPerKm) || secPerKm <= 0) return `0'00"`
  const total = Math.round(secPerKm)
  const min = Math.floor(total / 60)
  const sec = total % 60
  return `${min}'${String(sec).padStart(2, '0')}"`
}

/** 配速字符串 → 秒/公里 */
export function parsePace(text: string): number {
  const m = /^(\d+)'(\d{1,2})"?$/.exec(String(text || '').trim())
  if (!m) return 0
  return Number(m[1]) * 60 + Number(m[2])
}

/** 由归档真实用时反算出的配速与时长（秒） */
export interface RealPathPace {
  /** 归档里的真实用时（秒，整数） */
  usedTimeSeconds: number
  /** 配速（秒/公里，整数）= 用时 ÷ 里程 */
  paceSecPerKm: number
}

/**
 * 🆕 2026-11-18（用户问"为什么真实路径提交的配速是固定数值"）：**用归档里的真实用时反算本次配速/时长**。
 *
 * 背景：真实路径原先走「原样载入并结算」，用时按**右栏「配速策略」下拉**（默认 360 = 6'00"）重算，
 * 而导出元信息里本来就带着服务端原文 `usedTime` —— 于是每次提交都是同一个配速。
 * 现在优先用 `usedTime ÷ km`：轨迹是真跑出来的，用时也该是真跑出来的那次。
 *
 * 判据（读不出就返回 `null`，调用方回落到"按当前配速重算"，行为与旧版逐字一致）：
 *   · `usedTime` 必须是可解析的 `HH:mm:ss` / `HH:mm`，且 > 0 秒；
 *   · `km` 必须 > 0；
 *   · 反算出的配速落在**常见范围**（2'00"~20'00"，与 `buildRunStats` 同口径），否则视为坏数据。
 *
 * ⚠️ 位置刻意放这里（不放 `utils/mp/realPath.ts`）：**realPath.ts 必须保持零 import** ——
 *    多个浏览器探针直接用 Node ESM `import ... from '.../utils/mp/realPath.ts'`，
 *    解析不了无扩展名的相对导入（实测报 `Cannot find module .../utils/mp/runData`）。
 */
export function resolveRealPathPace(usedTime: string, km: number): RealPathPace | null {
  const seconds = parseDuration(usedTime)
  if (!(seconds > 0) || !(km > 0)) return null
  const paceSecPerKm = Math.round(seconds / km)
  if (paceSecPerKm < 120 || paceSecPerKm > 1200) return null
  return { usedTimeSeconds: seconds, paceSecPerKm }
}

export interface RunStatsInput {
  /** 里程（公里） */
  distanceKm: number
  /** 时长（秒） */
  durationSeconds: number
  /** 步数（不给则按 1200 步/公里估算，对齐原版公式） */
  steps?: number
  /** 体重（kg），不给则不估算卡路里 */
  weightKg?: number
  /** runType：0 阳光跑 / 1 自由跑（提交口径） */
  runType?: number
}

export interface RunStats {
  km: string
  usedTime: string
  avgSpeed: string
  steps: string
  kcal?: string
  /** 校验是否通过 */
  ok: boolean
  /** 校验发现的问题 */
  problems: string[]
}

/**
 * 步数估算：约 1200 步/公里（对齐原版数据生成公式）。
 *
 * ⚠️ 2026-09-21 更名（诚实化）：第二个参数原叫 `jitterRatio`（"抖动比例"），但实现用的是
 * **只与里程有关的确定性公式**（正弦哈希）—— **同一个里程永远得到同一个步数**，参数带不来任何随机性。
 * 名字与行为不符会误导后来者，故改名 `biasRatio`（按里程的固定偏移比例）并在注释里写明。
 * 📌 影响面：这个值**只用于界面展示** —— 真包里 `steps` 恒为空串（见 `submitPayload.ts`），从不提交。
 */
export const estimateSteps = (distanceKm: number, biasRatio = 0.04): number => {
  const base = distanceKm * 1200
  /**
   * ⚠️ 2026-09-21 审计修复（B5，运算符优先级）：
   * 原式 `1 + (sin(...) * 43758.5453) % biasRatio` 里 **`%` 优先级高于 `+`** ⇒ 实际是
   * `1 + ((sin*43758.5453) % 0.04)`，而 `x % 0.04` 的值域只有 ±0.04 ⇒ factor 恒在 0.96~1.04、
   * 且多数里程下取整后与 `base` 完全相同 —— `biasRatio` 形同摆设（改名也没改行为）。
   * 现在先 `% 1` 取小数部分（值域 ±1），再乘幅度 ⇒ factor ∈ 1 ± biasRatio，才是"按里程的固定偏移"的本意。
   * 📌 影响面：该值**只进 `run.result.estimatedSteps`**，真包 `steps` 恒为空串、界面也没有读它 ⇒ 不影响提交。
   */
  const factor = 1 + ((Math.sin(distanceKm * 12.9898) * 43758.5453) % 1) * biasRatio
  return Math.max(0, Math.round(base * factor))
}

/** 卡路里估算：跑步 MET≈8.0，kcal = MET × 体重(kg) × 小时数 */
export const estimateKcal = (weightKg: number, durationSeconds: number, met = 8): number =>
  Math.max(0, Math.round(met * weightKg * (durationSeconds / 3600)))

/**
 * 构造并校验提交数据
 * @param input 里程 / 时长 / 步数等
 */
export function buildRunStats(input: RunStatsInput): RunStats {
  const problems: string[] = []
  const { distanceKm, durationSeconds } = input

  if (!(distanceKm > 0)) problems.push('里程必须大于 0')
  if (!(durationSeconds > 0)) problems.push('时长必须大于 0')

  const avgSpeedSecPerKm = distanceKm > 0 ? durationSeconds / distanceKm : 0
  const avgSpeedMps = durationSeconds > 0 ? (distanceKm * 1000) / durationSeconds : 0

  // 客户端同类规则：瞬时速度 > 12 m/s 视为飞点；这里用平均值做粗筛
  if (avgSpeedMps > 12) problems.push(`平均速度 ${avgSpeedMps.toFixed(2)} m/s 超过 12 m/s（会被判飞点）`)
  if (avgSpeedMps > 0 && avgSpeedMps < 0.5) problems.push(`平均速度 ${avgSpeedMps.toFixed(2)} m/s 过低，疑似静止`)
  if (avgSpeedSecPerKm > 0 && (avgSpeedSecPerKm < 120 || avgSpeedSecPerKm > 1200)) {
    problems.push(`配速 ${formatPace(avgSpeedSecPerKm)} 超出常见范围（2'00"~20'00"）`)
  }

  const steps = input.steps ?? estimateSteps(distanceKm)

  return {
    km: Number(distanceKm).toFixed(2),
    usedTime: formatDuration(durationSeconds),
    avgSpeed: formatPace(avgSpeedSecPerKm),
    steps: String(steps),
    kcal: input.weightKg ? String(estimateKcal(input.weightKg, durationSeconds)) : undefined,
    ok: problems.length === 0,
    problems,
  }
}

/** 轨迹逐点速度检查（返回异常点索引） */
export function findSpeedOutliers(points: LatLng[], timestampsMs: number[], maxMps = 12): number[] {
  const bad: number[] = []
  if (points.length < 2) return bad
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!
    const b = points[i]!
    const dt = (timestampsMs[i]! - timestampsMs[i - 1]!) / 1000
    if (dt <= 0) continue
    const d = pathLengthMeters([a, b])
    if (d / dt > maxMps) bad.push(i)
  }
  return bad
}

/**
 * 时间字段构造
 * 小程序源码按 `split('T')` 取段：evaluateDate=第0段、startTime/endTime=第1段。
 * ⚠️ 真实格式（是否带时区、是否 T 分隔）需真包验证（TODO(verify)）。
 */
export interface TimeFields {
  evaluateDate: string
  startTime: string
  endTime: string
  /** 内部使用的完整时间戳 */
  createTimeISO: string
  endTimeISO: string
}

export function buildTimeFields(startMs: number, endMs: number): TimeFields {
  const pad = (n: number) => String(n).padStart(2, '0')
  const fmtDate = (ms: number) => {
    const d = new Date(ms)
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
  }
  const fmtTime = (ms: number) => {
    const d = new Date(ms)
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  }
  const iso = (ms: number) => `${fmtDate(ms)}T${fmtTime(ms)}`
  return {
    evaluateDate: fmtDate(startMs),
    startTime: fmtTime(startMs),
    endTime: fmtTime(endMs),
    createTimeISO: iso(startMs),
    endTimeISO: iso(endMs),
  }
}

/** 单点时间：`HH:mm:ss`（与 buildTimeFields 同一格式） */
export function formatClock(ms: number): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const d = new Date(ms)
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** 轨迹点 `time`：v74 官方 `getCurrentTime()` 返回完整本地日期时间（不是 HH:mm:ss） */
export function formatPointDateTime(ms: number): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/**
 * 给轨迹点补上 v74 的 `time`（`YYYY-MM-DD HH:mm:ss`）与 `timestamp`（毫秒）——
 * 缺 time 会被判「GPS位置为空！」拒收；v74 `getCurrentTime()` 实测是完整日期时间，早期抓包误记为 HH:mm:ss。
 *
 * 依据（2026-09-16 查实）：
 *   - 小程序攒点时就带时间：`{latitude, longitude, time: this.getCurrentTime(), timestamp: o}`；
 *   - 我们 9-14 那次提交的抓包响应：`code:"1", message:"GPS位置为空！"`，而 `detailPointCount=1036`
 *     —— 即"点有，但服务端认为无效"，根因就是**点里没有 `time`**；
 *   - 现象：云端该条 `getSunrunArchDetail.pointList = null` → 详情页地图**没有轨迹**（真跑有 1121 个点）。
 *
 * 时间按「1 秒 1 点」均匀铺开（首点=起跑时刻，末点=结束时刻），与小程序 ~1Hz 的真实采样一致；
 * v74 同时带 `timestamp`（毫秒），与 `time` 同源（官方原始点/插值点均有，`accuracy` 仅原始点有）。
 */
export interface PointTimeOptions {
  /**
   * 🆕 2026-11-30（真实路径"断点补时"）：**段距离超过这个阈值就按距离折算秒数**（米）。
   *
   * 为什么需要：真跑归档**只有坐标、没有逐点时间**；回放时若按序号均分时间，
   * 一个 30~90 m 的 GPS 断点会被压进 1~2 秒 ⇒ 几十 m/s 的飞点（实测 22 条归档里最长 87.8 m）。
   * 断点段按**平均速度**折算秒数，就等价于"那几十米确实是慢慢走过去的"，瞬时速度回到正常范围。
   * 传 `Infinity`/0/负数 ⇒ 关掉，退回旧的"按序号均分"。
   */
  gapThresholdM?: number
  /** 断点段折算用的速度（m/s）；缺省 = 全程平均速度（= 总距离 ÷ 总时长） */
  gapSpeedMps?: number
}

export function withPointTimes<T extends { latitude: number; longitude: number }>(
  points: T[],
  startMs: number,
  durationSeconds: number,
  options: PointTimeOptions = {},
): (T & { time: string; timestamp: number })[] {
  const n = points.length
  if (!n) return []
  const span = Math.max(0, Math.round(durationSeconds))

  /** 旧的等分口径：`at_i = span·i/(n-1)`（**点数=时长+1 时就是严格 1 秒 1 点**） */
  const evenly = (i: number) => (n === 1 ? 0 : Math.round((span * i) / (n - 1)))
  const stamped = <P extends T>(p: P, atSeconds: number): P & { time: string; timestamp: number } => {
    const timestamp = startMs + atSeconds * 1000
    return { ...p, time: formatPointDateTime(timestamp), timestamp }
  }

  const threshold = Number(options.gapThresholdM ?? 8)
  if (!(threshold > 0) || !Number.isFinite(threshold) || n < 3 || !(span > 0)) {
    return points.map((p, i) => stamped(p, evenly(i)))
  }

  /** ① 逐段距离（用来识别"真丢点"造成的长跳段） */
  const steps: number[] = []
  let total = 0
  for (let i = 1; i < n; i++) {
    const d = distanceMeters(points[i - 1]!.latitude, points[i - 1]!.longitude, points[i]!.latitude, points[i]!.longitude)
    steps.push(Number.isFinite(d) ? d : 0)
    total += Number.isFinite(d) ? d : 0
  }
  const isGap = steps.map((d) => d > threshold)
  const gapCount = isGap.filter(Boolean).length
  if (!gapCount || !(total > 0)) {
    return points.map((p, i) => stamped(p, evenly(i)))
  }

  /** ② 断点段按速度折算用时，其余段均分剩余时间（加起来仍等于 span） */
  const avgSpeed = total / span
  const gapSpeed = Number(options.gapSpeedMps) > 0 ? Number(options.gapSpeedMps) : avgSpeed
  let gapTime = 0
  for (let i = 0; i < steps.length; i++) if (isGap[i]) gapTime += steps[i]! / gapSpeed
  // 断点"太慢"会把整段时长吃光（平均速度估偏/点太少）⇒ 退回等分，绝不产出负的每段时长
  if (!(gapTime < span * 0.95)) {
    return points.map((p, i) => stamped(p, evenly(i)))
  }
  const restCount = steps.length - gapCount
  const perStep = restCount > 0 ? (span - gapTime) / restCount : 0

  /** ③ 累计（浮点）→ 取整 → 夹到 [0, span]，末点强制等于起跑+时长 */
  let cursor = 0
  const out: (T & { time: string; timestamp: number })[] = [stamped(points[0]!, 0)]
  for (let i = 0; i < steps.length; i++) {
    cursor += isGap[i] ? steps[i]! / gapSpeed : perStep
    const at = Math.max(0, Math.min(span, Math.round(cursor)))
    out.push(stamped(points[i + 1]!, at))
  }
  out[out.length - 1] = stamped(points[n - 1]!, span)
  return out
}
