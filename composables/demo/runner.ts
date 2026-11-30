/**
 * 【演示态 + 跑步机】跑步引擎：`useDemoRunner()`（计时 / 轨迹 / 拟合度 / 结算）
 *
 * 跑步过程是**真实计算**的：轨迹由 `generateCorridorRoute` 生成、拟合度由
 * `calculateRouteSimilarity` 计算、里程/配速/自洽校验由 `buildRunStats` 产出 —— 只是
 * 位置推进用「模拟倍速」代替真实 GPS，因此可以在几十秒内跑完 3km。
 * 真实提交（`sunRunExercises` 等）在 `composables/useMpReal.ts`，本文件的 `finish()` 只生成本地报文预览。
 *
 * 共享状态一律从 `demo/state.ts`（`useState('mpDemoXxx')` 是跨文件同一个引用）与
 * `demo/records.ts` 的返回值传入；依赖方向：本文件 → {`./state`, `./records`}（单向，**不反向**）。
 * ⚠️ 传进来的 ref 与 `useState` 拿到的是同一个对象，所以 `run.value = ...` 这类赋值照旧对全局生效。
 */
import { calculateRouteSimilarity, pathLengthMeters } from '~/utils/mp/routeSimilarity'
import type { LatLng } from '~/utils/mp/routeSimilarity'
import { generateCorridorRoute } from '~/utils/mp/generateRoute'
import { applyStartToLoop, laneLoop, laneRatioFor, outwardNormalSign, ringWidthM } from '~/utils/mp/trackEditor'
// 🆕 2026-11-03（1.3.6 需求②）「每轮换圈」：道次/道数缺省值在纯模块里（与界面同一份）
import { DEFAULT_LANE_COUNT, DEFAULT_LANE_NO } from '~/utils/mp/laneProfile'
// 🆕 2026-10-30（1.3.3）：进场段（纯算法，见 utils/mp/pathShape.ts 末尾一节）
import { prependEntrySegment } from '~/utils/mp/pathShape'
import { buildRunStats, buildTimeFields, resolveRealPathPace } from '~/utils/mp/runData'
import { buildScoreDetailRequest, buildScoreRequest } from '~/utils/mp/submitPayload'
import { evaluateRunAgainstTask, type TaskCheckResult } from '~/utils/mp/taskRules'
// 🆕 2026-09-22（issue #12）：判"任务到底有没有下发线路"（纯函数，与门禁/自检/诊断同源）
import { routeRequirementOf, taskPaperIdOf } from '~/utils/mp/taskShape'
// 🆕 2026-09-22「非官方路径绘制」：本机条目带 freeShape 时，几何用它展开（纯模块，与跑道编辑页预览同源）
import { resolveFreePathGeometry } from '~/utils/mp/freePathGeometry'
import { freeRouteGeometryChoice, resolveEntryName, type TrackRouteEntry } from '~/utils/mp/trackLibrary'
// 🆕 2026-11-27（用户口径）：真实路径的**首尾修剪**（纯函数，判据与随机都在这里）
import { planRealPathGeometry } from '~/utils/mp/realPath'
import { newRunSeed, paceGearOf, planRealisticRun, runPaceWindow, type RunPlan } from '~/utils/mp/realism'
// 🆕 2026-10-07（用户要求）：本机记录 id（真实提交成功后要按它 / 按 settledAtMs 认领这一条）
import { newLocalRecordId } from '~/utils/mp/recordState'
// 🆕 2026-09-29（issue #13）：研途健行的"目标里程"归一化入口（与跑步页显示**同一个函数**）
import { YTU_TARGET_KM_FALLBACK, clampYtuTargetKm } from '~/utils/mp/ytuRun'
import { toSubmitRunType, type MpRunLine, type MpScoreDetailRequest, type MpScoreRequest } from '~/src/mp/types'
import { getActiveDeviceProfileId } from '~/utils/mp/deviceProfile'
import { envelopeMean, normalizedSpeedEnvelope } from '~/utils/mp/paceCurve'
import { DEMO_PASS_POINTS, demoScantronId } from '~/src/mp/demo'
import { DEMO_STEP_M, REAL_STEP_M, TICK_MS, clampJitterSigmaM, createRunState, type DemoStateApi } from './state'
import type { DemoRecordsApi } from './records'

/** 跑步计时器放在模块级：整个应用只有一个（多个组件调用 useMpDemo 不会各起一个） */
let timer: ReturnType<typeof setInterval> | null = null
let lastFitAt = 0

/**
 * 🆕 2026-11-30（issue #21 第 3 项）：**模拟跑表的纵向速度扰动状态**（Ornstein–Uhlenbeck）。
 *
 * 为什么需要：原来 `tick()` 每拍都按**恒定配速**推进 `distanceM` ⇒ 瞬时速度零方差。
 * 而真机 GPS + 真人步频的瞬时配速**一定**有起伏（尺度约十几秒的慢漂 + 每步的小抖动），
 * "每秒都精确等于名义配速"是最容易被统计出来的机器特征。
 *
 * 口径：松弛时间 8 s（`TICK_MS / 1000 × speed` 按模拟秒缩放，倍速下同样成立）、
 * 稳态标准差 0.08、步间微扰 0.025，总系数夹在 `[0.75, 1.25]`（绝不产生"瞬移"级别的速度）。
 * 状态在 `start()` / `reset()` 归零 ⇒ 同一局的轨迹不受上一局影响。
 */
let simSpeedDev = 0

/**
 * 🆕 2026-11-30：本局的**配速曲线归一化分母**（`mean(f) = 1`）。
 * 在 `start()` 里算一次、`tick()` 直接用 —— 曲线形状只与"这一局选的预设 + 幅度"有关。
 */
let simCurveMean = 1

/** 标准正态（Box–Muller）：`Math.random()` 两次组合 */
function nextUnitNormal(): number {
  const u1 = Math.max(1e-12, Math.random())
  const u2 = Math.random()
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2)
}

