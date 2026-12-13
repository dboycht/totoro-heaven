/**
 * 【演示态 + 跑步机】共享状态的**唯一来源**（`useMpDemo` 结构整理）
 *
 * 为什么拆分**不需要**自己造单例/工厂：本链路的状态**全部**用 Nuxt 的
 * `useState('mpDemoXxx', ...)` 声明 —— 同一个 key 在**任何地方**调用 `useState`
 * 拿到的都是**同一个共享引用**。所以这里把 key（含成绩记录的 `mpDemoRecords`）集中声明，
 * `demo/records.ts` 与 `demo/runner.ts` 各取所需即可。
 *
 * ⚠️ 改 key 名等于改共享契约：`demo/records.ts` 与 `demo/runner.ts` 会立刻读/写不到同一份状态。
 *
 * 依赖方向：`useMpDemo.ts` → {`demo/records`, `demo/runner`} → 本文件（单向）；
 * `runner.ts` 可以依赖 `records.ts`（`finish()` 要写记录），本文件**不**依赖它们 ——
 * `clearLocalData` / `logout` 需要的两个跨文件动作由组装器注入（见 `DemoStateHooks`）。
 *
 * ⚠️ 这个 composable 名字叫 Demo，但**它同时是真实链路的跑步引擎**：
 *    `useMpReal` 通过 `setTask` / `setLines` 把**真实任务与真实线路**注入进来，
 *    计时、轨迹生成（`generateCorridorRoute`）、拟合度、结算自检都由这条链路提供。
 *
 * **1.1.3 起演示改为「按需功能」**：
 *   - 默认 `demoMode=false`、`task=null`、`lines=[]`、`records=[]` —— **默认界面没有任何假数据**；
 *   - 只有显式调用 `enableDemo()` 才载入 `src/mp/demo.ts` 的假任务/假线路/假开关（用于试界面与报文）；
 *   - 真实链路进入时请调用 `disableDemo()`。
 */
import type { MpRunLine, MpScoreDetailRequest, MpScoreRequest, MpSunrunTask } from '~/src/mp/types'
import type { LatLng } from '~/utils/mp/routeSimilarity'
import type { RunPlan } from '~/utils/mp/realism'
// 🆕 2026-11-03（1.3.6 需求②）：换圈图的控制点类型（判据与求值都在纯模块 `utils/mp/laneProfile.ts`）
import type { LanePoint } from '~/utils/mp/laneProfile'
import type { TaskCheckResult } from '~/utils/mp/taskRules'
// 🆕 2026-11-27（用户口径）：真实路径的**首尾修剪计划**（判据/随机都在纯模块里，这里只带类型）
import type { RealPathGeometryPlan } from '~/utils/mp/realPath'
import { FREE_RUN_KM_DEFAULT, FREE_RUN_KM_KEY, clampFreeRunKm, parseStoredFreeRunKm } from '~/utils/mp/freeRun'
// 🆕 2026-12-06（用户口径「配速换成滑杆 + 记住上次几分配」）：记忆值的读写与归一化都在纯模块里
import { PACE_MEMORY_KEY, parseStoredPaceMemoryOrNull } from '~/utils/mp/pacePick'
// 🆕 2026-09-29（issue #13）：研途健行的"目标里程 / 圈数"与本机记忆（纯逻辑层，含唯一归一化入口）
// ⚠️ 这里**故意不导入** `parseStoredYtuTargetKm`：它是"必须给个数"的变体，而 state 初始化要区分
//    "没设过"（`null` ⇒ 用任务里程）⇒ 用下面那个 `parseStoredYtuTargetKmOrNull()`。
import {
  YTU_LAPS_KEY,
  YTU_TARGET_KM_KEY,
  clampYtuTargetKm,
  normalizeYtuLaps,
  parseStoredYtuLaps,
} from '~/utils/mp/ytuRun'
import { DEMO_LINES, DEMO_TASK, DEMO_TASK_YTU } from '~/src/mp/demo'
import {
  DEFAULT_PACE_CURVE,
  PACE_CURVE_DEPTH_DEFAULT,
  SPEED_JITTER_DEFAULT,
  SPEED_RHO_DEFAULT,
  clampPaceCurveDepth,
  clampSpeedJitter,
  clampSpeedRho,
  normalizePaceCurveId,
  type PaceCurveId,
} from '~/utils/mp/paceCurve'

export type RunStatus = 'idle' | 'running' | 'paused' | 'finished'

