/**
 * **配速曲线**（全程速度轮廓）—— 纯函数、零依赖、有单测
 *
 * ## 它解决什么
 * 轨迹生成原来的速度是"围绕一个常数随机抖动"：均值恒定、**没有趋势**。
 * 真人不是这样：前一两分钟偏慢（热身）、有人后程越跑越快（负分割）、有人末段掉速（正分割）、
 * 也有人中段被带快。这些是**沿着时间轴的低频形状**，随机抖动模拟不出来（抖动是高频的）。
 *
 * ## 口径（三条硬约束，缺一就会动到报文自洽）
 *  1. **乘性**：瞬时速度 = 名义配速对应速度 × `f(t)`；`f` 只改"点怎么分布"，不改总里程；
 *  2. **零均值**：`mean(f) = 1`（本模块用 `envelopeMean()` 归一化）⇒ 平均配速、总时长、
 *     时长窗与拟合度全部不受影响；不归一化的话"慢启动"会顺带把平均配速拉慢，
 *     与任务时间窗打架；
 *  3. **有界**：`depth ≤ 0.15` 且落在 `[0.72, 1.32]` 的系数夹紧内 ⇒ 不会出现 12 m/s 的飞点。
 *
 * ⚠️ 参数是**按运动生理常识取的，不是实测**：服务端归档点列只有 `{latitude, longitude}`
 *   （没有逐点时间），拿不到"真人配速曲线"来对标（见 `ERROR.md` 与日志 2026-11-30 那轮）。
 *   所以这里给的是"像人"的形状，不声称"和某人真跑一致"。
 */

/** 配速曲线预设 id（存 localStorage / 生成器参数，**改名 = 旧设置回落默认**） */
export type PaceCurveId = 'flat' | 'warmup' | 'negative' | 'positive' | 'surge'

export interface PaceCurveDef {
  id: PaceCurveId
  /** 界面下拉用 */
  label: string
  /** 一句话说明（悬停提示） */
  note: string
}

/** 预设表（顺序 = 下拉顺序；`flat` 必须存在 —— 它是"关掉曲线形状"的安全默认） */
export const PACE_CURVES: readonly PaceCurveDef[] = [
  { id: 'flat', label: '匀速（只有随机抖动）', note: '全程围绕平均配速随机起伏，没有趋势。最保守的一档。' },
  { id: 'warmup', label: '慢启动（前 20% 偏慢）', note: '起步慢一些，热身之后回到平均配速。像多数人刚出楼门的那种跑法。' },
  { id: 'negative', label: '负分割（后程更快）', note: '起跑偏慢、越跑越快。认真跑的人常见的形状。' },
  { id: 'positive', label: '正分割（后程掉速）', note: '起跑偏快、末段掉速。体力分配一般的那种跑法。' },
  { id: 'surge', label: '中段加速', note: '中段（约全程一半）短暂提速，前后回到平均配速。' },
] as const

/** 默认预设：`flat`（不选曲线时行为与旧版逐字一致） */
export const DEFAULT_PACE_CURVE: PaceCurveId = 'flat'

/** 曲线深度（形状幅度）的取值口径：0~0.15，步长 0.01，默认 0.06（= 形状最多偏离平均 6%） */
export const PACE_CURVE_DEPTH_MIN = 0
export const PACE_CURVE_DEPTH_MAX = 0.15
export const PACE_CURVE_DEPTH_STEP = 0.01
export const PACE_CURVE_DEPTH_DEFAULT = 0.06

/**
 * 随机抖动幅度（相对标准差）与自相关。
 * ⚠️ 与 `generateRoute` 的 `speedJitterRatio` / `speedRho` **同一个来源**（改这里就两边一起变）。
 */
export const SPEED_JITTER_MIN = 0
export const SPEED_JITTER_MAX = 0.2
export const SPEED_JITTER_STEP = 0.01
export const SPEED_JITTER_DEFAULT = 0.1

export const SPEED_RHO_MIN = 0.5
export const SPEED_RHO_MAX = 0.98
export const SPEED_RHO_STEP = 0.01
export const SPEED_RHO_DEFAULT = 0.88

/** 按步长取整并夹紧（滑杆步长与报文口径用同一把尺） */
const snap = (value: number, min: number, max: number, step: number, fallback: number): number => {
  const v = Number(value)
  if (!Number.isFinite(v)) return fallback
  const snapped = Math.round(Math.min(max, Math.max(min, v)) / step) * step
  // 0.1 这类十进制步长会带出 0.30000000000000004 ⇒ 按步长的小数位回舍
  const digits = String(step).split('.')[1]?.length ?? 0
  return Number(snapped.toFixed(digits))
}