/**
 * 🆕 2026-09-22（issue #12）：**服务端未下发线路的任务**（自由路线任务，如"研途健行"）的几何来源。
 *
 * 这类任务的 `runPointList` 缺失/为空 ⇒ 线路下拉里**必然没有**服务端线路可选，
 * 但本地生成轨迹**总得有一条几何** —— 用**本机已描的跑道**（用户自己在「跑道编辑」描的真跑道）。
 *
 * ⚠️ 三条口径（避免后人误改）：
 *   ① 这只是**本地几何**：这些 `pointId` 是我们自己描述的路线库键名（多半来自别的任务/线路），
 *      **不是服务端线路标识** ⇒ 绝不允许进提交报文（`lineId` 必须空串，任务号走 `paperId` 兜底）；
 *   ② `pointList: []` —— 本任务**没有官方模板点列**，如实留空（不拿本机坐标冒充服务端线路）；
 *      连带影响：拟合度没有参照线可算（`calculateRouteSimilarity([], …) === 0`），
 *      所以自检里的拟合度一行会显示成"提示"（服务端未下发阈值，`taskRules.ts`）；
 *   ③ 一条都没描 ⇒ 返回空数组，照旧报"还没描过跑道"（我们总得有个几何才能生成轨迹）。
 */
function localTrackLines(entries: TrackRouteEntry[], taskId: string): MpRunLine[] {
  return entries.map((e) => ({
    pointId: String(e.lineId),
    pointName: resolveEntryName(e) || String(e.lineId),
    taskId,
    pointList: [],
  }))
}

/**
 * 🆕 2026-09-22（负责人批准）：**自由路线任务用哪一条本机几何** 的判据**已搬到算法层**
 * `utils/mp/trackLibrary.ts` 的 `freeRouteGeometryChoice()` / `freeRouteLocalEntry()` ——
 * 搬运理由有两条：
 *   ① **判据只能有一处**：跑步引擎（本文件）与界面（`RunWorkspace.vue`）都调它，
 *      不然"界面说用 A、实际用 B"会立刻骗到用户；
 *   ② **可离线单测**：本文件依赖 Nuxt 状态（`useState` 等），`tests/mp/**` 跑不了它；
 *      搬到纯模块后，判据（含"优先 `local:free`、回退最近保存"）能被单测钉住。
 * 现在的口径：`kind==='line'` ⇒ 不选（官方线路任务零变化）；`kind==='free'` ⇒ **优先固定键 `local:free`**，
 * 没有它才退回"库里最近保存的那条"（并标 `fallback: true`，界面必须如实说明）。
 */

/**
 * 🆕 2026-09-22「非官方路径绘制」的几何装配**已搬到纯模块** `utils/mp/freePathGeometry.ts`。
 *
 * 搬家的原因（审计 B1/B2）：
 *   · 这里原来只服务跑步引擎 ⇒ 跑道编辑页的预览**没套同一层变换**（所见非所跑）；
 *   · 原先把几何展开 8 趟 ⇒ 生成器算出的 `lapLengthM` 是"画的圈 × 8"，跑步页圈数报小了倍数。
 * 现在两处都调 `resolveFreePathGeometry()`（趟数恒为 1、圆角关闭、圈型用**保点旋转**），
 * 并且这一段逻辑有离线单测（`tests/mp/freePathGeometry.test.ts`）。
 */
/**
 * 🆕 2026-10-30（1.3.3）**进场段**：真人在绕圈前从跑道外侧走到跑道上，那一段**只走一次**，
 * 到起跑点后转入沿跑道循环。用户口径："用户自行设置这一小段"。
 *
 * ⚠️⚠️ **第一版做错了（用户当日实测指正："现在并不是这个样子的"）**：
 *    当时把进场点拼成 `[进场点, ...车道线]` 再交给生成器 —— 生成器把整条几何当成"一圈"，
 *    于是**跑完一圈又回到进场点**，进场段被当成跑道的一部分反复绕。
 * 正确做法：**几何保持原样**（就是跑道），进场点通过 `leadIn` 传给生成器，
 *    由它在推进前先走完"进场点 → 几何第 0 点（起跑点）"，再进入循环。
 *
 * 判据（三句话）：几何里不许出现进场点；生成器收到 `leadIn`；未设进场点 ⇒ 不传，行为与旧版逐点一致。
 *
 * ⚠️ 合法性（3~120 m）仍用同一条 `prependEntrySegment` 判：先拿几何**第 0 点**当基准量距离，
 *    这样"进场点离起跑点太近/太远"的口径与编辑器完全一致（编辑器里判的就是同一件事）。
 */
function entryLeadIn(
  lane: LatLng[],
  entry: TrackRouteEntry['entry'],
): { leadIn?: { latitude: number; longitude: number }[]; entryM: number; notice: string } {
  const start = lane[0]
  if (!entry?.point || !start) return { entryM: 0, notice: '' }
  const r = prependEntrySegment(
    [
      { latitude: Number(start.latitude), longitude: Number(start.longitude) },
      { latitude: Number(lane[1]?.latitude ?? start.latitude), longitude: Number(lane[1]?.longitude ?? start.longitude) },
      { latitude: Number(lane[2]?.latitude ?? start.latitude), longitude: Number(lane[2]?.longitude ?? start.longitude) },
    ],
    entry,
  )
  if (r.skipped) return { entryM: r.entryM, notice: r.skipped }
  return {
    leadIn: [{ latitude: Number(entry.point.latitude), longitude: Number(entry.point.longitude) }],
    entryM: r.entryM,
    notice: '',
  }
}

function resolveTrackGeometry(entry: TrackRouteEntry): { geometry: LatLng[]; smooth: boolean; leadIn?: { latitude: number; longitude: number }[]; entryNotice?: string } | null {
  /** ① 非官方路径（2026-09-22 新功能）：形状是权威几何来源 */
  const shapeGeometry = resolveFreePathGeometry(entry.freeShape, entry.start ?? null)
  if (shapeGeometry) {
    // 🆕 1.3.3：非官方路径同样支持进场段 —— **几何保持原样**，进场段走 `leadIn`
    const lead = entryLeadIn(shapeGeometry.geometry, entry.entry)
    return { geometry: shapeGeometry.geometry, smooth: shapeGeometry.smooth, leadIn: lead.leadIn, entryNotice: lead.notice }
  }
  /** ② 老口径（内外双圈）：逐字保持原行为 */
  if (entry.outer.length >= 3 && entry.inner.length >= 3) {
    // ⚠️ **按这条本地路线里存的"所选道次"**生成 —— 不再随机、不再换道
    //    （2026-09-17 用户确认："缓慢换道"就是车道线看着乱的根因，已删除该功能）
    //
    // 🆕 2026-09-20（1.1.12 需求②）：再套一层**起跑点/绕向**变换（唯一入口
    //    `applyStartToLoop`）—— 生成器永远从几何第 0 点起跑，所以"起跑点"在数据上就是
    //    "按弧长旋转 + 必要时反向"。老数据没有 `start` ⇒ `rotateLoop(loop, 0)` 原样返回，
    //    **逐点与旧版一致**（有单测钉住这条回归保证）。
    const lane = applyStartToLoop(
      laneLoop(
        { outer: entry.outer, inner: entry.inner },
        laneRatioFor(entry.laneNo ?? 3, entry.laneCount ?? 6),
        240,
      ),
      entry.start ?? null,
    )
    // 🆕 1.3.3：进场段通过 `leadIn` 传给生成器（**不许**拼进 lane，否则会被当成跑道的一部分反复绕）
    const lead = entryLeadIn(lane, entry.entry)
    return { geometry: lane, smooth: true, leadIn: lead.leadIn, entryNotice: lead.notice }
  }
  return null
}

