/**
 * 主题切换的整页扫过（2026-12-09 用户要求）—— 直接用 kit 自带的 `sweepPage`，不另写一套动画。
 *
 * 用户口径：**只做冰态玻璃浅色这一档**；波的中心从**右上角那枚主题按钮的中心**开出（环状，
 * `from: 'center'`），波过之处把页面弯曲/模糊一遍，同时把主题换成玻璃浅色。
 *
 * 与"动作按钮"那张 demo 的差别只有三处（其余全是 kit 的默认）：
 *   · `work` 是 `Promise.resolve()`：主题切换没有要等的接口。kit 把"没有等待"的形态称作
 *     `anticipate`（glimm 的 "Toggle the theme" 就是它）——判据是 `hold >= strike`，此时页面一路倾到底、
 *     环随之变软、波随倾角一起到强度，而不是等一次"blow"；
 *   · `tune` 把节奏缩短到"点一下就动"：`gather` 默认 1500 ms 太长，这里 460；
 *   · `colors` 换成玻璃浅色的冷蓝四档（深→亮→浅→白），与 demo 的蓝同一路数。
 *
 * ⚠️ 依赖：WebGL2 + View Transitions API（`document.startViewTransition`）；命中不了时
 * `sweepPage()` 返回 `false` 且**不会**调用 `change` ⇒ 调用方必须自己兜底把主题切过去。
 */
import { sweepFrom, sweepPage } from '~/glass/liquid-glass/glass-sweep'

/** 波带的四档颜色，按"从尾巴到波前"排：深 → 亮 → 浅 → 白 */
const GLASS_LIGHT_COLORS = ['#2f6bff', '#5aa9ff', '#a8d4ff', '#eaf4ff'] as const

/** 这一档自己的节奏（只影响本次调用，不改 kit 的 `SWEEP`） */
const TUNE = {
  /** 页面倾进来的时长；也是"没有 work"时的最短等待 —— 默认 1500 ms 太慢 */
  gather: 460,
  /** 倾到底（gather 的 1 = 一整个倾角） */
  hold: 1,
  /** `hold >= strike` ⇒ 走 anticipate：没有 blow，波与倾角同时到强度 */
  strike: 1,
  /** 倾到底之后收尾的时长 */
  snap: 360,
  /** 页面被放开、环继续跑的时长 */
  letGo: 220,
  /** 环跑完全程的时长 */
  run: 1150,
  /** 不做那一下"停顿"（默认 0 就是没有；写出来是为了让后来人一眼看到这里能调） */
  beat: 0,
  /** 从按钮处再起一道涟漪（kit 里 toast 落地用的是同一套） */
  ripple: 1,
  rippleRun: 700,
} as const

/**
 * 从 `control` 的中心开环、把页面换成新样子。
 * @param control 触发它的元素（这里是顶栏那枚主题按钮）——`sweepFrom` 用它的矩形算中心
 * @param change  真正换页/换主题的回调：**在 view transition 里执行**，返回 Promise 会被最多等 200 ms
 * @returns `true` = 动画已经在放；`false` = 放不了（无 WebGL2 / 无 View Transitions / 减少动效 / 正在放）
 */
export function sweepToGlassLight(control: Element, change: () => unknown): boolean {
  if (typeof document === 'undefined' || !control.isConnected) return false
  const from = sweepFrom(control, 'center')
  try {
    return sweepPage({
      ...from,
      colors: GLASS_LIGHT_COLORS,
      tune: TUNE,
      // 没有要等的请求：倾角由 `gather` 定长，不是由 work 定
      work: Promise.resolve(),
      change,
    })
  } catch {
    /* 任何异常都按"放不了"处理：调用方会用普通切换兜底，绝不把主题卡住 */
    return false
  }
}
