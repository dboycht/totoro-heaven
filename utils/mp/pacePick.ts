/**
 * **配速选择**（2026-12-06 用户口径）—— 纯函数、零依赖、有单测。
 *
 * ## 口径（用户原话拆成四条）
 *  1. 界面用**一根滑杆**选配速，滑杆范围 = **本次任务的允许区间**（随任务与里程实时重算）；
 *  2. 拖到底就是边界值；**没有可算的区间**时退回固定 `4'00"~10'00"`；
 *  3. **记「几分配」**：拖到 `5'23"` ⇒ 记住这一刻，归到「5 分配」这个**整分钟桶**；
 *     下一次进任务时在桶内（`5'00"~5'59"`）**随机**取一个作为滑杆初始位置；
 *  4. 记忆值**超出**本次区间（或落后于新的区间）⇒ **取区间中点**，不贴边界。
 *
 * ## 两个容易被写错的点
 *  - **桶内随机要裁剪到区间内**：桶是 60 秒，任务区间往往更窄（比如只允许 `5'30"~5'45"`），
 *    直接桶内均匀取会抽到区间外 ⇒ 必须取交集再随机。
 *  - **桶与区间完全不相交**才叫"越界"：`5'59"` 的桶是 `5'00"~5'59"`，若新区间是 `5'30"~6'40"`，
 *    桶与区间有交集（`5'30"~5'59"`）⇒ 这是"部分可用"，**不该**取中点。
 *
 * ⚠️ 这里**只决定滑杆摆在哪、结算用哪个值**：报文口径（成绩 18 字段、明细 3 字段）一个字都不变。
 */

/** 记忆值的 localStorage 键（存**秒**，整数；值本身是用户最后一次亲手拖到的配速） */
export const PACE_MEMORY_KEY = 'mp_pace_memory_sec'

/** 记忆的**整分钟桶**宽度（秒）—— 用户口径「5 分配」即 `[300, 359]` */
export const PACE_MEMORY_BUCKET_SEC = 60

/** 滑杆步长（秒）—— 用户口径「5:XX」⇒ 能拖到任意秒数 */
export const PACE_SLIDER_STEP = 1

/** 算不出任务区间时退回的固定范围（秒/公里）：`4'00"~10'00"`（用户 2026-12-06 选定） */
export const PACE_FALLBACK_LO = 240
export const PACE_FALLBACK_HI = 600

/** 没有记忆值时用的默认配速（秒/公里）= `6'00"`，与 `createRunState()` 的历史默认一致 */
export const PACE_DEFAULT_SEC = 360

/** 配速的绝对合理范围（秒/公里）—— 防任务字段异常把滑杆拉成 0 或 10000 */
const PACE_ABS_MIN = 120
const PACE_ABS_MAX = 1800

/** `300` → `5'00"`（只用于提示文案；界面显示仍走 `formatPace`） */
const fmtPace = (sec: number): string => {
  const v = Math.max(0, Math.round(sec))
  return `${Math.floor(v / 60)}'${String(v % 60).padStart(2, '0')}"`
}

/**
 * 读 localStorage 里的记忆值：**坏数据一律当"没记过"**（不猜、不修）。
 * 判据：必须是有限正数，且落在 `PACE_ABS_MIN~PACE_ABS_MAX` 内。
 */
export function parseStoredPaceMemoryOrNull(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null
  const text = String(raw).trim()
  if (!text) return null
  const n = Number(text)
  if (!Number.isFinite(n) || n < PACE_ABS_MIN || n > PACE_ABS_MAX) return null
  return Math.round(n)
}

/** 记忆值的**整分钟桶起点**（`323` ⇒ `300`，即「5 分配」的桶） */
export function paceMemoryBucketStart(sec: number): number {
  const v = Number(sec)
  if (!Number.isFinite(v) || v <= 0) return 0
  return Math.floor(v / PACE_MEMORY_BUCKET_SEC) * PACE_MEMORY_BUCKET_SEC
}

/** 滑杆范围（秒/公里，整数） */
export interface PaceSliderBounds {
  /** 最快（秒/公里，越小越快） */
  min: number
  /** 最慢 */
  max: number
  /** `true` = 来自任务区间；`false` = 退回固定 `4'00"~10'00"` */
  bounded: boolean
}

/**
 * 把任务配速区间换算成**滑杆的两端**（整数秒）。
 * 区间不可用（非有限 / `hi <= lo`，例如任务两个窗都没下发）⇒ 退回固定范围。
 */
export function paceSliderBounds(window: { lo: number; hi: number }): PaceSliderBounds {
  const lo = Number(window?.lo)
  const hi = Number(window?.hi)
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || !(hi > lo)) {
    return { min: PACE_FALLBACK_LO, max: PACE_FALLBACK_HI, bounded: false }
  }
  /** ⚠️ 用 `ceil/floor` 把两端收进"整数秒"：否则滑杆会允许拖到区间外的零点几秒 */
  const min = Math.max(PACE_ABS_MIN, Math.ceil(lo))
  const max = Math.min(PACE_ABS_MAX, Math.floor(hi))
  /** 区间窄到一个整数点（极端任务）⇒ 两端相同，滑杆退化成一个点（如实，不假装可选） */
  if (max < min) {
    const only = Math.round((min + max) / 2)
    return { min: only, max: only, bounded: true }
  }
  return { min, max, bounded: true }
}

