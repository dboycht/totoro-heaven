/**
 * 【真实链路·纯派生】门禁 / 选线 / 本机几何三态 —— **不依赖组件实例**的共享派生值唯一出口。
 *
 * ## 为什么单独一个文件（2026-12-09，ERROR.md E124「正本清源」）
 * 这三样原先定义在 `real/data.ts` 的 `useMpRealData()` 里。而诊断心跳的定时器
 * （`plugins/diag-events.client.ts` 的 `installHeartbeat(liveHeartbeatData)`，每 45 s 一次，
 * 页面一打开就先发一份）也会调 `liveHeartbeatData()` —— 那条路径若走 `useMpReal()`，
 * 就等于**从定时器里 new 一个组件级 composable**：`useMpRealData()` 会注册
 * `onMounted` / `onUnmounted` 并建 `watch(..., { immediate: true })`
 * ⇒ 每 tick 一对 Vue 警告（`no active component instance`）+ watcher 永不回收。
 * 现场与取舍见 `logs/2026-12-08-session-handover-glass-nav.md` §二。
 *
 * 这里的三样只依赖 `useState` 单例（`./state`、`useMpDemo` 的 `mpDemoRun`、`useTrackLibrary`），
 * 所以在**任何上下文**（含无组件实例的定时器）取到的都是与页面**同一个**值：
 *   · 页面路径：`real/data.ts` 调 `useRealDerived()` 后原样对外暴露（`useMpReal` 键集合与语义不变）；
 *   · 定时器路径：`composables/useEventLog.ts` 直接调它，**不再实例化 `useMpReal()`**。
 *
 * ⚠️ 本文件**只读派生**，⛔ 不许在这里注册 `onMounted` / `onUnmounted` / `watch` / 定时器
 *    （那正是本文件要根治的模式）；源码级守卫见 `scripts/check-wiring.mjs` 的 R16。
 * ⚠️ 表达式与 `real/data.ts` 时期**逐字一致**：诊断包复盘"当时的门禁终值"必须与当时判得一样。
 */
import type { MpRunLine } from '~/src/mp/types'
// 🆕 2026-09-23（pre3）：门禁要判"本机有没有可用几何" ⇒ 与跑步页/引擎**同一处判据**
import { freeRouteGeometryChoice } from '~/utils/mp/trackLibrary'
// 🔴 2026-09-23（pre3）：任务号走兜底链（厂商响应可能只有 paperId/id，没有 taskId）
import { routeRequirementOf, taskPaperIdOf } from '~/utils/mp/taskShape'
import { evaluateRunGate } from '~/utils/mp/schoolGate'
import { useMpDemo } from '../useMpDemo'
import { useTrackLibrary } from '../useTrackLibrary'
import { useRealState } from './state'

export function useRealDerived() {
  const { task, profile, switches, cameraFlag, cameraFlagLineId, clockTick } = useRealState()
  /** ⚠️ 只用它的两个单例状态（`run.lineId` / `run.runType`）；`useMpDemo` 本身无生命周期注册 */
  const { run } = useMpDemo()
  /** 🆕 2026-09-23（pre3）：门禁的 `localGeometryReady` 要读本机路线库（与跑步页同一份状态） */
  const lib = useTrackLibrary()

  /** 当前选中线路对象（门禁需要它的 pointId） */
  const selectedLine = computed<MpRunLine | undefined>(() =>
    (task.value?.runPointList ?? []).find((l) => String(l.pointId) === String(run.value.lineId)) ??
    (task.value?.runPointList ?? [])[0],
  )

  /**
   * 🆕 2026-10-08：**"本机几何可用吗"的唯一出口**（三态）。
   *
   * 抽出来是因为它有两个消费方，而它们**必须同源**（否则诊断包里"当时的门禁终值"
   * 会与真实那次判得不一样 —— 那正是"诊断包第 3 个发现"的残余部分）：
   *   ① `evaluateRunGate()` 的入参（真实门禁）；
   *   ② 写进 `localStorage` 的"最近已知状态"（`buildLastKnown`，用于事后复盘）。
   * 🔴 三态口径（2026-09-25 修）：本机库**还没装载**时返回 `undefined`（**未知 ⇒ 不记也不拦**）——
   *    老写法用 `Boolean(...)` 把"没装载"压成 `false` ⇒ 工作台刚读完数据那一刻必然记一条
   *    `no_local_geometry`（而他库里明明有几何）⇒ 严格模式下就是**误拦**（`DEVELOPMENT.md` §39.3 第 2 条）。
   */
  const localGeometryReady = computed<boolean | undefined>(() =>
    lib.loaded.value
      ? Boolean(
          // ⚠️ 任务"身份"走兜底链（有的响应没有 `taskId`，只有 `id`/`paperId`）
          freeRouteGeometryChoice(lib.entries.value, task.value, lib.freeRouteChoiceFor(taskPaperIdOf(task.value))).entry,
        )
      : undefined,
  )

  /**
   * 开跑前门禁的实时状态（**界面用它禁用「真实提交」按钮并说明原因**）。
   * 与 `submitRealRun` 内那道门禁调用同一个纯函数，保证"按钮说能点"与"点了真能提交"一致。
   */
  const gateStatus = computed(() =>
    evaluateRunGate({
      schoolCode: profile.value?.schoolCode,
      switches: switches.value,
      line: selectedLine.value,
      cameraFlag: cameraFlag.value,
      cameraFlagLineId: cameraFlagLineId.value,
      /**
       * 🆕 2026-09-22（issue #12）：**本任务是否要求指定线路** —— 判据收口到纯函数
       * `routeRequirementOf()`（`utils/mp/taskShape.ts`，有单测）。
       *
       * 为什么不传就会误拦：任务本身**服务端未下发线路**（`runPointList` 缺失/为空，如"研途健行"）时，
       * `selectedLine` 必然是空的 ⇒ 门禁判 `camera_unknown`（"尚未选择跑步线路"）⇒ 真实提交永远灰着。
       * ⚠️ 传 `false` 只放宽"线路"这一条：开关/人脸/抽查/夜间一律照旧拦（见 `evaluateRunGate`）。
       */
      lineRequired: routeRequirementOf(task.value).kind === 'line',
      /** 本机几何三态（`undefined` = 库还没装载 ⇒ 未知 ⇒ 不记也不拦） */
      localGeometryReady: localGeometryReady.value,
      /**
       * ⚠️ 必须带上**本次跑步类型**（2026-09-18 自由跑落地）：
       * 自由跑不选线路、也不校验"开场人脸/随机抽查/摄像头杆"（厂商的自由跑**不打卡**）。
       * 不带这个参数时 `line` 恒为空 ⇒ 门禁判 `camera_unknown` ⇒ "真实提交"按钮永远灰着。
       */
      runType: run.value.runType === 0 ? 0 : 1,
      // ⚠️ 依赖 clockTick：门禁里的"夜间停用（22:30~06:00）"要能**随时间自动刷新**（每 30 秒）
      now: new Date(clockTick.value),
    }),
  )

  return { selectedLine, localGeometryReady, gateStatus }
}