/**
 * 🆕 2026-12-13（用户口径「演示模式多做一些，让我能够验收」）：
 * **显式载入过演示数据**这件事要能活过刷新 —— 否则验收时随手 ⌘R 一下，所有页面就空了，
 * 还得回工作台重点一次「载入演示数据」。
 *
 * 口径（三条都成立才算数）：
 *   ① 只有用户**主动点**「载入演示数据」才写这个标记（默认状态仍然零假数据，1.1.3 的口径不变）；
 *   ② 顶栏那枚「演示数据（不发请求）」chip 会常驻（`layouts/default.vue`），一眼看得出是假数据；
 *   ③ 读真实数据（`disableDemo()`）或「清空本机数据」时**立即清掉**，下次启动回到干净状态。
 */
export const DEMO_MODE_KEY = 'totoro_demo_mode_v1'

/** 读标记（隐私模式下 localStorage 可能抛错 ⇒ 当作"没开过"） */
export function readDemoModeFlag(): boolean {
  try {
    return localStorage.getItem(DEMO_MODE_KEY) === '1'
  } catch {
    return false
  }
}

function writeDemoModeFlag(on: boolean): void {
  try {
    if (on) localStorage.setItem(DEMO_MODE_KEY, '1')
    else localStorage.removeItem(DEMO_MODE_KEY)
  } catch {
    /* localStorage 被禁用：本会话内演示态照常工作，只是刷新后会丢 —— 不值得打扰用户 */
  }
}

/** 演示用的采样步长（米）：2000 点太多，20m 足够展示算法；真实提交建议 2m */
export const DEMO_STEP_M = 20

/** 真实提交用的采样步长（米）：3m ≈ 1Hz GPS（3 m/s × 1s），与 9-14 实测口径一致 */
export const REAL_STEP_M = 3

/**
 * ⚠️ 2026-09-20（1.1.12 需求①）：原先这里写死了 `FREE_RUN_CAP_KM = 5`（自由跑里程上限）。
 * 现在自由跑距离**由用户设定**，取值范围/归一化/默认值/存储键全部收口到纯模块
 * `utils/mp/freeRun.ts`（`FREE_RUN_KM_*`）—— 本文件只保留"共享状态 + 落盘"这层薄壳，
 * 免得同一个数字在"常量、界面输入框、生成器入参"三处各写一遍（E51 的同类坑）。
 */

/** 真实时间的 tick 间隔（毫秒）与模拟秒换算基数 */
export const TICK_MS = 100

