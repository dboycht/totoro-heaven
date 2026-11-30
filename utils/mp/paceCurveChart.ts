/**
 * **配速曲线的可视化数据**（纯函数、零依赖、有单测）—— 2026-11-30
 *
 * 用户在跑步页选了曲线与抖动之后要"看得见形状"，而不是只有几个滑杆数字。
 * 本模块只负责**算出一串可画的数据**（界面组件 `PaceCurveChart.vue` 只画、不再算）：
 *
 * ## 口径
 *   · 曲线是在**速度**空间定义的（`utils/mp/paceCurve.ts` 的 `normalizedSpeedEnvelope`）；
 *     而人看的是**配速**（分钟/公里，越往上越慢）⇒ 这里取倒数：`瞬时配速 = 基准配速 ÷ 速度系数`；
 *   · **基准配速** = 跑步页当前选中的配速档位（采样后的那一个值）；
 *   · **阴影带** = 随机抖动的 ±1σ 区间：`速度系数 × (1 ± σ)` ⇒ 配速的慢/快边界
 *     （画 ±2σ 会把 10% 的抖动摊成"上下各 25% 配速差"，图被带子淹没；±1σ 更利于看形状）；
 *   · 横轴是**进度**（0 = 起跑，1 = 终点）。点按时间均分 ⇒ 进度同时就是时间进度。
 *
 * ⚠️ 这里画的是**示意**：计划形状 + 一条按 σ/ρ 抽出来的痕迹（做过轻度平滑）。
 *    开跑时生成器会用自己的 seed 再抽一条，图与实跑**不要求逐点一致**。
 *
 * ## 两轮用户反馈定下的口径（2026-11-30）
 *   ① 先"太光滑" ⇒ 图上开始画抽样痕迹；
 *   ② 再"全是毛刺" ⇒ 抽出痕迹后做居中滑动平均（`smooth`），并把 ρ 从"每秒"换算到"每个图上点"
 *      （`ρ_eff = ρ^secondsPerPoint`，0.88^10 ≈ 0.28）。否则相当于把抖动当成慢 10 倍的漂移，
 *      画出来是大波浪（比真实情况夸张）。
 */
import { DEFAULT_PACE_CURVE, envelopeMean, normalizedSpeedEnvelope, type PaceCurveId } from './paceCurve'

/** 一个采样点：中位配速 + 抖动带的快/慢边界（秒/公里） */
export interface PaceCurvePoint {
  /** 进度 0..1（= 时间进度 = 里程进度） */
  t: number
  /** 中位瞬时配速（秒/公里） */
  paceSecPerKm: number
  /** 抖动带的下沿 = 最快（秒/公里，数值较小） */
  fastSecPerKm: number
  /** 抖动带的上沿 = 最慢（秒/公里，数值较大） */
  slowSecPerKm: number
}

/** 一条**抽样后的**配速痕迹（图上那条带毛刺的线）：真实跑起来的样子，不是计划形状 */
export interface PaceTracePoint {
  t: number
  paceSecPerKm: number
}

export interface PaceCurveSeries {
  points: PaceCurvePoint[]
  /**
   * 🆕 2026-11-30（用户口径「曲线有点平滑了，添加一些随机抖动」）：
   * **按当前 σ / ρ 抽出来的一条真实痕迹**（与生成器同一条 OU：`dev = ρ·dev + σ√(1-ρ²)·N(0,1)`）。
   * 图上画的正是它；`points` 那条平滑线只是"计划形状"的参考（画成细虚线）。
   */
  trace: PaceTracePoint[]
  /** 基准配速（= 当前档位；秒/公里） */
  baseSecPerKm: number
  /** 全程中位配速的最快 / 最慢（秒/公里） */
  fastestSecPerKm: number
  slowestSecPerKm: number
  /** 起跑 / 中段 / 终点三处的瞬时配速（用于界面上的三行小字） */
  startSecPerKm: number
  midSecPerKm: number
  endSecPerKm: number
  /** 最快与最慢相差的百分比（相对基准；0 = 完全平） */
  spreadPct: number
}

/** 基准配速的兜底（没选档位/坏值 ⇒ 6'00"/km，只影响预览图的纵轴） */
export const PACE_CHART_FALLBACK_SEC_PER_KM = 360

/**
 * 生成用于画图的数据序列。
 *
 * @param input.baseSecPerKm 基准配速（跑步页当前档位；非法/≤0 用兜底 6'00"）
 * @param input.curve        曲线预设
 * @param input.depth        曲线幅度（0~0.15）
 * @param input.jitter       随机抖动 σ（0~0.2；只用于画阴影带，不参与抽样）
 * @param input.samples      采样点数（默认 81，足够平滑且不重）
 */
