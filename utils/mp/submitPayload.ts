/**
 * 真实提交报文构造（纯函数，零依赖，有单测）
 *
 * 字段口径来自 **2026-09-14 实测** + **v74 反编译核对**：
 *   - `sunRunExercises` 正常 18 字段逐字对齐（`steps:""`、`flag:"1"`、token 在 body 再传一份）；
 *     v74 离场强停才追加 `forceStop` / `stopReason` / `offsiteDistance`
 *   - `sunRunExercisesDetail` v74 主路径：`pointList + motionTelemetry + runType + forceStop +
 *     stopReason + offsiteDistance + scantronId + token`（点必须带 `time:"HH:mm:ss"` 与 `timestamp`）
 *   - `getRunBegin`：`paperId = line.taskId`、`lineId = line.pointId`、**不带 token**（源码实测）
 *     （🆕 2026-09-22：服务端未下发线路的任务改用**任务号兜底** `paperId = task.taskId`、`lineId = ''`，
 *      见 `buildRunBeginRequest` 的说明）
 *
 * ⚠️ 这些函数只负责"拼报文"；实际请求、等待与判定在 `composables/useMpReal.ts`。
 *
 * 🆕 2026-11-30（issue #21）：`version` / `phoneInfo` **不再各自写死**，而是从
 *   `src/mp/deviceProfile.ts` 的**同一份设备画像**派生（v74 起成绩与建场次同为三段式）。
 *   原先写死 `4.1.12.55` / `microsoft&microsoft&Windows 11 x64`（PC 微信 9-14 真包），
 *   与"清晨户外用手机跑步"矛盾，且 UA（透传浏览器）与报文声称的设备互相打架。
 */
import type { MpMotionTelemetry, MpRunLine, MpScoreDetailPoint, MpScoreDetailRequest, MpScoreRequest, MpSunrunTask } from '../../src/mp/types'
import {
  getActiveDeviceProfileId,
  phoneInfoBeginOf,
  phoneInfoScoreOf,
  resolveDeviceProfile,
} from './deviceProfile'
import { buildRunStats, buildTimeFields, withPointTimes } from './runData'
import { simulateMotionTelemetry, simulatePointAccuracies } from './motionTelemetry'

export interface RealSubmitContext {
  /** 学生档案（snCode / schoolCode） */
  snCode: string
  schoolCode: string
  /** 当前任务（约束）；自由跑没有任务 ⇒ 可为空 */
  task: MpSunrunTask | null
  /**
   * 选中线路（其 pointId 即 lineId、taskId 即 paperId）。
   * ⚠️ **自由跑为 `null`**（厂商源码：只有阳光跑才取线路；自由跑 paperId/lineId 都是空串）。
   * ⚠️ **服务端未下发线路的任务**（`routeRequirementOf(task).kind === 'free'`）也为 `null` ——
   *    此时任务号由下面的 `paperId` 兜底（见 `buildScoreRequest` 的 taskId 分支）。
   */
  line: MpRunLine | null
  /**
   * 🆕 2026-09-22（issue #12）：**任务号兜底** —— 只有"没有线路可取自"时才被使用。
   *
   * 依据：`MpRunLine.taskId` 的注释写明"提交 getRunBegin 的 paperId / sunRunExercises 的 taskId；
   * **实测 9-14 同值**" ⇒ 线路的 taskId 与任务自身的 `taskId` 就是同一个值，
   * 所以没有线路时用任务的 `taskId` 不是"发明新值"，而是取同一事实的另一个来源。
   * ⚠️ 有线路时**以线路为准**（`line.taskId` 优先），本字段被忽略 ⇒ 老路径逐字不变。
   */
  paperId?: string
  /** 实际里程（公里） */
  km: number
  /** 实际时长（秒） */
  durationSeconds: number
  /** 自算拟合度（0~1，服务端判定阈值来自 task.fitDegree） */
  fitDegree: number
  /** 轨迹点（v74 可选带完整 time/timestamp/accuracy；带了且合法则原样保留） */
  points: { latitude: number; longitude: number; time?: string; timestamp?: number; accuracy?: number }[]
  /** 会话 token（header 与 body 各一份） */
  token: string
  /** getRunBegin 返回的会话 id */
  scantronId: string
  /** 跑步开始时刻（真实时钟） */
  startMs: number
  /** 跑步结束时刻（真实时钟） */
  endMs: number
  /**
   * 🆕 2026-11-30（issue #21）：本次提交使用的设备画像 id
   * （`src/mp/deviceProfile.ts` 的 `DEVICE_PROFILES[].id`）。
   * 缺省 = 客户端当前画像（`getActiveDeviceProfileId()`）；服务端作业一律**显式传**自己的那份。
   */
  deviceProfileId?: string
  /** v74 遥测（由仿真器/采集器产出；缺省或 null = 官方无分析器兜底分支） */
  motionTelemetry?: MpMotionTelemetry | null
}

