/**
 * 【跑步机 + 演示数据注入】小程序线三页流程的共享状态与跑步模拟
 *
 * ⚠️ 这个 composable 名字叫 Demo，但**它同时是真实链路的跑步引擎**：
 *    `useMpReal` 通过 `setTask` / `setLines` 把**真实任务与真实线路**注入进来，
 *    计时、轨迹生成（`generateCorridorRoute`）、拟合度、结算自检都由本文件提供。
 *
 * **1.1.3 起演示改为「按需功能」**：
 *   - 默认 `demoMode=false`、`task=null`、`lines=[]`、`records=[]` —— **默认界面没有任何假数据**；
 *   - 只有显式调用 `enableDemo()` 才载入 `src/mp/demo.ts` 的假任务/假线路/假开关（用于试界面与报文）；
 *   - 真实链路进入时请调用 `disableDemo()`。
 *
 * 跑步过程是**真实计算**的：轨迹由 `generateCorridorRoute` 生成、拟合度由
 * `calculateRouteSimilarity` 计算、里程/配速/自洽校验由 `buildRunStats` 产出 —— 只是
 * 位置推进用「模拟倍速」代替真实 GPS，因此可以在几十秒内跑完 3km。
 * 真实提交（`sunRunExercises` 等）在 `composables/useMpReal.ts`，本文件的 `finish()` 只生成本地报文预览。
 * （本次结构整理后 `finish()` 已搬到 `demo/runner.ts`，语义不变。）
 */
import { DEMO_RECORDS_SEED } from '~/src/mp/demo'
import { useTrackLibrary } from './useTrackLibrary'
import { demoPresetDrafts } from './demo/presets'
import { useDemoRecords } from './demo/records'
import { useDemoRunner } from './demo/runner'
import { readDemoModeFlag, useDemoState } from './demo/state'

/**
 * 🆕 2026-12-13：**每次页面加载只恢复一次**演示态（用户口径"演示模式多做一些，让我能够验收"）。
 * 为什么放在组装器而不是 `demo/state.ts`：恢复要调 `enableDemo()`，而它要 `hooks.seedDemoData()`
 * （预置本机记录/路线库）—— 那些动作只有装配层拿得到。模块级布尔量保证多组件各调一次 `useMpDemo()`
 * 也只恢复一次。
 */
let demoRestored = false

// 文件级导出保持不变：原先直接在本文件声明的常量/类型现在住在 `demo/state.ts`，这里再导出 ——
// 调用方（含 `pages/run.vue` 的显式 import）继续能 `from '~/composables/useMpDemo'` 取到它们。
export { DEMO_STEP_M, REAL_STEP_M } from './demo/state'
export type { DemoRunResult, DemoRunState, RunStatus } from './demo/state'

/**
 * ⚠️ 本次结构整理：本文件是**组装器**，只做两件事：
 *   ① 调用 `demo/state.ts`（共享状态 + 演示模式装配）、`demo/records.ts`（成绩记录）、
 *      `demo/runner.ts`（跑步机：计时/轨迹/拟合度/结算）；
 *   ② 把三者的返回值**逐字段合并**后返回 —— **对外键集合、顺序与语义逐字不变**，页面无需改动。
 * 共享状态由 `demo/state.ts` 统一声明（Nuxt 的 `useState('mpDemoXxx')` 是**跨文件同一个引用**，
 * 所以拆分不需要单例/工厂）。依赖方向：本文件 → {`demo/state`, `demo/records`, `demo/runner`}
 * → `demo/state.ts`（单向）；`demo/runner.ts` 可依赖 `demo/records.ts`（`finish()` 要写记录），反之不行。
 */