export function buildPaceCurveSeries(input: {
  baseSecPerKm?: number
  curve?: PaceCurveId
  depth?: number
  jitter?: number
  /** 抖动自相关（与生成器的 `speedRho` 同义；默认 0.88，**定义在 1 秒步长上**） */
  rho?: number
  /**
   * 图上两个采样点之间约等于多少**秒**（默认 10）。
   *
   * 为什么需要：生成器的 ρ 是"**每秒**的自相关"，而图上只有 100 来个点 ⇒ 每点隔约 10 秒。
   * 直接把 ρ 按"每个采样点"用，等于把抖动当成比真实慢 10 倍的慢漂 —— 图上会出现大幅度的假起伏
   * （用户实测：先"全是毛刺"、平滑后又成"大波浪"）。正确做法：ρ_eff = ρ^秒数（0.88^10 ≈ 0.28）。
   */
  secondsPerPoint?: number
  /** 抽样种子（同 seed ⇒ 同一条痕迹；界面用「换一条」按钮换它） */
  seed?: number
  /**
   * 🆕 2026-11-30（用户口径「小抖动，不是全是毛刺」）：痕迹的**平滑窗口**（点数，默认 0 = 不滑）。
   *
   * 为什么需要：生成器的抖动是**每秒**的（σ=10%、ρ=0.88 ⇒ 相关时间约 8 秒），
   * 直接按"整段 100 多个采样点"画出来就是一条锯齿 —— 那是真实逐点噪声，但**看不出趋势**。
   * 图上要的是"略带起伏"：把逐段毛刺平滑掉、只留慢漂，幅度的真实范围交给阴影带表示。
   */
  smooth?: number
  samples?: number
}): PaceCurveSeries {
  const rawBase = Number(input.baseSecPerKm)
  const base = Number.isFinite(rawBase) && rawBase > 0 ? rawBase : PACE_CHART_FALLBACK_SEC_PER_KM
  const curve = input.curve ?? DEFAULT_PACE_CURVE
  const depth = Number.isFinite(Number(input.depth)) ? Math.min(0.25, Math.max(0, Number(input.depth))) : 0
  const sigma = Number.isFinite(Number(input.jitter)) ? Math.min(0.3, Math.max(0, Number(input.jitter))) : 0
  const rhoRaw = Number(input.rho)
  const rho = Number.isFinite(rhoRaw) ? Math.min(0.98, Math.max(0.5, rhoRaw)) : 0.88
  const secondsPerPointRaw = Number(input.secondsPerPoint)
  const secondsPerPoint = Number.isFinite(secondsPerPointRaw) ? Math.min(120, Math.max(1, secondsPerPointRaw)) : 10
  /** 换算到"每个图上采样点"的自相关（见 `secondsPerPoint` 的说明） */
  const rhoEff = Math.pow(rho, secondsPerPoint)
  const seed = Number.isFinite(Number(input.seed)) ? Math.round(Number(input.seed)) : 20261130
  const n = Math.max(9, Math.min(401, Math.round(Number(input.samples) || 81)))
  const smooth = Math.max(0, Math.min(31, Math.round(Number(input.smooth) || 0)))
  const mean = envelopeMean(curve, depth)

  const points: PaceCurvePoint[] = []
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1)
    const speed = Math.max(0.5, normalizedSpeedEnvelope(t, curve, depth, mean))
    // 速度 × (1 ± σ) ⇒ 配速的 快 / 慢 边界（σ=0 时与中位线重合）
    const speedFast = Math.max(0.5, speed * (1 + sigma))
    const speedSlow = Math.max(0.5, speed * (1 - sigma))
    points.push({
      t,
      paceSecPerKm: base / speed,
      fastSecPerKm: base / speedFast,
      slowSecPerKm: base / speedSlow,
    })
  }

  /**
   * 抽样痕迹：与生成器**同一套 OU**（AR(1)，步间自相关 ρ）。
   * 口径：`factor = 计划形状 × (1 + dev)`，再夹到生成器的 `[0.72, 1.32]`；
   * 配速取倒数 ⇒ 图上会自然地"上下毛刺"，且始终围绕计划线。
   */
  const trace: PaceTracePoint[] = []
  {
    const rng = createSeededRng(seed)
    let dev = 0
    const innov = sigma * Math.sqrt(Math.max(0, 1 - rhoEff * rhoEff))
    const rawPaces: number[] = []
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1)
      const speed = Math.max(0.5, normalizedSpeedEnvelope(t, curve, depth, mean))
      dev = rhoEff * dev + innov * gaussian(rng)
      const factor = Math.max(0.72, Math.min(1.32, speed * (1 + dev)))
      rawPaces.push(base / factor)
    }
    /** 居中滑动平均（边缘按可用点数取），窗口 = `smooth`；0 ⇒ 原样 */
    const smoothed = rawPaces.map((_, i) => {
      if (!(smooth > 1)) return rawPaces[i]!
      const half = Math.floor(smooth / 2)
      let sum = 0
      let count = 0
      for (let k = -half; k <= half; k++) {
        const j = i + k
        if (j < 0 || j >= n) continue
        sum += rawPaces[j]!
        count++
      }
      return sum / Math.max(1, count)
    })
    for (let i = 0; i < n; i++) trace.push({ t: i / (n - 1), paceSecPerKm: smoothed[i]! })
  }

  const paces = points.map((p) => p.paceSecPerKm)
  const fastest = Math.min(...paces)
  const slowest = Math.max(...paces)
  const at = (t: number) => points[Math.round(t * (n - 1))]!.paceSecPerKm
  return {
    points,
    trace,
    baseSecPerKm: base,
    fastestSecPerKm: fastest,
    slowestSecPerKm: slowest,
    startSecPerKm: at(0),
    midSecPerKm: at(0.5),
    endSecPerKm: at(1),
    spreadPct: base > 0 ? ((slowest - fastest) / base) * 100 : 0,
  }
}