/**
 * getRunBegin 报文（注意：**不带 token**，照源码）。
 *
 * ⚠️ **自由跑口径**（2026-09-18 从厂商反编译源码读出的权威依据，`_mp-analyze/extracted/app-service.js`）：
 * ```js
 * 2==a.data.runType && (i=1),                        // 2(自由跑) → 提交 runType=1
 * 0==a.data.runType && (o=a.data.columnsLine[...]),  // 只有 0(阳光跑) 才取线路
 * r={runType:i, ..., paperId:o.taskId||"", lineId:o.pointId||""}
 * ```
 * 即：**自由跑传 `runType:1`，且 `paperId`/`lineId` 都是空串**（不去取线路）。
 * 传 `line` 时按阳光跑口径取该线路的 taskId/pointId；**`line` 可为空**（自由跑）。
 *
 * 🆕 2026-09-22（issue #12）：**服务端未下发线路的任务**（`routeRequirementOf(task).kind === 'free'`）下
 * 我们没有线路可取，但"总得有个任务号"—— 用 `paperId`（任务自身的 `taskId`）兜底，`lineId` 为空串。
 * 依据：`MpRunLine.taskId` 与任务 `taskId` **实测同值**（见 `src/mp/models.ts` 的字段注释）。
 * ⚠️ **有线路时以线路为准**（`line.taskId` 优先，哪怕它是空串）⇒ `kind === 'line'` 的老路径逐字不变。
 */
export function buildRunBeginRequest(context: {
  line?: MpRunLine | null
  /** 任务号兜底（**只在没有线路时生效**；有线路时忽略 —— 见上面说明） */
  paperId?: string
  /** 0 = 阳光跑 / 1 = 自由跑（源码：`2 == runType ? 1 : 0`，即 0/1 原样透传） */
  runType: 0 | 1
  /** 设备画像 id（缺省 = 客户端当前画像；服务端作业显式传） */
  deviceProfileId?: string
}): { runType: number; version: string; phoneInfo: string; paperId: string; lineId: string; faceBase64: string } {
  const freeRun = context.runType === 1
  // 🆕 issue #21：`version` / `phoneInfo` 从**同一份画像**派生（UA 里的 MicroMessenger 版本必须与之对齐）
  const profile = resolveDeviceProfile(context.deviceProfileId ?? getActiveDeviceProfileId())
  return {
    runType: context.runType,
    version: profile.wechatVersion,
    phoneInfo: phoneInfoBeginOf(profile),
    // 有线路 ⇒ 取线路的 taskId（逐字同旧行为）；没有线路 ⇒ 任务号兜底（无则空串）
    paperId: freeRun ? '' : (context.line ? String(context.line.taskId ?? '') : String(context.paperId ?? '')),
    lineId: freeRun ? '' : (context.line?.pointId ?? ''),
    faceBase64: '', // ✅ 已建档 → 留空即可放行（9-11 对照实验 + 9-14 实测双重确认）
  }
}

/** 报文的 runType 口径：`0` = 阳光跑（默认） / `1` = 自由跑（源码 `2 -> 1`，见 `toSubmitRunType`） */
export interface ScorePayloadOptions {
  runType?: 0 | 1
  /** v74 离场强制结束（仅 true 时成绩报文追加 forceStop/stopReason/offsiteDistance） */
  forceStop?: boolean
  stopReason?: string
  offsiteDistance?: number
}

/** 明细报文选项：在成绩选项之上多一份 v74 motionTelemetry */
export interface ScoreDetailPayloadOptions extends ScorePayloadOptions {
  motionTelemetry?: MpMotionTelemetry | null
}