export function useMpDemo() {
  /**
   * ⚠️ 这两个动作是注入给 `demo/state.ts` 的 `clearLocalData`（清记录）与 `logout`（停计时器）用的：
   *    它们分别属于下面两行构造出来的 records / runner，而那两个 composable 反过来要读 state 的 ref
   *    （`records` 要 `demoMode`、`runner` 要 `task`/`lines`/`run`）—— 若由 state 直接 import 就会成环。
   *    这里传的是**闭包**：只在用户真正点「清空本机数据 / 退出登录」时才求值，
   *    那时 `records` / `runner` 早已构造完毕（不会踩到"暂时性死区"）。
   */
  /**
   * 🆕 2026-11-24（演示模式补齐）：演示预设走本机路线库（只进内存），预置记录走本机记录。
   * 两者都由本组装器注入给 `demo/state.ts`（那一层不许反向依赖装配层）。
   */
  const lib = useTrackLibrary()
  const state = useDemoState({
    resetRecords: () => records.resetRecords(),
    stopRunTimer: () => runner.stopTimer(),
    seedDemoData: () => {
      lib.seedDemoPresets(demoPresetDrafts())
      /**
       * ⚠️ 2026-12-13（用户踩到"我导入的路径全没了"）：这里**只替换演示记录**，不整锅端。
       *    原来写的是 `mutateRecords(() => DEMO_RECORDS_SEED...)` —— 会把**真实记录一起冲掉**并落盘；
       *    一旦演示态被恢复（刷新/重开），真实记录就没了。判据：载入演示后
       *    `records` 里 `submitState!=='demo'` 的条目一条不少、内容逐字不变。
       */
      records.mutateRecords((list) => [
        ...list.filter((r) => String(r.submitState ?? '') !== 'demo'),
        ...DEMO_RECORDS_SEED.map((r) => ({ ...r })),
      ])
    },
    clearDemoPresets: () => lib.clearDemoPresets(),
    /** 🆕 2026-12-13：退出演示时只摘演示记录（真实记录不动） */
    dropDemoRecords: () => records.removeDemoRecords(),
  })
  const records = useDemoRecords(state.demoMode)
  const runner = useDemoRunner(state, records)

  /**
   * 刷新/重进：把"上次用户主动载入过的演示数据"恢复回来（否则验收时随手 ⌘R 一下页面就空了）。
   * 只在客户端、只读一个标记；读真实数据或「清空本机数据」时那个标记已被清掉，所以不会误开。
   */
  if (import.meta.client && !demoRestored) {
    demoRestored = true
    if (!state.demoMode.value && readDemoModeFlag()) state.enableDemo()
  }

  return {
    // 状态
    session: state.session,
    isLoggedIn: state.isLoggedIn,
    demoMode: state.demoMode,
    task: state.task,
    lines: state.lines,
    // ⚠️ 2026-09-19 审计 R11：不再转发 `switches` —— demo 那份开关**只写不读**（门禁读真实链路的
    //    `useMpReal().switches`），已连同 `DEMO_SWITCHES` 一起删除，见 `demo/state.ts` 的说明。
    run: state.run,
    /**
     * 🆕 自由跑目标距离（1.1.12 需求①）：页面读它显示/改它设定，跑步引擎读它当 `targetKm`。
     * `setFreeRunKm` 负责归一化（0.5~42.2 km、一位小数）并写入 localStorage（记住上次的值）。
     */
    freeRunKm: state.freeRunKm,
    setFreeRunKm: state.setFreeRunKm,
    /**
     * 🆕 2026-09-29（issue #13 + 用户口径"路径设置放在奔跑界面"）：
     * **研途健行（服务端未下发线路的任务）的目标里程与圈数** —— 与 `freeRunKm` 同一套做法
     * （归一化收口在 `utils/mp/ytuRun.ts`，落盘记住上次的值），但**是另一对数**：
     *   · `ytuTargetKm` = `null` 表示"用任务下发的 mileage"（正常路径），非 `null` 才是用户改过的值；
     *   · `ytuLaps` = `null` 表示"没填 ⇒ 由 目标里程 ÷ 一圈 自动算"。
     * ⚠️ 它们只决定**本地生成多长的轨迹**，提交报文口径一个字都不变。
     */
    ytuTargetKm: state.ytuTargetKm,
    setYtuTargetKm: state.setYtuTargetKm,
    ytuLaps: state.ytuLaps,
    setYtuLaps: state.setYtuLaps,
    /**
     * 🆕 2026-11-03（1.3.6 需求②「每轮换圈」）：**跑步页的换圈图**与 **GPS 抖动度**。
     * 两条口径（用户明确"只放跑步页，每次开跑前设"）：
     *   · `lanePlan` = `{laps, points} | null`（`null` = 没有换圈图 ⇒ 跑图走旧口径，逐字不变）；
     *   · `jitterSigmaM` = 0~2 m（默认 0.6 = 生成器原默认值 ⇒ 没动滑杆时轨迹与旧版逐点一致）。
     * ⚠️ 二者**都不落盘、不进预设**；判据与初始图生成都在 `utils/mp/laneProfile.ts`（纯函数、有单测）。
     */
    lanePlan: state.lanePlan,
    setLanePlan: state.setLanePlan,
    jitterSigmaM: state.jitterSigmaM,
    setJitterSigmaM: state.setJitterSigmaM,
    /**
     * 🆕 2026-11-30（用户口径「配速曲线 + 两个滑杆」）：
     *   · `paceCurve` / `paceCurveDepth` —— 全程速度轮廓（慢启动/负分割/正分割/中段加速）；
     *   · `speedJitter` / `speedRho`     —— 高频随机抖动的幅度与自相关。
     * ⚠️ 与 GPS 抖动度同一套"只放跑步页、不落盘"的做法；**报文口径一个字不变**。
     */
    paceCurve: state.paceCurve,
    setPaceCurve: state.setPaceCurve,
    paceCurveDepth: state.paceCurveDepth,
    setPaceCurveDepth: state.setPaceCurveDepth,
    speedJitter: state.speedJitter,
    setSpeedJitter: state.setSpeedJitter,
    speedRho: state.speedRho,
    setSpeedRho: state.setSpeedRho,
    /**
     * 🆕 2026-12-06（用户口径「配速换成滑杆」）：**上一次拖到的配速**（秒/公里，`null` = 没记过）。
     * 与上面几个不同：它**跨会话落盘**（用户就要"记住 5 分配"），只在用户拖动滑杆时写。
     */
    paceMemorySec: state.paceMemorySec,
    setPaceMemory: state.setPaceMemory,
    records: records.records,
    term: records.term,
    stats: records.stats,
    progress: runner.progress,
    paceText: runner.paceText,
    // 动作
    logout: state.logout,
    enableDemo: state.enableDemo,
    disableDemo: state.disableDemo,
    /** 🆕 2026-12-13：用户主动退出演示（清演示任务/线路/记录/预设，真实数据一条不动） */
    exitDemo: state.exitDemo,
    clearLocalData: state.clearLocalData,
    setTask: state.setTask,
    setLines: state.setLines,
    start: runner.start,
    pause: runner.pause,
    resume: runner.resume,
    finish: runner.finish,
    reset: runner.reset,
    resetRecords: records.resetRecords,
    /**
     * 🆕 2026-10-07（用户要求）：按纯函数改写本机记录并落盘。
     * 真实提交成功后由 `composables/real/submit.ts` 借它**认领**那条记录
     * （写回真实场次号 / 轨迹是否交上 / 服务端判定）—— 记录的 owner 仍是 `demo/records.ts`，
     * 这里只是把出口透出去，避免真实践另起一份 state。
     */
    mutateRecords: records.mutateRecords,
    stopTimer: runner.stopTimer,
    refreshFitDegree: runner.refreshFitDegree,
  }
}