export interface DemoRunState {
  status: RunStatus
  /** 0 阳光跑 / 1 自由跑（即提交口径） */
  runType: 0 | 1
  lineId: string
  targetKm: number
  /** 目标配速（秒/公里）——真实感规划后的本次实际配速（非整分钟） */
  paceSecPerKm: number
  /**
   * 🔄 2026-12-06（用户口径「配速换成滑杆」）：**配速档位已删除**。
   *
   * 旧口径（2026-11-24）：档位 = 区间四等分的三个分界点，结算时在所选档位段内随机抽。
   * 新口径：`paceSecPerKm` **就是**用户在滑杆上拖到的那个值，结算照它算，不再抽签。
   * 记忆（「上次几分配」）独立存放在 `paceMemorySec`，与本字段无关。
   */
  /** 本次真实感规划（超跑里程 / 配速 / 预计时长） */
  plan: RunPlan | null
  /** 模拟倍速：1 / 10 / 60 / 600 */
  speed: number
  elapsedS: number
  distanceM: number
  /** 完整轨迹（开跑时一次性生成） */
  points: { latitude: string; longitude: string }[]
  /** 已推进到的点数（用于「实时」拟合度） */
  visibleCount: number
  officialRoute: LatLng[]
  /**
   * 🆕 **本次轨迹的"一圈多长"（米）**：轨迹预览据此把点按**圈**拆开、**每圈一种颜色**画
   * （否则多圈同色会糊成一条粗带 —— 用户 2026-09-18 反馈"看着就是轨迹粗了一点"）。
   * 0 = 未知（预览退化成"整条一色"）。
   */
  lapLengthM: number
  /** 🆕 逐圈漂移量（米），与 `lapLengthM` 配套，图例里显示"第 N 圈偏了多少" */
  lapDriftM: number[]
  /**
   * 🆕 2026-11-03（用户要求"轨迹第 1 圈必须从起跑点开始"）：
   * **第 1 圈从第几个点开始**（= 进场段的点数）。0 = 没有进场段（旧口径，第 0 点就是第 1 圈开头）。
   *
   * 为什么需要它：设了进场点时，轨迹最前面几个点是"从进场点走到起跑点"的那段直线。
   * 若仍按 `lapLengthM` 从**第 0 点**开始切圈，第 1 圈就把进场段算进去了 ——
   * 于是"第 1 圈"并不是从起跑点开始的（预览里 橙点=轨迹起点 与 红点=起跑点 也对不上）。
   * 有了这个下标，切圈从它开始，起跑点就正好落在第 1 圈的第 0 个点上。
   */
  loopStartIndex: number
  fitDegree: number
  passPoints: { all: number; done: number; notPassed: number }
  /** 结束后的提交报文预览与判定 */
  result: DemoRunResult | null
  error: string
  /**
   * 🆕 2026-09-21：**任务参数自相矛盾**（速度窗与时长窗无交集）时的可读说明。
   * 计划在 `start()` 里算、结果在 `finish()` 里拼 —— 两者不在同一作用域，所以随状态带下去，
   * 由 `finish()` 放进"自洽校验告警"里（用户要求：这种情况只做冗余提示）。
   */
  windowConflictDetail?: string
  /**
   * 🆕 2026-09-21（冗余加固）：**本次结算产生的时刻**（毫秒）。
   * 用途：防止"**上一笔结算被当成当前任务的成绩提交**"—— 换任务（或从演示数据切到真实任务）时
   * `run.value` 会被保留；若结算时刻早于"本次任务读取时刻"，提交按钮就不允许点。
   */
  settledAtMs?: number
  /**
   * 🆕 2026-10-07：**本次结算写进本机记录时用的 `localId`**。
   * 用途：真实提交成功后按 `settledAtMs` 认领那条记录、把**真实场次号**写回去（见 `utils/mp/recordState.ts`）。
   */
  localRecordId?: string
  /**
   * 🆕 2026-11-18：**结算时长覆盖（秒）**。仅「真实路径」会有值 —— 用归档里的真实用时
   * （`resolveRealPathPace`）；其余跑法留空 ⇒ `finish()` 按「里程 × 配速」算，行为与旧版一致。
   */
  durationOverrideSeconds?: number
  /**
   * 🆕 2026-11-18（用户口径"加一个随机按钮，控制相关的随机抖动"）：**真实路径的随机配速**（秒/公里）。
   * 有值 ⇒ 结算用它（时长按 `里程 × 它` 算），**优先于归档用时**；无值 ⇒ 用归档/用户在「配速策略」里选的值。
   * ⚠️ 只存活在内存态：换预设或用户手改下拉时由界面清掉（见 `RunWorkspace.vue`）。
   */
  realPathPaceSeconds?: number
  /**
   * 🆕 2026-11-27（用户口径"起点和终点左右的数据点进行修剪…在计算配速之前发生"）
   * ＋ 🆕 2026-11-28（用户口径"只截断末尾不截断开始"、"加插值算法，让轨迹和原版差不多但数据点变化"）：
   * **本次真实路径的完整几何计划**（尾部修剪 + 弧长重采样，判据/随机都在
   * `utils/mp/realPath.ts` 的 `planRealPathGeometry`）。
   * 有值且 `entryId` 对得上 ⇒ 引擎直接用 `points` 当轨迹、里程按它实测；对不上 ⇒ 引擎自己抽一次。
   * ⚠️ 只存活在内存态：换预设/改要求里程/重置/重新生成都由界面重抽（见 `RunWorkspace.vue`）。
   */
  realPathPlan?: RealPathGeometryPlan | null
}

export interface DemoRunResult {
  km: number
  durationSeconds: number
  fitDegree: number
  /**
   * 🆕 本次**实际跑出来的那一段轨迹**（= 结算时的"已显示点数"切片）。
   *
   * ⚠️ 2026-09-18 加：真实提交此前直接传 `run.value.points`（**开跑时一次性生成的整条**），
   * 而 `km` / 时长 / 拟合度都是按**已跑部分**算的 ⇒ 自由跑提前结束时，提交上去的 `km`
   * 与 `sunrunPathPointList` 的点数会**互相矛盾**（服务端判分正是拿这两者一起算的）。
   * 现在结算时就把这一段固定下来，提交与展示用同一份数据。
   */
  points: { latitude: number; longitude: number }[]
  /**
   * 本次的**提交口径 runType**（`0` 阳光跑 / `1` 自由跑）。
   * ⚠️ 页面里的 `run.runType` 是 `0 | 1`（交互用），厂商契约是 `0 | 2`；
   *    这里存**已经转成提交口径**的那个值，真实提交直接用它，避免两处各转一次（口径漂移风险）。
   */
  submitRunType: 0 | 1
  scoreRequest: MpScoreRequest
  detailRequest: MpScoreDetailRequest
  check: TaskCheckResult
  /** `buildRunStats` 的自洽校验问题（空数组 = 自洽） */
  statsProblems: string[]
  /** 本地估算的步数（实测口径提交 ""，这里只作对照展示） */
  estimatedSteps: number
  stepsSubmitted: string
}