const distanceOrZero = (value: unknown): number => {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

/**
 * sunRunExercises 报文（18 字段，逐字对齐实测真包）。
 *
 * ⚠️ **单一构造出口**（2026-09-17 健壮化 B 轮统一）：演示页的「报文预览」与真实提交**都必须走这里**。
 *    此前 `composables/useMpDemo.ts` 手抄了一份 18 字段，导致预览可能和实发漂移
 *    （E33 就是"预览与实发不一致"这一类；`scripts/check-wiring.mjs` 现已把它变成硬断言）。
 *
 * **自由跑口径**（真包源码：`sunrunPathPointList: (o?.pointList) || []`，自由跑时 `o` 为空）：
 *   `runType = 1`、**不带任务号**（`taskId: ''`）、**路径点列为空数组**。
 */
export function buildScoreRequest(context: RealSubmitContext, options: ScorePayloadOptions = {}): MpScoreRequest {
  const runType = options.runType ?? 0
  const stats = buildRunStats({
    distanceKm: context.km,
    durationSeconds: context.durationSeconds,
    runType,
  })
  const time = buildTimeFields(context.startMs, context.endMs)
  const freeRun = runType === 1
  // 🆕 issue #21 / v74：`version` / `phoneInfo` 与 `getRunBegin` **同一份画像**（三段式）
  const profile = resolveDeviceProfile(context.deviceProfileId ?? getActiveDeviceProfileId())
  const req: MpScoreRequest = {
    scantronId: context.scantronId,
    stuNumber: context.snCode,
    schoolCode: context.schoolCode,
    runType,
    km: stats.km,
    usedTime: stats.usedTime,
    fitDegree: Number(context.fitDegree).toFixed(2),
    avgSpeed: stats.avgSpeed,
    steps: '', // 实测真包恒为空串（源码全工程无赋值）
    token: context.token, // 请求体里再传一份（实测确认）
    version: profile.wechatVersion,
    phoneInfo: phoneInfoScoreOf(profile),
    evaluateDate: time.evaluateDate,
    endTime: time.endTime,
    startTime: time.startTime,
    taskId: freeRun ? '' : (context.line ? String(context.line.taskId ?? '') : String(context.paperId ?? '')),
    // ⚠️ 服务端未下发线路的任务 ⇒ 我们**没有官方点列**可带（本机跑道几何不是服务端线路）
    //    ⇒ 如实传空数组（不拿本机坐标冒充服务端线路，见 `_mp-analyze` 的报文纪律）。
    sunrunPathPointList: freeRun ? [] : (context.line?.pointList ?? []),
    flag: '1',
  }
  if (options.forceStop) {
    req.forceStop = '1'
    req.stopReason = options.stopReason ?? ''
    req.offsiteDistance = distanceOrZero(options.offsiteDistance)
  }
  return req
}

/** sunRunExercisesDetail 报文（轨迹明细；顺序上必须在成绩成功之后）
 *
 * v74 主路径由 `pages/run/index.js` 经 `uploadRunDetail` 发送：
 *   `{ pointList, motionTelemetry, runType, forceStop, stopReason, offsiteDistance, scantronId, token }`。
 * 正常跑 `runType` 为 "0"（自由跑 "1"）、`forceStop:"0"`、`stopReason:""`、`offsiteDistance:0`；
 * 观测到官方无分析器/stop 失败时 `motionTelemetry` 会是 null。
 * 每个点必须带 `time`（缺了服务端判「GPS位置为空！」）；v74 的 `time` 是完整本地日期时间
 * `"YYYY-MM-DD HH:mm:ss"`，另带 `timestamp`（毫秒）与 `accuracy`（米）。
 */
export function buildScoreDetailRequest(
  context: RealSubmitContext,
  options: ScoreDetailPayloadOptions = {},
): MpScoreDetailRequest {
  const runType = options.runType ?? 0
  const spanMs = Math.max(0, Math.round(context.durationSeconds)) * 1000
  const timedBase = withPointTimes(context.points, context.startMs, context.durationSeconds)
  // 调用方若已给 v74 完整 time/timestamp（如高保真轨迹生成器），保留其非均匀时间戳；否则用等分口径。
  const keepInputTimes =
    context.points.length === timedBase.length &&
    context.points.length > 0 &&
    context.points.every((p, i) => {
      if (!Number.isFinite(p.timestamp) || !/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(String(p.time ?? ''))) return false
      if (p.timestamp! < context.startMs - 1500 || p.timestamp! > context.startMs + spanMs + 1500) return false
      return i === 0 || p.timestamp! >= context.points[i - 1]!.timestamp!
    })
  const timedPoints = keepInputTimes
    ? timedBase.map((p, i) => ({ ...p, time: context.points[i]!.time!, timestamp: context.points[i]!.timestamp! }))
    : timedBase
  const accuracySeed = (Math.floor(context.startMs) ^ Math.round(context.durationSeconds * 31)) >>> 0
  const simulatedAccuracy = simulatePointAccuracies(timedPoints.length, accuracySeed)
  const pointList: MpScoreDetailPoint[] = timedPoints.map((p, i) => {
    const given = (p as { accuracy?: unknown }).accuracy
    const accuracy = typeof given === 'number' && Number.isFinite(given) ? given : simulatedAccuracy[i]!
    return { ...p, accuracy }
  })
  let telemetry: MpMotionTelemetry | null
  if (options.motionTelemetry !== undefined) {
    telemetry = options.motionTelemetry
  } else if (context.motionTelemetry !== undefined) {
    telemetry = context.motionTelemetry
  } else {
    const profile = resolveDeviceProfile(context.deviceProfileId ?? getActiveDeviceProfileId())
    telemetry = simulateMotionTelemetry({
      km: context.km,
      durationSeconds: context.durationSeconds,
      runType,
      startMs: context.startMs,
      profile,
      points: pointList,
    })
  }
  return {
    pointList,
    motionTelemetry: telemetry,
    runType: String(runType),
    forceStop: options.forceStop ? '1' : '0',
    stopReason: options.stopReason ?? '',
    offsiteDistance: distanceOrZero(options.offsiteDistance),
    scantronId: context.scantronId,
    token: context.token,
  }
}

/** 轨迹点转成 6 位小数（接口习惯；由生成器输出转换） */
export function toSubmitPoints(points: { latitude: string | number; longitude: string | number }[]): { latitude: number; longitude: number }[] {
  return points.map((p) => ({ latitude: Number(p.latitude), longitude: Number(p.longitude) }))
}