/** 生成初始配速的结果 */
export interface PacePick {
  /** 本次滑杆的初始位置（秒/公里，整数） */
  paceSecPerKm: number
  /** `true` = 记忆值越界、已取区间中点 */
  clampedToMid: boolean
  /** 给人看的一句说明（空串 = 无需提示） */
  note: string
}

/**
 * **生成滑杆初始值**（用户口径 ③④）。
 *
 * 顺序：
 *   ① 没记忆值 ⇒ 默认 `6'00"`；它若不在区间内 ⇒ 取中点（同一条"越界取中点"）；
 *   ② 有记忆值、但它所在的**整分钟桶与本次区间完全不相交** ⇒ 取中点；
 *   ③ 否则 ⇒ 在「桶 ∩ 区间」里**均匀随机**取一个整数秒。
 *
 * ⚠️ 随机只发生在**这一次**（进入任务时）。之后用户拖到哪就是哪，结算照那个值算，
 *   不会在结算时再抽一次 —— 这是 2026-12-06 与前一套「档位段内随机」的关键差别。
 */
export function pickInitialPace(input: {
  rememberedSec: number | null
  window: { lo: number; hi: number }
  /** 没有记忆值时的默认配速（默认 `PACE_DEFAULT_SEC`） */
  defaultSec?: number
  rng: () => number
}): PacePick {
  const bounds = paceSliderBounds(input.window)
  const mid = Math.round((bounds.min + bounds.max) / 2)
  const remembered = parseStoredPaceMemoryOrNull(input.rememberedSec)

  if (remembered === null) {
    const fallback = parseStoredPaceMemoryOrNull(input.defaultSec ?? PACE_DEFAULT_SEC) ?? PACE_DEFAULT_SEC
    const pace = fallback >= bounds.min && fallback <= bounds.max ? fallback : mid
    return {
      paceSecPerKm: pace,
      clampedToMid: pace !== fallback,
      note: pace !== fallback ? `默认配速 ${fmtPace(fallback)} 不在本次允许区间内，已取中点 ${fmtPace(mid)}` : '',
    }
  }

  const bucketStart = paceMemoryBucketStart(remembered)
  const bucketEnd = bucketStart + PACE_MEMORY_BUCKET_SEC - 1
  /** ② 桶与区间完全不相交 ⇒ 越界取中点 */
  if (bucketEnd < bounds.min || bucketStart > bounds.max) {
    return {
      paceSecPerKm: mid,
      clampedToMid: true,
      note: `上次的 ${fmtPace(remembered)} 超出本次允许区间 ${fmtPace(bounds.min)}~${fmtPace(bounds.max)}，已取中点 ${fmtPace(mid)}`,
    }
  }
  /** ③ 桶 ∩ 区间，闭区间内均匀取整数秒 */
  const lo = Math.max(bucketStart, bounds.min)
  const hi = Math.min(bucketEnd, bounds.max)
  const span = hi - lo + 1
  const pace = lo + Math.min(span - 1, Math.floor(Math.max(0, Math.min(1, input.rng())) * span))
  return { paceSecPerKm: pace, clampedToMid: false, note: '' }
}

/**
 * **在"当前值所在的整分钟桶"里再抽一个**（真实路径的「换一个」按钮用）。
 *
 * 与 `pickInitialPace` 的区别：不读记忆、不判越界 —— 它只把滑杆在同一个小桶里挪一下，
 * 所以连点几次都不会跑到另一个「几分配」上去。
 * 桶与区间不相交（正常路径不会发生，因为当前值本来就在区间内）⇒ 退回整个区间随机。
 */
export function rerollPaceInBucket(input: {
  currentSec: number
  window: { lo: number; hi: number }
  rng: () => number
}): number {
  const bounds = paceSliderBounds(input.window)
  const current = Number(input.currentSec)
  const center = Number.isFinite(current) && current > 0 ? current : (bounds.min + bounds.max) / 2
  const bucketStart = paceMemoryBucketStart(center)
  const bucketEnd = bucketStart + PACE_MEMORY_BUCKET_SEC - 1
  let lo = Math.max(bucketStart, bounds.min)
  let hi = Math.min(bucketEnd, bounds.max)
  if (hi < lo) {
    lo = bounds.min
    hi = bounds.max
  }
  const span = hi - lo + 1
  return lo + Math.min(span - 1, Math.floor(Math.max(0, Math.min(1, input.rng())) * span))
}

/**
 * 把"用户拖到的值"夹进滑杆范围并取整（界面的唯一归一化入口）。
 * ⚠️ 与 `setPaceMemory` 共用同一把尺：界面显示的数 = 记下来的数。
 */
export function clampPaceToBounds(sec: unknown, window: { lo: number; hi: number }): number {
  const bounds = paceSliderBounds(window)
  const n = Number(sec)
  if (!Number.isFinite(n) || n <= 0) return Math.round((bounds.min + bounds.max) / 2)
  return Math.min(bounds.max, Math.max(bounds.min, Math.round(n)))
}