export function useDemoRunner(state: DemoStateApi, recordsApi: DemoRecordsApi) {
  /** 🆕 2026-09-29（issue #13）：`ytuTargetKm` = 研途健行的**目标里程覆盖值**（`null` = 用任务里程） */
  const { demoMode, task, lines, run, session, freeRunKm, ytuTargetKm } = state
  const { records, persistRecords } = recordsApi
  /** 本地路线库（在"跑道编辑"里配置的内外圈）—— 必须在这里（setup 期）取，不能在 start() 里取 */
  const lib = useTrackLibrary()

  // ---------- 跑步模拟 ----------

  const stopTimer = () => {
    if (timer !== null) {
      clearInterval(timer)
      timer = null
    }
  }

  /** 当前应当展示的轨迹点（渐进显示，模拟真实上报过程） */
  const visiblePoints = (): { latitude: string; longitude: string }[] => run.value.points.slice(0, run.value.visibleCount)

  const refreshFitDegree = (force = false) => {
    const now = Date.now()
    if (!force && now - lastFitAt < 300) return
    lastFitAt = now
    const points = visiblePoints()
    if (points.length < 2) {
      run.value.fitDegree = 0
      return
    }
    run.value.fitDegree = calculateRouteSimilarity(run.value.officialRoute, points)
  }

  const syncProgress = () => {
    const total = run.value.points.length
    const target = run.value.targetKm * 1000
    const ratio = target > 0 ? Math.min(1, run.value.distanceM / target) : 0
    run.value.visibleCount = Math.max(1, Math.min(total, Math.ceil(ratio * total)))
    const done = Math.min(run.value.passPoints.all, Math.floor(ratio * run.value.passPoints.all))
    run.value.passPoints = { all: run.value.passPoints.all, done, notPassed: run.value.passPoints.all - done }
  }

  const tick = () => {
    if (run.value.status !== 'running') return
    const simulatedSeconds = (TICK_MS / 1000) * run.value.speed
    /**
     * 🆕 issue #21 第 3 项 + 2026-11-30 曲线：**连续时间 OU 速度扰动**（离散精确解）。
     * `decay = exp(-Δt/τ)`，`innovStd = σ·√(1-decay²)` 保证稳态方差恒为 σ²，
     * 与倍速（`simulatedSeconds` 缩放）无关 —— 1× 与 6× 的"速度起伏形状"一致。
     *
     * 🆕 2026-11-30：σ / τ **由界面的两个滑杆给**（`speedJitter` / `speedRho`）；
     * 自相关 ρ（按 1 秒步长定义）换成松弛时间 `τ = -1/ln(ρ)`（ρ=0.88 ⇒ τ≈7.8 s，与旧默认一致）。
     */
    const rho = Math.min(0.98, Math.max(0.5, Number(state.speedRho.value) || 0.88))
    const tau = -1 / Math.log(rho)
    const sigma = Math.min(0.2, Math.max(0, Number(state.speedJitter.value) || 0))
    const decay = Math.exp(-simulatedSeconds / tau)
    const innovStd = sigma * Math.sqrt(Math.max(0, 1 - decay * decay))
    simSpeedDev = decay * simSpeedDev + innovStd * nextUnitNormal()
    /**
     * 步间微扰（每一步落点都不会完全一样）+ **配速曲线**（低频形状，均值 1）+ 总系数夹紧。
     * 曲线按 `elapsed / 计划时长` 取，与生成器用 `acc / 目标里程` 同源（同一份形状、同一个归一化分母）。
     */
    const plannedSeconds = run.value.plan?.durationSeconds || run.value.targetKm * run.value.paceSecPerKm || 1
    const progress = Math.min(1, Math.max(0, run.value.elapsedS / plannedSeconds))
    const curveFactor = normalizedSpeedEnvelope(progress, state.paceCurve.value, state.paceCurveDepth.value, simCurveMean)
    const speedFactor = Math.max(0.72, Math.min(1.32, curveFactor * (1 + simSpeedDev + 0.25 * sigma * nextUnitNormal())))
    const metersPerSecond = (1000 / run.value.paceSecPerKm) * speedFactor
    run.value.elapsedS += simulatedSeconds
    run.value.distanceM += simulatedSeconds * metersPerSecond

    const targetM = run.value.targetKm * 1000
    // 阳光跑到任务里程即停；自由跑演示到上限即停（真实自由跑由用户手动结束）
    if (run.value.distanceM >= targetM) {
      run.value.distanceM = targetM
      syncProgress()
      finish()
      return
    }
    syncProgress()
    refreshFitDegree()
  }

  /** 开始（生成整条轨迹，与真实提交用的是同一套算法） */
  const start = () => {
    // ⚠️ 自由跑（runType=1）**不需要任务**：厂商的自由跑不带任务号、也不校验任务约束
    const isFreeRun = run.value.runType !== 0
    if (!isFreeRun && !task.value) {
      run.value.error = '尚未载入任务（请先在工作台「读取真实账号与任务」，或「载入演示数据」试界面）'
      return
    }
    const isRealLine = !demoMode.value
    const isSunRun = run.value.runType === 0

    /**
     * 本次用哪条线路的几何。
     *
     * ⚠️ **只允许"本机描过跑道的线路"**（用户 2026-09-18 口径：两种跑法都要保证线路稳健性）。
     * 2026-09-18 审计 #3 修掉的错法：原来是
     * `lines.value.find(p => p.pointId === run.lineId) ?? lines.value[0]` ——
     * 当 `run.lineId` 属于**上一个任务**（切换任务/恢复缓存后常见）时，`find` 落空、静默回落到
     * `lines[0]`，而它**可能根本没描过** ⇒ 用官方模板生成轨迹，正是本轮要防的场景。
     * 现在的判据与页面按钮（`canStart`）**同源**：只从 `lib.entries` 里挑，挑不到就明确报错。
     */
    const drawnIds = new Set(lib.entries.value.map((e) => String(e.lineId)))
    const drawnLines = lines.value.filter((l) => drawnIds.has(String(l.pointId)))
    /**
     * 🆕 2026-09-22（issue #12）：**服务端未下发线路的任务**兜底 —— 从**本机第一条已描跑道**取几何。
     * 判据：`routeRequirementOf(task).kind === 'free'`（纯函数）。
     * ⚠️ 只在这个分支兜底：`kind === 'line'`（服务端下发了线路）时**逐字保持原行为** ——
     *    没描过就是报错去描，绝不回落到别的线路（那是 2026-09-18 审计 #3 明确修掉的错法）。
     * ⚠️ 选哪一条**由 `freeRouteGeometryChoice()` 唯一说了算**（跑步页那条提示也调用它 ⇒ 界面与实际不会分叉）。
     */
    const routeIsFree = routeRequirementOf(task.value).kind === 'free'
    /**
     * 🔴 用户在跑步页「本机路径」下拉里选的那条要**真的生效**（否则又变成"界面说用 A、实际用 B"）：
     * 选择按 taskId 记在 `useTrackLibrary()` 里（键 `mp_free_route_choice_v1`），判据仍是唯一那一处
     * `freeRouteGeometryChoice()`。⚠️ 它只影响**本机几何**：提交报文一个字都不变（`lineId` 空串等）。
     * ⚠️ 任务"身份"走 `taskPaperIdOf()`（兜底链 `taskId → paperId → id`）：他这份响应没有 `taskId`，
     *    只用 taskId 会让"记住的本机路径"对不上（与跑步页写进去的键不一致）。
     */
    const preferredLocalId = lib.freeRouteChoiceFor(taskPaperIdOf(task.value))
    const fallbackEntry = freeRouteGeometryChoice(lib.entries.value, task.value, preferredLocalId).entry
    const localFallback = fallbackEntry
      ? localTrackLines([fallbackEntry], task.value?.taskId ?? '')[0]
      : undefined
    const line =
      drawnLines.find((l) => String(l.pointId) === String(run.value.lineId)) ?? drawnLines[0] ?? localFallback
    if (!line) {
      /**
       * 两种"没有几何"的原因必须分开归因（user 在 issue #12 里正是被混为一谈坑到的）：
       *   · `kind === 'line'`：任务有线路，但你**没给这条线路描过**跑道 ⇒ 去描这一条；
       *   · `kind === 'free'`：任务**未下发线路**，而本机**一条跑道都没描过** ⇒ 我们总得有个几何，去描一条。
       */
      run.value.error = routeIsFree
        ? '本机还没有可用的几何：本任务「服务端未下发线路（不指定路线）」，轨迹只能用你自己画的几何生成。' +
          '请先去「我的场地 → 研途健行路径编辑器」画一条并保存到本机（或去「跑道编辑」描好内外圈保存），回到本页即可开跑。'
        : '这条线路还没描过跑道：本版只允许用你自己描的跑道生成轨迹（官方模板偏十几到几十米）。' +
          '请去「跑道编辑」选这条线路 → 「快速定位」→ 沿卫星图描外圈 → 保存（本机）。'
      return
    }

    // 真实感规划：里程**略超**任务要求（+0.3%~+4.0%）、配速**非整分钟**且**落在任务允许区间内**。
    // ⚠️ 2026-09-29（issue #13）：配速不再是"基线 ±3% 再夹到边界"（那会让每次提交都是同一个边界值），
    //    改由 `planRealisticRun` 的 `runPaceWindow()` + `sampleGearPace()` 在**所选档位段内采样**
    //    （2026-11-24：区间以时长窗为准，档位 = 区间四等分的三个分界点）
    //    （口径与"任务允许区间"的显示同源，见 `utils/mp/realism.ts`）。
    // ⚠️ 阳光跑分支一定已经有 task（上面刚校验过），这里显式收窄类型，避免 TS 认为可能为 null。
    const sunrunTask = task.value
    /**
     * 🆕 2026-09-29（用户口径"相关的路径设置放在奔跑界面进行设置以及规定"）：
     * **研途健行（未下发线路的任务）的目标里程**可以由用户在跑步页改 —— `ytuTargetKm` 是覆盖值，
     * `null` / 非法 = 用**任务自己下发的 `mileage`**（正常路径）。
     * ⚠️ 它只决定"本地生成多长的轨迹"，**提交报文的字段口径一个字都不变**。
     */
    const requiredKmForThisRun = isSunRun
      ? clampYtuTargetKm(ytuTargetKm.value ?? sunrunTask?.mileage ?? 0, Number(sunrunTask?.mileage) || YTU_TARGET_KM_FALLBACK)
      : 0
    const plan: RunPlan =
      isSunRun && sunrunTask
        ? planRealisticRun({
            requiredKm: requiredKmForThisRun,
            minSpeedKmh: sunrunTask.minSpeed,
            maxSpeedKmh: sunrunTask.maxSpeed,
            minMinutes: sunrunTask.minTime,
            maxMinutes: sunrunTask.maxTime,
            /** 🆕 2026-11-24：模拟路径也按**所选档位段内随机**（与真实路径同一套口径） */
            gear: run.value.paceGear,
            basePaceSecPerKm: run.value.paceSecPerKm,
            seed: newRunSeed(),
          })
        : {
            /**
             * 🆕 2026-09-20（1.1.12 需求①）：自由跑的里程**不再是写死的上限**，而是用户在
             * 「开跑设置」里设的目标距离（`freeRunKm`，0.5~42.2 km，已归一化）。
             * ⚠️ 它只决定"本地生成多长的轨迹"，不影响提交口径（自由跑仍 `runType=1`、
             *    不带任务号、不发路径点明细 —— 见 submitPayload 的 freeRun 分支）。
             */
            targetKm: freeRunKm.value,
            paceSecPerKm: run.value.paceSecPerKm,
            overshootRatio: 0,
            durationSeconds: 0,
          }

    try {
      // 演示用 20m 采样（点少、页面轻）；真实模式用 3m（≈1Hz GPS，与真实提交口径一致）
      // drift:true → 叠加"GPS 精度下降期"，拟合度自然落到 0.9x（不是满分 1.00）
      //
      // ⭐ 2026-09-17：**若这条线路在"跑道编辑"里配置过内外圈**，就用**车道线**当生成几何
      //    （随机一道 + 缓慢换道，按弧长），这样跑出来是**真跑道的形状**；
      //    没配置则回退官方路线。⚠️ `officialRoute` 始终是**厂商模板** —— 拟合度必须按它算
      //    （服务端就是按它算），两者不能混。
      //    ℹ️（2026-09-20 更正）**自由跑现在也要选线路**（用户要求）——本函数对两种跑法一视同仁：
      //       都用 `run.lineId` 从"本机描过的线路"里挑几何。原先这里写着"自由跑没有线路 ⇒ 直接用官方模板"，
      //       那句在 2026-09-18 收紧"只允许描过的跑道"之后就已经不成立了，容易误导，故删除。
      /**
       * 🆕 2026-11-03（1.3.6）：**一个地点可以有多条预设** ⇒ 这里取的不再是"该地点唯一那条"，
       * 而是**判据选出来的那一条**（`lib.geometryEntryFor()` → 算法层 `resolvePresetForLine()`：
       * 用户选的（可用）→ 本地点第一条可用的 → 本地点第一条）。
       * 🔴 与跑步页那条「预设」下拉**同一个判据**，不许出现第二套 —— 否则"界面说用 A、实际用 B"。
       * ⚠️ 仍然只影响**本机几何**：提交报文一个字都不变。
       */
      const trackEntry = line ? lib.geometryEntryFor(line.pointId) : undefined
      let geometry: LatLng[] = line?.pointList ?? []
      /**
       * ⭐ 2026-09-22「非官方路径绘制」：几何统一走 `resolveTrackGeometry` ——
       *   有 `freeShape` 的条目用它展开（**并关掉圆角**）；老条目（双圈）逐字保持原行为。
       */
      const resolved = trackEntry ? resolveTrackGeometry(trackEntry) : null
      if (resolved && resolved.geometry.length >= 2) geometry = resolved.geometry
      /**
       * 🆕 2026-11-04（用户口径）**真实路径预设 = 「选择路径 → 检验 → 提交」，不模拟**：
       * 轨迹就是导出时的**原始点列**（不切圈、不降采样，**不进生成器** —— 不叠加抖动/换道/圆角）；
       * **里程原样**（`realPath.km`，读不出才退回折线长度），**用时/时间戳按当前配速重算**
       * （`finish()` 的既有口径：`duration = km × pace`、`startMs = 结算时刻 - duration`）。
       * 直接走 `finish()` 复用**同一套**报文构造器/自检/记录 —— 提交报文形状一个字不变。
       */
      if (trackEntry?.realPath) {
        const curve = trackEntry.freeShape?.kind === 'curve' ? trackEntry.freeShape.points : []
        /**
         * 🆕 2026-11-27（用户口径"起点和终点左右的数据点进行修剪…这类计算是在计算配速之前发生的"）
         * ＋ 🆕 2026-11-28（"只截断末尾不截断开始"、"加插值算法，让轨迹和原版差不多但数据点变化"）：
         * **先修剪 + 重采样、再算里程/配速/时长** —— 配速 = 用时 ÷ 里程，顺序不能反。
         * 几何计划由跑步页在「载入」时抽好放进来（同一份 ⇒ 界面显示与结算同源，不会"界面说 A 实际 B"）；
         * 对不上（换过预设 / 从没抽过）就这里自己抽一次，绝不拿上一条预设的残留。
         */
        const planRequiredKm = isSunRun ? requiredKmForThisRun : (Number(freeRunKm.value) || 0)
        const cachedPlan =
          run.value.realPathPlan && run.value.realPathPlan.entryId === String(trackEntry.id ?? '')
            ? run.value.realPathPlan
            : null
        const plan = cachedPlan ?? planRealPathGeometry(
          curve.map((p) => ({ latitude: Number(p.latitude), longitude: Number(p.longitude) })),
          { entryId: String(trackEntry.id ?? ''), requiredKm: planRequiredKm },
        )
        const source = plan.points.length >= 2 ? plan.points : curve
        const raw = source
          .map((p) => ({ latitude: Number(p.latitude), longitude: Number(p.longitude) }))
          .filter((p) => Number.isFinite(p.latitude) && Number.isFinite(p.longitude))
        if (raw.length < 2) {
          run.value.error = '这条真实路径预设的几何是空的（点数不足）：请回「我的场地 → 真实路径」重新导出，或换一条路径'
          return
        }
        /**
         * 🆕 2026-11-24（用户口径）：真实路径的**里程按点列实测**（"对于真实路径直接计算即可"）。
         * 归档的 `realPath.km` 只是服务端当时报的数，与点列长度可能差几十米；而配速上下限、
         * 时长都是按这个里程算的（4 km 的路径与 3.2 km 的路径，同一个时间窗换出的配速完全不同）。
         * 实测算不出（点太少/坐标坏了）才退回归档值。
         */
        const measuredKm = pathLengthMeters(raw) / 1000
        const metaKm = Number(trackEntry.realPath.km)
        const km = measuredKm > 0.05
          ? Number(measuredKm.toFixed(3))
          : (Number.isFinite(metaKm) && metaKm > 0 ? metaKm : run.value.targetKm)
        const rawPoints = raw.map((p) => ({ latitude: p.latitude.toFixed(6), longitude: p.longitude.toFixed(6) }))
        const metaLapM = Number(trackEntry.realPath.lapLengthM)
        /**
         * 🆕 2026-11-18（用户问"为什么配速是固定数值" + "加一个随机按钮"）：
         *   ① 用户点过「随机配速」⇒ 用那个值（时长按 `里程 × 它` 算），**优先于归档**；
         *   ② 否则有归档真实用时 ⇒ 用归档反算的配速/时长；
         *   ③ 都没有 ⇒ 回落右栏「配速策略」（与旧版逐字一致）。
         */
        const picked = Number(run.value.realPathPaceSeconds ?? 0)
        const recorded = resolveRealPathPace(trackEntry.realPath.usedTime, km)
        /**
         * 🆕 2026-11-24：没有随机值、也没有归档用时 ⇒ 回落**所选档位点**（而不是那个可能与
         * 实测里程不匹配的裸 `paceSecPerKm`）。档位点的窗口同样按实测里程 + 任务时间窗算。
         */
        const fallbackWindow = runPaceWindow(
          {
            requiredKm: km,
            minSpeedKmh: task.value?.minSpeed,
            maxSpeedKmh: task.value?.maxSpeed,
            minMinutes: task.value?.minTime,
            maxMinutes: task.value?.maxTime,
          },
          km,
        )
        const gearFallback = paceGearOf(fallbackWindow, run.value.paceGear)?.paceSecPerKm
        const paceSecPerKm = picked > 0
          ? Math.max(1, Math.round(picked))
          : (recorded?.paceSecPerKm ?? gearFallback ?? run.value.paceSecPerKm)
        const durationSeconds = picked > 0 ? Math.max(1, Math.round(km * paceSecPerKm)) : (recorded?.usedTimeSeconds ?? 0)
        run.value = {
          ...createRunState(),
          status: 'running',
          runType: run.value.runType,
          lineId: line?.pointId ?? '',
          paceSecPerKm,
          plan: { targetKm: km, paceSecPerKm, overshootRatio: 0, durationSeconds },
          /** 随机值随状态带下去（结算两次都用它）；没随机过 = undefined ⇒ 用归档/下拉 */
          realPathPaceSeconds: picked > 0 ? paceSecPerKm : undefined,
          /** 本次几何计划（尾部修剪 + 重采样）随状态带下去（换预设/重载才重抽；结算与界面读同一份） */
          realPathPlan: plan,
          /** 结算时长：随机 ⇒ `里程×配速`；归档 ⇒ 归档原文；`finish()` 只在有值时用它 */
          durationOverrideSeconds: durationSeconds > 0 ? durationSeconds : undefined,
          speed: run.value.speed,
          targetKm: km,
          distanceM: km * 1000,
          points: rawPoints,
          visibleCount: rawPoints.length,
          officialRoute: line?.pointList ?? [],
          /** 预览按圈着色：用导出时记下的一圈长度；旧数据没有 ⇒ 0 = 整条一色（不猜） */
          lapLengthM: Number.isFinite(metaLapM) && metaLapM > 0 ? metaLapM : 0,
          lapDriftM: [],
          loopStartIndex: 0,
          passPoints: { all: DEMO_PASS_POINTS.length, done: DEMO_PASS_POINTS.length, notPassed: 0 },
        }
        lastFitAt = 0
        finish()
        return
      }
      /**
       * 非官方路径不做圆角（圆角会把直线折返的几何毁掉，见 `resolveTrackGeometry` 的注释）；
       * `2` = 生成器默认的圆角轮数（老条目的既有行为，逐字不变）。
       */
      const smoothRouteForThisRun = resolved ? (resolved.smooth ? 2 : 0) : 2
      /**
       * 🆕 2026-11-03（1.3.6 需求②）**每轮换圈**：只有"含内外圈的真跑道预设"才参与这一步
       * （用户原话："用户选择「由我的场地生成的包含内外圈信息以及相关数据的预设」…先选择一次配速生成初始版本"）。
       *
       * 排除两类（都走旧口径，逐字不变）：
       *   · 带 `freeShape` 的条目（研途健行路径 / 折线折返）—— 它们没有"道"可言；
       *   · 内外圈点数不足的条目（本来就没有合法几何）。
       *
       * ⚠️ 法向朝向必须**从几何算**（`outwardNormalSign`）：它取决于描圈方向与起跑点是否反向
       *    —— 算错的症状是"道次往内换，轨迹却越跑越外"。
       */
      const ringsForPlan =
        trackEntry && !trackEntry.freeShape && trackEntry.outer.length >= 3 && trackEntry.inner.length >= 3
          ? { outer: trackEntry.outer, inner: trackEntry.inner }
          : null
      const planLaps = Number(state.lanePlan.value?.laps ?? 0)
      const planPoints = state.lanePlan.value?.points ?? []
      const planWidthM = ringsForPlan ? ringWidthM(ringsForPlan) : 0
      const lanePlanForThisRun =
        ringsForPlan && planLaps >= 1 && planPoints.length >= 2 && planWidthM > 0
          ? {
              laneCount: Number(trackEntry?.laneCount ?? 0) || DEFAULT_LANE_COUNT,
              baseLane: Number(trackEntry?.laneNo ?? 0) || DEFAULT_LANE_NO,
              points: planPoints,
              ringWidthM: planWidthM,
              /** 换道横向平滑窗口（用户选"15~20 m 平滑过渡"） */
              transitionM: 18,
              normalSign: outwardNormalSign(resolved?.geometry ?? geometry, ringsForPlan),
            }
          : undefined
      /**
       * 🆕 issue #21 第 3 项：**点距按 1 秒配速对齐**（仅真实线路）。
       * 明细点的 `time` 是等间隔 1 秒 ⇒ 点距就是"1 秒跑多远"。原来固定 `REAL_STEP_M = 3 m`
       * 等于假设配速恒为 5:33/km，与实际配速不符（跑 6:30 时点距 3 m ⇒ 算出来的速度比真值快 20%）。
       * 缺省/非法配速回落 `REAL_STEP_M`；夹在 `[1.8, 4.5] m`（覆盖 6:30~3:42 配速，不会过稀/过密）。
       */
      const paceMatchedStepM = isRealLine
        ? (Number.isFinite(plan.paceSecPerKm) && plan.paceSecPerKm > 0
            ? Math.min(4.5, Math.max(1.8, 1000 / Math.max(120, plan.paceSecPerKm)))
            : REAL_STEP_M)
        : DEMO_STEP_M
      const generated = generateCorridorRoute(geometry, {
        targetKm: plan.targetKm,
        stepM: paceMatchedStepM,
        drift: true,
        seed: newRunSeed(),
        smoothRoute: smoothRouteForThisRun,
        /**
         * 🆕 2026-11-03（需求②）：**GPS 抖动度**由跑步页滑杆给（0~2 m，默认 0.2 =
         * 生成器原默认值 ⇒ 没动滑杆时轨迹与旧版逐点一致）。
         */
        jitterSigmaM: clampJitterSigmaM(state.jitterSigmaM.value),
        // 🆕 2026-11-30：配速曲线（低频形状）+ 随机抖动（高频）——与 tick() 同源
        paceCurve: state.paceCurve.value,
        paceCurveDepth: state.paceCurveDepth.value,
        speedJitterRatio: state.speedJitter.value,
        speedRho: state.speedRho.value,
        // 🆕 2026-11-03（需求②）：换圈剖面（没有就完全不传 ⇒ 走旧的"车道偏移 + 逐圈漂移"口径）
        ...(lanePlanForThisRun ? { lanePlan: lanePlanForThisRun } : {}),
        // 🆕 1.3.3：进场段（只走一次的前缀）；未设时是 undefined ⇒ 行为与旧版一致
        ...(resolved?.leadIn ? { leadIn: resolved.leadIn } : {}),
      })
      const actualKm = Number(generated.km)
      run.value = {
        ...createRunState(),
        status: 'running',
        runType: run.value.runType,
        lineId: line?.pointId ?? '',
        paceSecPerKm: plan.paceSecPerKm,
        plan: { ...plan, targetKm: actualKm, durationSeconds: Math.round(actualKm * plan.paceSecPerKm) },
        speed: run.value.speed,
        // 以"轨迹真实累计长度"为准（两位小数、非整数值），而不是任务要求里的整数
        targetKm: actualKm,
        points: generated.points,
        visibleCount: 1,
        officialRoute: line?.pointList ?? [],
        // 供「轨迹预览」按圈着色（多圈同色会糊成一条粗带）
        lapLengthM: generated.lapLengthM,
        lapDriftM: generated.lapDriftM,
        /**
         * 🆕 2026-11-03（用户要求"轨迹第 1 圈必须从起跑点开始"）：
         * 第 1 圈从第几个点开始（= 进场段点数，没有进场段时 0）。
         * 预览据此从该点开始切圈 ⇒ 进场段单独画成"进场段（不计圈）"，第 1 圈的第 0 个点就是起跑点。
         */
        loopStartIndex: generated.loopStartIndex ?? 0,
        passPoints: { all: DEMO_PASS_POINTS.length, done: 0, notPassed: DEMO_PASS_POINTS.length },
        /**
         * ⚠️ 2026-09-21（用户要求"冗余提示"，并修一个自伤 bug）：任务速度窗与时长窗互斥时的说明，
         * **必须写进这个"整对象"里** —— 上面是 `run.value = { ...createRunState(), ... }` **整体替换**，
         * 任何在替换**之前**挂到 `run.value` 上的字段都会被丢掉（本字段第一版就是这么 100% 失效的，被审计抓到）。
         */
        windowConflictDetail: plan.windowConflictDetail,
      }
      lastFitAt = 0
      simSpeedDev = 0
      simCurveMean = envelopeMean(state.paceCurve.value, state.paceCurveDepth.value)
      refreshFitDegree(true)
      stopTimer()
      timer = setInterval(tick, TICK_MS)
    } catch (err) {
      run.value.error = err instanceof Error ? err.message : '轨迹生成失败'
    }
  }

  const pause = () => {
    if (run.value.status !== 'running') return
    run.value.status = 'paused'
    stopTimer()
  }

  const resume = () => {
    if (run.value.status !== 'paused') return
    run.value.status = 'running'
    stopTimer()
    timer = setInterval(tick, TICK_MS)
  }

  /** 结束并结算：生成本地提交报文 + 判分自检 + 写入记录（**不发网络请求**） */
  const finish = () => {
    stopTimer()
    if (run.value.status === 'finished' || run.value.points.length < 2) return
    // ⚠️ 自由跑没有任务（厂商口径：自由跑不带任务号）⇒ 这里只在**阳光跑**时要求任务
    const isFreeRun = run.value.runType !== 0
    if (!isFreeRun && !task.value) return

    const endedAtMs = Date.now()
    const distanceKm = run.value.distanceM / 1000
    /**
     * 时长由「实际里程 × 本次配速」推出（配速非整分钟 → 时长自然落到 20:34 这种）。
     * 🆕 2026-11-18：**真实路径**例外 —— 它的轨迹是真跑出来的，时长也该用归档里的真实用时
     * （`durationOverrideSeconds`，由 `resolveRealPathPace` 反算）；其余跑法一律没有这个覆盖值。
     */
    const overrideSeconds = Number(run.value.durationOverrideSeconds ?? 0)
    const durationSeconds = overrideSeconds > 0
      ? Math.max(1, Math.round(overrideSeconds))
      : Math.max(1, Math.round(distanceKm * run.value.paceSecPerKm))
    run.value.elapsedS = durationSeconds
    const points = visiblePoints()
    const fitDegree = points.length >= 2 ? calculateRouteSimilarity(run.value.officialRoute, points) : 0

    const submitRunType = toSubmitRunType(run.value.runType === 0 ? 0 : 2)
    const stats = buildRunStats({ distanceKm, durationSeconds, runType: submitRunType })
    // 自洽：startTime = 结束时刻 - 模拟时长（真实跑步时二者本就是同一时刻）
    const timeFields = buildTimeFields(endedAtMs - durationSeconds * 1000, endedAtMs)
    const scantronId = demoScantronId(new Date(endedAtMs))
    // ⚠️ 这里只生成"报文预览"，**不再回落演示凭据**（1.1.3：没有真实会话就留空，避免预览里出现假 token）
    const token = session.value?.token ?? ''
    const stuNumber = (session.value?.userInfo?.snCode as string) ?? ''
    const schoolCode = (session.value?.userInfo?.schoolCode as string) ?? ''

    // 实测真包里 steps 恒为 ""（源码全工程无赋值）→ 照抄该口径；估算值只作对照展示
    const stepsSubmitted = ''

    // ⚠️ 成绩报文与真实提交**同一构造器**（2026-09-17 B 轮统一）：演示预览不再手抄 18 字段，
    //    否则真包口径一变，预览不会跟着变 —— 那正是 E33「预览与实发不一致」的同类风险。
    //    构造器内部已按真包口径写死 `steps: ''`、`fitDegree` 两位小数、`flag: '1'`。
    /**
     * 🆕 2026-09-23（pre3 事故的收尾）：**"服务端未下发线路"的任务，预览也必须与实发同形** ——
     * 实发走的是 `line: null` + `paperId = taskPaperIdOf(task)`（`composables/real/submit.ts`），
     * 而预览原先给了一条**合成的 line**（`taskId: task.value?.taskId ?? ''`）⇒ 他这份响应没有 `taskId`
     * ⇒ 预览里 `taskId` 是空串、实发却有任务号 ⇒ **预览与实发不一致**（E33 那一类）。
     * 现在两边同形：自由路线任务 ⇒ `line: null` + `paperId` 兜底链。
     */
    const previewFreeRoute = routeRequirementOf(task.value).kind === 'free'
    const previewTaskId = taskPaperIdOf(task.value)
    const scoreRequest: MpScoreRequest = buildScoreRequest(
      {
        snCode: stuNumber,
        schoolCode,
        task: task.value,
        // 自由跑没有线路 ⇒ 传 null；**服务端未下发线路的任务同样传 null**（任务号由 paperId 兜底）
        line: isFreeRun || previewFreeRoute
          ? null
          : {
              pointId: run.value.lineId || 'demo-line',
              // ⚠️ `DEMO_LINES` 里没有 taskId；真包里 `taskId` 取线路的 taskId（实测两者同值），
              //    这里显式补上，保持预览与真实提交一致（任务号走兜底链：他这份响应没有 `taskId`）。
              taskId: previewTaskId,
              pointName: '',
              pointList: run.value.officialRoute ?? [],
            },
        // 🆕 2026-09-23：任务号兜底（无线路时构造器**只认 paperId**，与实发同源）
        paperId: previewTaskId,
        km: distanceKm,
        durationSeconds,
        fitDegree,
        points: points.map((p) => ({ latitude: Number(p.latitude), longitude: Number(p.longitude) })),
        token,
        scantronId,
        startMs: endedAtMs - durationSeconds * 1000,
        endMs: endedAtMs,
        // 🆕 issue #21：预览与实发**同一份设备画像**（E33 的教训：预览与实发必须同形）
        deviceProfileId: getActiveDeviceProfileId(),
      },
      { runType: submitRunType },
    )

    // 轨迹明细预览：与真实提交**同一构造器**（3 字段 + 每点带 time），避免预览与实发不一致。
    // 该构造器只用到 points/startMs/durationSeconds/scantronId/token，其余字段是占位。
    const detailRequest: MpScoreDetailRequest = buildScoreDetailRequest({
      snCode: stuNumber,
      schoolCode,
      task: task.value,
      line: isFreeRun || previewFreeRoute
        ? null
        : { pointId: run.value.lineId || 'demo-line', taskId: previewTaskId, pointName: '', pointList: [] },
      paperId: previewTaskId,
      km: distanceKm,
      durationSeconds,
      fitDegree,
      points: points.map((p) => ({ latitude: Number(p.latitude), longitude: Number(p.longitude) })),
      token,
      scantronId,
      startMs: endedAtMs - durationSeconds * 1000,
      endMs: endedAtMs,
      deviceProfileId: getActiveDeviceProfileId(),
    })

    /**
     * ⚠️ 自检只对**阳光跑**有意义（`evaluateRunAgainstTask` 检查的是"任务的里程/时长/拟合度约束"）。
     *    自由跑**没有任务** ⇒ 不做任务自检，给一个"无约束、恒通过"的结果
     *    （`items: []` 是显式空清单；页面在自由跑时会隐藏"任务与约束"面板，不会显示空表）。
     */
    const sunrunTaskForCheck = task.value
    const check: TaskCheckResult =
      !isFreeRun && sunrunTaskForCheck
        ? evaluateRunAgainstTask({
            task: sunrunTaskForCheck,
            km: distanceKm,
            durationSeconds,
            fitDegree,
          })
        : { pass: true, problems: [], items: [] }

    run.value.status = 'finished'
    // 🆕 2026-09-21（冗余加固）：记下结算时刻 —— 换任务后若"结算早于本次任务读取时刻"，提交按钮禁止点击
    run.value.settledAtMs = Date.now()
    run.value.fitDegree = fitDegree
    run.value.distanceM = distanceKm * 1000
    run.value.result = {
      km: distanceKm,
      durationSeconds,
      fitDegree,
      // 提交口径的 runType（0 阳光跑 / 1 自由跑）随结果留给页面 —— 真实提交必须与预览同源
      submitRunType,
      // 🆕 实际跑出来的那一段：自由跑提前结束时提交必须用它，而不是整条 points
      points: points.map((p) => ({ latitude: Number(p.latitude), longitude: Number(p.longitude) })),
      scoreRequest,
      detailRequest,
      check,
      // ⚠️ 2026-09-21（用户要求"冗余提示"）：任务的速度窗与时长窗互斥时，计划只能按速度窗生成、
      // 必然违反时长窗 —— 把这条如实放进"自洽校验告警"（自检卡已渲染这一栏），并请用户把参数发给开发者。
      // 说明文字在 `start()` 里算计划时存进状态（`plan` 不在本作用域）。
      statsProblems: run.value.windowConflictDetail
        ? [run.value.windowConflictDetail, ...stats.problems]
        : stats.problems,
      estimatedSteps: Number(stats.steps) || 0,
      stepsSubmitted,
    }

    // 写入记录（本地演示；真实环境由服务端判定，这里用自检结果预判）
    /**
     * 🆕 2026-10-07（用户要求）：给这条记录补上**三态所需的元数据** ——
     *   · `localId`：本机记录 id；
     *   · `submitState`：演示跑 ⇒ `demo`，真实模式（尚未提交）⇒ `local`；
     *   · `settledAtMs`：与 `run.value.settledAtMs` **同一个值** ⇒ 真实提交成功后按它**认领**这一条
     *     （毫秒时间戳天然唯一），把**真实场次号**与**服务端判定**写回来。
     * 起因：这枚绿色「有效」是**本地自检预判**，而用户把它读成了服务端判定（"为什么有两条有效"）。
     */
    const localId = newLocalRecordId()
    run.value.localRecordId = localId
    records.value = [
      {
        scoreId: scantronId,
        localId,
        submitState: demoMode.value ? 'demo' : 'local',
        settledAtMs: run.value.settledAtMs,
        paperId: scoreRequest.taskId,
        runTime: timeFields.evaluateDate,
        startTmie: timeFields.startTime,
        endTmie: timeFields.endTime,
        scorePassType: check.pass ? 1 : 0,
        scorePassRemark: check.pass ? '' : check.problems.join('；'),
        mileage: stats.km,
        usedTime: stats.usedTime,
        trajectorySimilary: scoreRequest.fitDegree,
        runType: submitRunType,
        flag: 2,
      },
      ...records.value,
    ]
    persistRecords()
  }

  const reset = () => {
    stopTimer()
    simSpeedDev = 0
    simCurveMean = 1
    run.value = createRunState()
  }

  // ---------- 展示用派生值 ----------

  const paceText = computed(() => {
    if (run.value.distanceM < 50) return `0'00"`
    const secPerKm = run.value.elapsedS / (run.value.distanceM / 1000)
    const total = Math.round(secPerKm)
    return `${Math.floor(total / 60)}'${String(total % 60).padStart(2, '0')}"`
  })

  const progress = computed(() => {
    const targetM = run.value.targetKm * 1000
    return targetM > 0 ? Math.min(1, run.value.distanceM / targetM) : 0
  })

  return {
    start,
    pause,
    resume,
    tick,
    stopTimer,
    syncProgress,
    refreshFitDegree,
    visiblePoints,
    finish,
    reset,
    paceText,
    progress,
  }
}