export const createRunState = (): DemoRunState => ({
  status: 'idle',
  runType: 0,
  lineId: '',
  targetKm: 0,
  /** 默认 6'00"；进任务时由 `RunWorkspace` 的 `applyInitialPace()` 按记忆/区间重算 */
  paceSecPerKm: 360,
  plan: null,
  speed: 60,
  elapsedS: 0,
  distanceM: 0,
  points: [],
  visibleCount: 0,
  officialRoute: [],
  lapLengthM: 0,
  lapDriftM: [],
  loopStartIndex: 0,
  fitDegree: 0,
  passPoints: { all: 4, done: 0, notPassed: 4 },
  result: null,
  error: '',
  durationOverrideSeconds: undefined,
  /** 真实路径的几何计划（尾部修剪 + 重采样；换预设/每次载入由界面重抽） */
  realPathPlan: null,
})

/**
 * 🆕 2026-11-03（1.3.6 需求②）：**GPS 抖动度**的取值范围、默认值与唯一归一化出口。
 *
 * 用户口径："增加新的操作变量，用户当然可以设置相关**GPS 抖动度**"（滑杆 0~2 m，步长 0.1）。
 * 默认 **0.2 m**（🆕 2026-11-04 用户口径"默认 σ=0.2"；旧版默认 0.6 仍可手动调回）——
 * 与 `generateCorridorRoute` 的 `jitterSigmaM` 默认值**同一个数**（单一来源 `DEFAULT_JITTER_SIGMA_M`）。
 */
export const JITTER_SIGMA_MIN_M = 0
export const JITTER_SIGMA_MAX_M = 2
export const JITTER_SIGMA_STEP_M = 0.1
export const DEFAULT_JITTER_SIGMA_M = 0.2

/**
 * 抖动度的**唯一归一化出口**（界面/引擎都走它）：非数/越界一律夹回区间，保留一位小数。
 * 判据：`clampJitterSigmaM('0.66') === 0.7`、`clampJitterSigmaM(-5) === 0`、`clampJitterSigmaM(NaN) === 0.2`。
 */
export function clampJitterSigmaM(raw: unknown): number {
  const v = Number(raw)
  if (!Number.isFinite(v)) return DEFAULT_JITTER_SIGMA_M
  const clamped = Math.min(JITTER_SIGMA_MAX_M, Math.max(JITTER_SIGMA_MIN_M, v))
  return Math.round(clamped / JITTER_SIGMA_STEP_M) * JITTER_SIGMA_STEP_M
}

/** 演示模式的成绩记录（localStorage 持久化，便于刷新后仍在） */
export const RECORDS_KEY = 'mp_demo_records'

/**
 * `clearLocalData` / `logout` 要用的两个**跨文件**动作：它们分别住在 `demo/records.ts`
 * （清记录）与 `demo/runner.ts`（停计时器），而那两个文件反过来要读本文件的 ref
 * （`records` 要 `demoMode`、`runner` 要 `task`/`lines`/`run`）——
 * 本文件若直接 import 它们就会形成循环依赖，所以由组装器（`useMpDemo.ts`）注入。
 * 传进来的闭包**只在用户真正触发 clearLocalData / logout 时求值**，
 * 那时 records / runner 早已构造完毕（不会踩到"暂时性死区"）。
 */
export interface DemoStateHooks {
  /** 清空成绩记录并落盘（= `demo/records.ts` 的 `resetRecords`） */
  resetRecords: () => void
  /** 停止跑步计时器（= `demo/runner.ts` 的 `stopTimer`） */
  stopRunTimer: () => void
  /**
   * 🆕 2026-11-24（演示模式补齐）：**装载演示预设与本机记录**，以及退出时摘掉演示预设。
   *
   * 为什么也走注入：它们分别住在 `useTrackLibrary()`（内存预设）与 `demo/records.ts`（本机记录），
   * 由组装器 `useMpDemo.ts` 注入，避免 `demo/state.ts` 反向依赖装配层（会成环）。
   * 语义：`seed()` 只进内存/演示键；`clearPresets()` 只摘演示预设，真实条目一条不动。
   */
  seedDemoData: () => void
  /** 摘掉演示预设（退出演示 / 清空本机数据时调用） */
  clearDemoPresets: () => void
  /**
   * 🆕 2026-12-13：摘掉**演示记录**（`submitState === 'demo'` 的那些），真实记录一条不动。
   * 退出演示时用；和 `resetRecords`（一键清空）不是一回事。
   */
  dropDemoRecords: () => void
}

/**
 * 🆕 2026-09-29：读"研途健行目标里程"的落盘值 —— **空 = 没设过（`null`）**。
 *
 * ⚠️ 与 `parseStoredYtuTargetKm()` 的区别必须说清（用错会把"没设过"变成"设成了 3.00"）：
 *   · `parseStoredYtuTargetKm()` 用于"**必须给个数**"的场合（兜底成任务里程 / 3.00）；
 *   · 本函数用于"**要区分有没有设过**"的场合（state 初始化）—— 没设过返回 `null`，
 *     跑步页据此改用**任务下发的 `mileage`**（那才是正常路径）。
 */