/**
 * 把配速序列折成 SVG 折线/多边形用的坐标（纯数学，组件不自己算缩放）。
 *
 * 判据：`pace` 越大（越慢）⇒ y 越小（越靠上）；`t=0` 在左、`t=1` 在右；全部落在绘图区内。
 */
/** 一个可复现的线性同余随机源（只用于画图；生成器的随机源在 `generateRoute.ts`，两者不需要一致） */
function createSeededRng(seed: number): () => number {
  let state = (seed >>> 0) || 1
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 0x100000000
  }
}

/** 标准正态（Box–Muller） */
function gaussian(rand: () => number): number {
  const u1 = Math.max(1e-12, rand())
  const u2 = rand()
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
}

export function projectPaceSeries(
  series: PaceCurveSeries,
  box: { width: number; height: number; padding?: { left?: number; right?: number; top?: number; bottom?: number } },
): {
  line: { x: number; y: number }[]
  trace: { x: number; y: number }[]
  band: { x: number; y: number }[]
  yTicks: { y: number; paceSecPerKm: number }[]
  yMin: number
  yMax: number
} {
  const pad = { left: 46, right: 10, top: 10, bottom: 20, ...(box.padding ?? {}) }
  const innerW = Math.max(1, box.width - pad.left - pad.right)
  const innerH = Math.max(1, box.height - pad.top - pad.bottom)
  /**
   * 纵向范围要**把阴影带一起算进来**：`series.fastest/slowest` 只是**中位线**的极值，
   * 用它们定标会让阴影带画到图外（实测 y=-115，2026-11-30 踩到）。
   */
  const allPaces = [
    ...series.points.flatMap((p) => [p.paceSecPerKm, p.fastSecPerKm, p.slowSecPerKm]),
    ...series.trace.map((p) => p.paceSecPerKm),
  ]
  const slowest = Math.max(...allPaces)
  const fastest = Math.min(...allPaces)
  // 上下各留 8% 的余量（曲线贴边会看不出峰值）
  const span = Math.max(4, slowest - fastest)
  const yMax = slowest + span * 0.08
  const yMin = Math.max(1, fastest - span * 0.08)
  const xOf = (t: number) => pad.left + t * innerW
  const yOf = (pace: number) => pad.top + ((yMax - pace) / (yMax - yMin)) * innerH

  const line = series.points.map((p) => ({ x: xOf(p.t), y: yOf(p.paceSecPerKm) }))
  const trace = series.trace.map((p) => ({ x: xOf(p.t), y: yOf(p.paceSecPerKm) }))
  /** 阴影带：上沿正向 + 下沿反向（一条闭合多边形） */
  const band = [
    ...series.points.map((p) => ({ x: xOf(p.t), y: yOf(p.slowSecPerKm) })),
    ...[...series.points].reverse().map((p) => ({ x: xOf(p.t), y: yOf(p.fastSecPerKm) })),
  ]
  const yTicks = [yMin, (yMin + yMax) / 2, yMax].map((pace) => ({ y: yOf(pace), paceSecPerKm: pace }))
  return { line, trace, band, yTicks, yMin, yMax }
}