/** 曲线深度归一化（0~0.15，步长 0.01；坏值回落默认） */
export const clampPaceCurveDepth = (raw: unknown): number =>
  snap(Number(raw), PACE_CURVE_DEPTH_MIN, PACE_CURVE_DEPTH_MAX, PACE_CURVE_DEPTH_STEP, PACE_CURVE_DEPTH_DEFAULT)

/** 抖动幅度归一化（0~0.2，步长 0.01；坏值回落默认） */
export const clampSpeedJitter = (raw: unknown): number =>
  snap(Number(raw), SPEED_JITTER_MIN, SPEED_JITTER_MAX, SPEED_JITTER_STEP, SPEED_JITTER_DEFAULT)

/** 自相关归一化（0.50~0.98，步长 0.01；坏值回落默认） */
export const clampSpeedRho = (raw: unknown): number =>
  snap(Number(raw), SPEED_RHO_MIN, SPEED_RHO_MAX, SPEED_RHO_STEP, SPEED_RHO_DEFAULT)

/** 曲线 id 归一化（未知/空 ⇒ `flat`；**绝不抛错** —— 设置坏了不能挡住开跑） */
export function normalizePaceCurveId(raw: unknown): PaceCurveId {
  const id = String(raw ?? '').trim() as PaceCurveId
  return PACE_CURVES.some((c) => c.id === id) ? id : DEFAULT_PACE_CURVE
}

/**
 * **未归一化**的速度系数（`t` = 0..1 的进度；`depth` = 形状幅度）。
 *
 * 用速度（而不是配速）做乘性，因为轨迹推进是按"一步走多远"算的：
 * 速度快 ⇒ 步长大 ⇒ 同样的 1 秒间隔里点距更大。
 */
export function rawSpeedEnvelope(t: number, curve: PaceCurveId = DEFAULT_PACE_CURVE, depth = PACE_CURVE_DEPTH_DEFAULT): number {
  const x = Number.isFinite(t) ? Math.min(1, Math.max(0, t)) : 0
  const d = Number.isFinite(depth) ? Math.min(0.25, Math.max(0, depth)) : 0
  if (!(d > 0)) return 1
  switch (curve) {
    /** 慢启动：前 20% 线性偏慢，之后回到 1（归一化后后段会略高于 1） */
    case 'warmup':
      return x < 0.2 ? 1 - d * (1 - x / 0.2) : 1
    /** 负分割：从 `1-d` 线性升到 `1+d`（均值为 1，不用归一化也不偏） */
    case 'negative':
      return 1 + d * (2 * x - 1)
    /** 正分割：从 `1+d` 线性降到 `1-d` */
    case 'positive':
      return 1 - d * (2 * x - 1)
    /** 中段加速：高斯钟形，峰值在 50% 处（宽约 ±15%） */
    case 'surge': {
      const k = (x - 0.5) / 0.15
      return 1 + d * Math.exp(-0.5 * k * k)
    }
    default:
      return 1
  }
}

/**
 * 曲线在 [0,1] 上的**均值**（数值积分，均匀取 `samples+1` 点）。
 *
 * 用途：把 `rawSpeedEnvelope` 归一化成 `mean(f)=1`（见文件头第 2 条约束）。
 * 判据：`flat` ⇒ 1；`negative` / `positive` ⇒ 1（线性对称）；`warmup` / `surge` ⇒ < 1 或 > 1。
 */
export function envelopeMean(curve: PaceCurveId = DEFAULT_PACE_CURVE, depth = PACE_CURVE_DEPTH_DEFAULT, samples = 256): number {
  const n = Math.max(8, Math.round(samples))
  let sum = 0
  for (let i = 0; i <= n; i++) sum += rawSpeedEnvelope(i / n, curve, depth)
  const mean = sum / (n + 1)
  return mean > 1e-6 ? mean : 1
}

/**
 * **归一化**后的速度系数（`mean = 1`）——生成器与模拟跑表**都只能用它**，
 * 否则"看的和发的"会不一致（E33 同族：预览与实发不同源）。
 */
export function normalizedSpeedEnvelope(
  t: number,
  curve: PaceCurveId = DEFAULT_PACE_CURVE,
  depth = PACE_CURVE_DEPTH_DEFAULT,
  mean = envelopeMean(curve, depth),
): number {
  return rawSpeedEnvelope(t, curve, depth) / mean
}