function parseStoredYtuTargetKmOrNull(raw: string | null | undefined): number | null {
  if (raw === null || raw === undefined || String(raw).trim() === '') return null
  return clampYtuTargetKm(String(raw).trim())
}

export function useDemoState(hooks: DemoStateHooks) {
  const { session, clearSession, isLoggedIn } = useMpSession()

  /**
   * 演示模式开关：**默认关**（1.1.3+）。
   * 演示不再是页面的顶层模式，而是"试界面/试报文"的**按需功能**：只有显式调用 `enableDemo()` 才载入假数据。
   */
  const demoMode = useState('mpDemoMode', () => false)
  /** 当前任务（**默认为空**：真实任务由 useMpReal 注入；演示任务由 enableDemo 注入） */
  const task = useState<MpSunrunTask | null>('mpDemoTask', () => null)
  /** 当前线路集（同上，默认为空数组） */
  const lines = useState<MpRunLine[]>('mpDemoLines', () => [])
  /**
   * ⚠️ 2026-09-19 审计 R11：这里原先还有一份 demo 的 `switches`（`mpDemoSwitches`），
   * 连同 `DEMO_SWITCHES` 一起**只写不读** —— 门禁读的是**真实链路**的 `mpRealSwitches`
   * （`useMpReal().switches` → `HomeProfileCard` / `evaluateRunGate`），demo 那份没有任何消费者。
   * 已删除：假开关留着会让人误以为"演示数据参与门禁判定"。
   */
  const run = useState<DemoRunState>('mpDemoRun', createRunState)

  /**
   * 🆕 **自由跑目标距离（公里）**（2026-09-20，1.1.12 需求①）：
   * 用户在前端「开跑设置」里设定，跑步引擎拿它当 `targetKm`（自由跑没有任务里程，只有它）。
   *
   * 三条设计口径：
   *   ① 初始值**从 localStorage 读**（"记住上次选的值"，刷新/重启都还在）；读不到或坏数据 →
   *      `FREE_RUN_KM_DEFAULT`（= 旧版写死的 5 km，老用户升级后行为不变）；
   *   ② 写入一律过 `clampFreeRunKm`（区间 0.5~42.2、一位小数）—— 界面**不再自己判合法性**；
   *   ③ 落盘失败（配额满/隐私模式）只影响"下次开程序记不记得"，本次运行照旧 ⇒ 允许静默，
   *      但按 R8 纪律在 `catch` 里写明原因。
   */
  const freeRunKm = useState<number>('mpFreeRunKm', () => {
    if (!import.meta.client) return FREE_RUN_KM_DEFAULT
    try {
      return parseStoredFreeRunKm(localStorage.getItem(FREE_RUN_KM_KEY))
    } catch {
      /* localStorage 被禁用（隐私模式）：回落默认值即可，不必打扰用户 */
      return FREE_RUN_KM_DEFAULT
    }
  })

  /** 设定自由跑距离（归一化 → 写内存 → 尽力落盘）；返回归一化后的值，供提示文案使用 */
  const setFreeRunKm = (raw: unknown): number => {
    const km = clampFreeRunKm(raw)
    freeRunKm.value = km
    if (!import.meta.client) return km
    try {
      localStorage.setItem(FREE_RUN_KM_KEY, String(km))
    } catch {
      /* 配额满/隐私模式：内存里已生效，只是"下次开程序"记不住 —— 尽力而为，可静默 */
    }
    return km
  }

  /**
   * **载入演示数据**（唯一的演示入口）：填假任务 / 假线路 / 假开关并打开演示开关。
   * 只用于"不接触真实账号也能看界面与报文"；**不发任何网络请求**。
   */
  const enableDemo = (mode: 'sunrun' | 'ytu' = 'sunrun') => {
    demoMode.value = true
    /** 记住"用户主动开过演示"这件事：刷新后还能回来（见 `DEMO_MODE_KEY` 的三条口径） */
    writeDemoModeFlag(true)
    /**
     * 🆕 2026-11-24（演示模式补齐）：演示任务分两种形态 ——
     *   · `sunrun`（默认）：下发两条线路，走阳光跑/自由跑那套界面；
     *   · `ytu`：**不下发线路**（`runPointList: []`），才看得到「研途健行」专有的
     *     目标里程 / 圈数 / 配速块（判据是 `routeRequirementOf(task).kind === 'free'`，不是白名单）。
     */
    const ytu = mode === 'ytu'
    setTask(ytu ? DEMO_TASK_YTU : DEMO_TASK)
    setLines(ytu ? [] : DEMO_LINES)
    run.value = createRunState()
    /** 演示预设（只进内存）+ 预置本机记录：否则跑步页「开始跑步」是灰的、记录页首屏全 0 */
    hooks.seedDemoData()
  }

  /** 退出演示（例如开始读真实数据时调用）：演示预设一并摘掉（只进内存，摘掉即消失） */
  const disableDemo = () => {
    demoMode.value = false
    writeDemoModeFlag(false)
    hooks.clearDemoPresets()
  }

  /**
   * **退出演示（用户主动）**：比 `disableDemo()` 多清三样 —— 演示任务 / 线路 / 演示记录。
   *
   * 为什么需要它（2026-12-13 用户踩到）：演示态此前**没有干净的退出方式**，
   * 只能靠"读取真实数据"（要网络）或「清空本机数据」（会把真实数据也清掉）。
   * 判据：调用后 `demoMode=false`、`task=null`、`lines=[]`、`records` 里无 `submitState==='demo'`，
   * 且真实预设 / 真实记录 / token 一个不动。
   */
  const exitDemo = () => {
    disableDemo()
    hooks.stopRunTimer()
    task.value = null
    lines.value = []
    run.value = createRunState()
    hooks.dropDemoRecords()
  }

  /**
   * **清空本机数据**：任务 / 线路 / 跑步机状态 / 本机记录 全部归零，并退出演示。
   * （会话 token 由调用方决定是否清 —— `useMpReal.clearAllLocalData()` 会一并清掉。）
   * 目的：让"刷新/重置后是干净状态"，不再把上次读到的任务一直摊在界面上。
   */
  const clearLocalData = () => {
    demoMode.value = false
    writeDemoModeFlag(false)
    hooks.clearDemoPresets()
    // ⚠️ 先停计时器再重置 run：否则计时器会继续对着**新的** idle run 状态推进（旧实现漏了这一步）
    hooks.stopRunTimer()
    task.value = null
    lines.value = []
    run.value = createRunState()
    ytuTargetKm.value = null
    ytuLaps.value = null
    // 🆕 2026-11-03：跑步页那两个"只放本页"的设置也一并归零（它们不落盘，归零只是回到默认口径）
    lanePlan.value = null
    jitterSigmaM.value = DEFAULT_JITTER_SIGMA_M
    paceCurve.value = DEFAULT_PACE_CURVE
    paceCurveDepth.value = PACE_CURVE_DEPTH_DEFAULT
    speedJitter.value = SPEED_JITTER_DEFAULT
    speedRho.value = SPEED_RHO_DEFAULT
    // 🆕 2026-12-06：配速记忆也一并清空（"把本机设置归零"就该连它一起归零）
    setPaceMemory(null)
    hooks.resetRecords()
  }

  /** 注入真实任务（1.1.2 真实模式）：替换演示约束，跑步自检/轨迹生成都按真实值走 */
  const setTask = (next: MpSunrunTask) => {
    task.value = next
  }

  /**
   * 注入真实线路（1.1.2 真实模式）：替换演示假环线。
   * ⚠️ 1.1.3 起**不再在这里盲选第一条** —— 选线交给调用方（`useMpReal.applyToRunner` 的
   *     "缓存 → 校区名 → 坐标分组默认" 三级优先级）与跑步页的校正 watch，避免此处覆盖面更优的选择。
   */
  const setLines = (next: MpRunLine[]) => {
    lines.value = next
  }

  /**
   * 🆕 2026-09-29（issue #13 + 用户口径"相关的路径设置放在奔跑界面进行设置以及规定"）：
   * **研途健行（服务端未下发线路的任务）的目标里程覆盖值**。
   *
   * 三条口径（与 `freeRunKm` 同一套做法，但**是另一个数**，别合并）：
   *   ① 默认 `null` = **没有覆盖** ⇒ 用**任务自己下发的 `mileage`**（这才是"与任务一致"的正常路径）；
   *      用户一旦在跑步页改过，就记成具体公里数（键 `mp_ytu_target_km`，刷新/重启都在）；
   *   ② 写入一律过 `clampYtuTargetKm`（区间 0.1~42.2、两位小数）—— 界面不自己判合法性；
   *   ③ ⚠️ **换任务不会自动清掉覆盖值**（本机设置按人记，不按任务记）；跑步页会把
   *      "任务里程 vs 本次目标" **并排显示**出来，用户一眼能看出差别、也能一键改回来。
   *      （「一键清空本机数据」会把它一起清掉 —— 那才是"把本机设置归零"的地方。）
   */
  const ytuTargetKm = useState<number | null>('mpYtuTargetKm', () => {
    if (!import.meta.client) return null
    try {
      return parseStoredYtuTargetKmOrNull(localStorage.getItem(YTU_TARGET_KM_KEY))
    } catch {
      /* localStorage 被禁用（隐私模式）：视为"没设过" ⇒ 用任务里程，不必打扰用户 */
      return null
    }
  })
  /** 设定/清除研途健行目标里程（`null` = 恢复"用任务下发的里程"）；返回归一化后的值 */
  const setYtuTargetKm = (raw: unknown): number | null => {
    const km = raw === null || raw === undefined || String(raw).trim() === '' ? null : clampYtuTargetKm(raw)
    ytuTargetKm.value = km
    if (!import.meta.client) return km
    try {
      if (km === null) localStorage.removeItem(YTU_TARGET_KM_KEY)
      else localStorage.setItem(YTU_TARGET_KM_KEY, String(km))
    } catch {
      /* 配额满/隐私模式：内存里已生效，只是"下次开程序"记不住 —— 尽力而为，可静默 */
    }
    return km
  }

  /**
   * 🆕 2026-09-29：**研途健行的圈数/趟数覆盖值**（`null` = 没填 ⇒ 由"目标里程 ÷ 一圈"自动算）。
   *
   * ⚠️ 圈数**只决定目标里程**（`里程 = 圈数 × 一圈`），不是另开一条口径：
   *    跑步引擎认的永远是 `targetKm`（生成器按它绕几何），这样"圈数"与"里程"不会各说各话。
   */
  const ytuLaps = useState<number | null>('mpYtuLaps', () => {
    if (!import.meta.client) return null
    try {
      return parseStoredYtuLaps(localStorage.getItem(YTU_LAPS_KEY))
    } catch {
      /* 同上：读不到就当作没填，界面按自动值显示 */
      return null
    }
  })

  /** 设定/清除研途健行圈数（`null` = 恢复自动）；返回归一化后的值 */
  const setYtuLaps = (raw: unknown): number | null => {
    const laps = normalizeYtuLaps(raw)
    ytuLaps.value = laps
    if (!import.meta.client) return laps
    try {
      if (laps === null) localStorage.removeItem(YTU_LAPS_KEY)
      else localStorage.setItem(YTU_LAPS_KEY, String(laps))
    } catch {
      /* 尽力而为：记不住不影响本次运行 */
    }
    return laps
  }

  /**
   * 🆕 2026-11-03（1.3.6 需求②「每轮换圈」）：**跑步页的换圈图**（用户拖出来的"时间 × 道次"剖面）。
   *
   * 三条口径（用户明确："只放跑步页，每次开跑前设"）：
   *   ① **不落盘、不进预设** —— 它是"这一次想怎么跑"的临时设置，`useState` 内存态，
   *      刷新即回到"没有换圈图"（那时跑图行为 = 旧口径，逐字不变）；
   *   ② 只存 `{ laps, points }`：`laneCount` / `baseLane` 在开跑时从**当前预设**读
   *      （换预设就自动按新预设的道次与道数归一化，见 `runLaneProfile()`）；
   *   ③ 判据全在纯模块 `utils/mp/laneProfile.ts`（圈数/用时/斜率/初始图），这里只存状态。
   */
  const lanePlan = useState<{ laps: number; points: LanePoint[] } | null>('mpLanePlan', () => null)

  /** 设定/清除换圈图（`null` = 关掉换圈、回到旧口径） */
  const setLanePlan = (next: { laps: number; points: LanePoint[] } | null): void => {
    lanePlan.value = next
  }

  /**
   * 🆕 2026-11-03（需求②）**GPS 抖动度**（米，σ）：用户在跑步页用滑杆调（0~2，步长 0.1）。
   * ⚠️ 同样**不落盘**（与换圈图同一条口径）；默认 0.2（用户 2026-11-04 口径，单一来源 DEFAULT_JITTER_SIGMA_M，与生成器默认同一个数）。
   */
  const jitterSigmaM = useState<number>('mpJitterSigmaM', () => DEFAULT_JITTER_SIGMA_M)

  /** 设定 GPS 抖动度（夹到 0~2，保留一位小数 —— 滑杆步长就是 0.1） */
  const setJitterSigmaM = (raw: unknown): number => {
    const v = clampJitterSigmaM(raw)
    jitterSigmaM.value = v
    return v
  }

  /**
   * 🆕 2026-12-06（用户口径「配速换成滑杆」）：**上一次用户亲手拖到的配速**（秒/公里）。
   *
   * 与上面几个"只放跑步页、不落盘"的设置不同，这一条**必须跨会话记住** ——
   * 用户口径就是"记 5 分配，下次进任务自动摆到 5'XX"。
   *
   * 三条口径：
   *   ① 只在**用户拖动滑杆**时写（`setPaceMemory`）；用初始值跑完不写，
   *      否则记忆会被每轮的随机初始值带着走（用户 2026-12-06 选定）；
   *   ② 写的是**精确秒数**，"几分配"这个桶由 `pacePick.ts` 用 `floor(sec / 60)` 现算
   *      —— 记忆里不存桶，避免两份数据各说各话；
   *   ③ 落盘失败（配额满/隐私模式）只影响"下次开程序记不记得"，本次运行照旧 ⇒ 允许静默。
   */
  const paceMemorySec = useState<number | null>('mpPaceMemorySec', () => {
    if (!import.meta.client) return null
    try {
      return parseStoredPaceMemoryOrNull(localStorage.getItem(PACE_MEMORY_KEY))
    } catch {
      /* localStorage 被禁用（隐私模式）：当作"没记过"，不必打扰用户 */
      return null
    }
  })

  /** 记下用户这次拖到的配速（`null` = 清空记忆）；返回归一化后的值 */
  const setPaceMemory = (raw: unknown): number | null => {
    const sec = parseStoredPaceMemoryOrNull(raw)
    paceMemorySec.value = sec
    if (!import.meta.client) return sec
    try {
      if (sec === null) localStorage.removeItem(PACE_MEMORY_KEY)
      else localStorage.setItem(PACE_MEMORY_KEY, String(sec))
    } catch {
      /* 配额满/隐私模式：内存里已生效，只是"下次开程序"记不住 —— 尽力而为，可静默 */
    }
    return sec
  }

  /**
   * 🆕 2026-11-30（用户口径「配速曲线 + 两个滑杆」）：跑步页的**配速曲线形状与随机抖动参数**。
   *
   * 四个状态（与 GPS 抖动度同一套"只放跑步页、不落盘"的做法）：
   *   · `paceCurve`      —— 曲线预设（`flat` = 关掉形状，旧行为）；
   *   · `paceCurveDepth` —— 形状幅度（0~0.15）；
   *   · `speedJitter`    —— 随机抖动幅度（0~0.2，相对标准差）；
   *   · `speedRho`       —— 抖动自相关（0.5~0.98，越大越"慢漂"）。
   * ⚠️ 这些**只影响本地生成轨迹/跑表**：报文口径（成绩 18 字段、明细 3 字段）一个字都不变。
   */
  const paceCurve = useState<PaceCurveId>('mpPaceCurve', () => DEFAULT_PACE_CURVE)
  const paceCurveDepth = useState<number>('mpPaceCurveDepth', () => PACE_CURVE_DEPTH_DEFAULT)
  const speedJitter = useState<number>('mpSpeedJitter', () => SPEED_JITTER_DEFAULT)
  const speedRho = useState<number>('mpSpeedRho', () => SPEED_RHO_DEFAULT)

  const setPaceCurve = (raw: unknown): PaceCurveId => {
    const v = normalizePaceCurveId(raw)
    paceCurve.value = v
    return v
  }
  const setPaceCurveDepth = (raw: unknown): number => {
    const v = clampPaceCurveDepth(raw)
    paceCurveDepth.value = v
    return v
  }
  const setSpeedJitter = (raw: unknown): number => {
    const v = clampSpeedJitter(raw)
    speedJitter.value = v
    return v
  }
  const setSpeedRho = (raw: unknown): number => {
    const v = clampSpeedRho(raw)
    speedRho.value = v
    return v
  }

  const logout = () => {
    hooks.stopRunTimer()
    clearSession()
    run.value = createRunState()
  }

  return {
    session,
    isLoggedIn,
    demoMode,
    task,
    lines,
    run,
    freeRunKm,
    setFreeRunKm,
    ytuTargetKm,
    setYtuTargetKm,
    ytuLaps,
    setYtuLaps,
    // 🆕 2026-11-03（1.3.6 需求②）：换圈图 + GPS 抖动度（只放跑步页、不落盘）
    lanePlan,
    setLanePlan,
    jitterSigmaM,
    setJitterSigmaM,
    // 🆕 2026-11-30：配速曲线与随机抖动（只放跑步页、不落盘）
    paceCurve,
    setPaceCurve,
    paceCurveDepth,
    setPaceCurveDepth,
    speedJitter,
    setSpeedJitter,
    speedRho,
    setSpeedRho,
    // 🆕 2026-12-06：配速记忆（跨会话；只有用户拖动滑杆时才写）
    paceMemorySec,
    setPaceMemory,
    enableDemo,
    disableDemo,
    exitDemo,
    clearLocalData,
    setTask,
    setLines,
    logout,
  }
}

/** `useDemoState()` 的返回类型（供 `demo/runner.ts` 声明形参，避免把整个 state 再摊一遍） */
export type DemoStateApi = ReturnType<typeof useDemoState>
