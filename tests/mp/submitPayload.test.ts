/**
 * 真实提交报文构造测试
 *
 * 这些断言是"防止报文写错"的最后一道闸门 —— 字段名/格式错一个，服务端就会拒收或者判异常。
 * 全部数值口径来自 2026-09-14 的真实提交实测（该笔已判「有效」）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  buildRunBeginRequest,
  buildScoreDetailRequest,
  buildScoreRequest,
  toSubmitPoints,
  type RealSubmitContext,
} from '../../utils/mp/submitPayload.ts'
import {
  DEFAULT_DEVICE_PROFILE_ID,
  phoneInfoBeginOf,
  phoneInfoScoreOf,
  resolveDeviceProfile,
} from '../../utils/mp/deviceProfile.ts'
import type { MpMotionTelemetry, MpRunLine, MpSunrunTask } from '../../src/mp/types.ts'

/**
 * 🆕 issue #21：报文里的 `version` / `phoneInfo` 来自**设备画像**。
 * 本文件按**默认画像**断言（界面/存储不可用时就是它）——「写入哪个值」由 `deviceProfile.test.ts` 守。
 */
const profile = resolveDeviceProfile(DEFAULT_DEVICE_PROFILE_ID)

const line: MpRunLine = {
  pointId: 'sunrunLine-20210918000001',
  taskId: 'sunrunTaskPaper-20210917000004',
  pointName: '天目湖-西操场',
  pointList: [
    { latitude: '31.9', longitude: '119.1' },
    { latitude: '31.9001', longitude: '119.1001' },
  ],
}

const task: MpSunrunTask = {
  paperName: '天目湖阳光跑',
  taskId: 'sunrunTaskPaper-20210917000004',
  mileage: 3.2,
  fitDegree: 0.6,
  runPointList: [line],
}

const points = [
  { latitude: 31.9, longitude: 119.1 },
  { latitude: 31.9001, longitude: 119.1001 },
]

const makeContext = (overrides: Partial<RealSubmitContext> = {}): RealSubmitContext => ({
  snCode: 'TEST0001',
  schoolCode: '98765',
  task,
  line,
  km: 3.2,
  durationSeconds: 960,
  fitDegree: 1,
  points,
  token: 'TESTTOKEN',
  scantronId: 'sunrunId202609142335',
  startMs: new Date(2026, 8, 14, 21, 33, 43).getTime(),
  endMs: new Date(2026, 8, 14, 21, 49, 43).getTime(),
  ...overrides,
})

test('buildRunBeginRequest：paperId 取线路 taskId、lineId 取 pointId、faceBase64 留空、不带 token', () => {
  const req = buildRunBeginRequest({ line, runType: 0 })
  assert.deepEqual(req, {
    runType: 0,
    version: profile.wechatVersion,
    phoneInfo: phoneInfoBeginOf(profile),
    paperId: 'sunrunTaskPaper-20210917000004',
    lineId: 'sunrunLine-20210918000001',
    faceBase64: '',
  })
  assert.equal(Object.prototype.hasOwnProperty.call(req, 'token'), false, 'getRunBegin 不带 token（照源码）')
  assert.equal(req.phoneInfo, 'Xiaomi&23127PN0CC&Android 14', '三段式（画像派生，不是旧 Windows 串）')
})

test('buildRunBeginRequest：自由跑 runType=1 原样透传', () => {
  assert.equal(buildRunBeginRequest({ line, runType: 1 }).runType, 1)
})

/**
 * ⚠️ 2026-09-18 补（自由跑落地）：厂商源码在自由跑时**根本不取线路**
 * （`0==runType && (o=columnsLine[...])`），`paperId`/`lineId` 都是空串。
 * 所以 `line` 传 `null` 或干脆不传，都必须安全地给出空串 —— 这是自由跑能跑起来的前提。
 */
test('buildRunBeginRequest：自由跑不传线路 ⇒ paperId/lineId 都是空串（照厂商源码）', () => {
  const req = buildRunBeginRequest({ runType: 1 })
  assert.equal(req.runType, 1)
  assert.equal(req.paperId, '')
  assert.equal(req.lineId, '')
  // 传了线路也一样要清空（自由跑口径优先）
  const withLine = buildRunBeginRequest({ line, runType: 1 })
  assert.equal(withLine.paperId, '')
  assert.equal(withLine.lineId, '')
})

/**
 * ⚠️ 2026-09-22 新增（issue #12）：**服务端未下发线路的任务**（如"研途健行"，`runPointList` 为空）。
 *
 * 那时没有线路可取，但"总得有个任务号" —— 用任务自身的 `taskId` 显式兜底，`lineId` 必须为空串
 * （本机跑道的 pointId 是我们自己库里的键名，**不是**服务端线路标识）。
 * 依据：`MpRunLine.taskId` 与任务 `taskId` **实测同值**（`src/mp/models.ts` 字段注释、9-14 实测）。
 */
test('buildRunBeginRequest：无线路 + paperId ⇒ paperId 取任务号、lineId 为空串', () => {
  const req = buildRunBeginRequest({ line: null, paperId: 'sunrunTaskPaper-20210917000004', runType: 0 })
  assert.deepEqual(req, {
    runType: 0,
    version: profile.wechatVersion,
    phoneInfo: phoneInfoBeginOf(profile),
    paperId: 'sunrunTaskPaper-20210917000004',
    lineId: '',
    faceBase64: '',
  })
})

test('buildRunBeginRequest：有线路时 paperId **仍取线路 taskId**（兜底不得覆盖线路 —— 老路径零回归）', () => {
  const withBoth = buildRunBeginRequest({ line, paperId: 'another-paper', runType: 0 })
  assert.equal(withBoth.paperId, line.taskId, '有线路 ⇒ 线路优先，传入的 paperId 被忽略')
  assert.equal(withBoth.lineId, line.pointId)
  // 线路存在但自身没有 taskId ⇒ 仍是空串（逐字同旧实现 `line.taskId ?? ''`，不因传了 paperId 而变）
  const noTaskId = buildRunBeginRequest({ line: { ...line, taskId: undefined }, paperId: 'another-paper', runType: 0 })
  assert.equal(noTaskId.paperId, '')
})

test('buildRunBeginRequest：既无线路也无 paperId ⇒ 两个都空串（老行为，不抛错）', () => {
  const req = buildRunBeginRequest({ line: null, runType: 0 })
  assert.equal(req.paperId, '')
  assert.equal(req.lineId, '')
})

test('buildScoreRequest：无线路 + paperId ⇒ taskId 取任务号、路径点列为空、18 字段不变', () => {
  const ctx = makeContext({ line: null, paperId: 'sunrunTaskPaper-20210917000004' })
  const req = buildScoreRequest(ctx, { runType: 0 })
  assert.equal(req.runType, 0)
  assert.equal(req.taskId, 'sunrunTaskPaper-20210917000004', '没有线路时任务号必须兜底（否则成绩无从归属）')
  // ⚠️ 服务端未下发线路 ⇒ 我们**没有官方点列**可带：如实传空数组（不拿本机跑道坐标冒充服务端线路）
  assert.deepEqual(req.sunrunPathPointList, [])
  assert.deepEqual(Object.keys(req).sort(), Object.keys(buildScoreRequest(makeContext())).sort(), '仍是 18 字段')
  assert.equal(req.fitDegree, '1.00')
})

test('buildScoreRequest：有线路时 taskId 仍取自线路（传入的 paperId 被忽略 —— 零回归）', () => {
  const req = buildScoreRequest(makeContext({ paperId: 'another-paper' }))
  assert.equal(req.taskId, line.taskId)
  assert.deepEqual(req.sunrunPathPointList, line.pointList)
})

test('buildScoreRequest：自由跑 line=null ⇒ taskId 空串、路径点列为空数组（厂商口径）', () => {
  const ctx = makeContext()
  const req = buildScoreRequest({ ...ctx, line: null, task: null }, { runType: 1 })
  assert.equal(req.runType, 1)
  assert.equal(req.taskId, '')
  assert.deepEqual(req.sunrunPathPointList, [])
})

test('buildScoreRequest：18 字段齐全且格式正确', () => {
  const req = buildScoreRequest(makeContext())
  assert.deepEqual(Object.keys(req).sort(), [
    'avgSpeed',
    'endTime',
    'evaluateDate',
    'fitDegree',
    'flag',
    'km',
    'phoneInfo',
    'runType',
    'scantronId',
    'schoolCode',
    'startTime',
    'steps',
    'stuNumber',
    'sunrunPathPointList',
    'taskId',
    'token',
    'usedTime',
    'version',
  ])
  assert.equal(req.km, '3.20') // 两位小数
  assert.equal(req.usedTime, '00:16:00') // HH:mm:ss
  assert.equal(req.fitDegree, '1.00') // 0~1 两位小数
  assert.equal(req.avgSpeed, `5'00"`) // M'SS"
  assert.equal(req.steps, '') // 实测真包恒空串
  assert.equal(req.flag, '1')
  assert.equal(req.runType, 0)
  assert.equal(req.taskId, 'sunrunTaskPaper-20210917000004')
  assert.deepEqual(req.sunrunPathPointList, line.pointList, '官方线路点列原样带上')
  assert.equal(req.token, 'TESTTOKEN', '请求体里也带一份 token')
  assert.equal(req.phoneInfo, phoneInfoScoreOf(profile), 'v74 起与 getRunBegin 同三段式')
  assert.equal(req.phoneInfo, 'Xiaomi&23127PN0CC&Android 14')
  assert.equal(req.version, profile.wechatVersion)
  assert.equal(req.evaluateDate, '2026-09-14')
  assert.equal(req.startTime, '21:33:43')
  assert.equal(req.endTime, '21:49:43')
  assert.equal(req.scantronId, 'sunrunId202609142335')
  assert.equal(req.stuNumber, 'TEST0001')
  assert.equal(req.schoolCode, '98765')
})

test('buildScoreRequest：拟合度按两位小数提交（0.976 → "0.98"）', () => {
  assert.equal(buildScoreRequest(makeContext({ fitDegree: 0.976 })).fitDegree, '0.98')
})

// ---------- B 轮（2026-09-17）：成绩报文统一为单一构造出口 ----------

test('buildScoreRequest：默认是阳光跑（runType=0），taskId/路径点列都取自线路 —— 与旧行为逐字一致', () => {
  const req = buildScoreRequest(makeContext())
  assert.equal(req.runType, 0)
  assert.equal(req.taskId, line.taskId)
  assert.deepEqual(req.sunrunPathPointList, line.pointList)
  assert.equal(req.steps, '', '真包 steps 恒为空串')
  assert.equal(req.flag, '1')
})

test('buildScoreRequest：自由跑（runType=1）不带任务号、路径点列为空数组（真包口径）', () => {
  const req = buildScoreRequest(makeContext(), { runType: 1 })
  assert.equal(req.runType, 1)
  assert.equal(req.taskId, '', '自由跑不带 taskId')
  assert.deepEqual(req.sunrunPathPointList, [], '自由跑路径点列为 []')
  // 其余口径不受 runType 影响
  assert.equal(req.steps, '')
  assert.equal(req.flag, '1')
  assert.equal(req.km, '3.20')
})

test('buildScoreRequest：同一 context 两种 runType 的键集合完全相同（18 字段口径不因 runType 变化）', () => {
  const sun = buildScoreRequest(makeContext())
  const free = buildScoreRequest(makeContext(), { runType: 1 })
  assert.deepEqual(Object.keys(free).sort(), Object.keys(sun).sort())
  assert.equal(Object.keys(sun).length, 18, '实测真包就是 18 个字段')
})

test('buildScoreRequest：纯函数 —— 同参数两次调用结果一致（演示预览与实发同源的前提）', () => {
  const a = buildScoreRequest(makeContext())
  const b = buildScoreRequest(makeContext())
  assert.deepEqual(a, b)
})

test('buildScoreDetailRequest：v74 字段齐全，且每个点带完整 time / timestamp / accuracy', () => {
  const ctx = makeContext()
  const req = buildScoreDetailRequest(ctx)
  // 依据：v74 `uploadRunDetail` 发送 pointList/motionTelemetry/runType/forceStop/stopReason/offsiteDistance/scantronId/token
  assert.deepEqual(Object.keys(req).sort(), [
    'forceStop',
    'motionTelemetry',
    'offsiteDistance',
    'pointList',
    'runType',
    'scantronId',
    'stopReason',
    'token',
  ])
  assert.equal(req.motionTelemetry?.algoVersion, 'v3_obs', '缺省按 v74 v3_obs 仿真生成遥测')
  assert.equal(req.motionTelemetry?.runType, '0')
  assert.equal(req.motionTelemetry?.deviceBrand, profile.brand)
  assert.equal(req.motionTelemetry?.deviceModel, profile.model)
  assert.equal(req.motionTelemetry?.deviceSystem, profile.system)
  assert.equal(req.motionTelemetry?.wxVersion, profile.wechatVersion)
  assert.equal(req.motionTelemetry?.durationSec, 960)
  assert.equal(req.motionTelemetry?.observedLabel, 'normal')
  assert.ok((req.motionTelemetry?.segments.length ?? 0) > 0)
  assert.equal(req.runType, '0')
  assert.equal(req.forceStop, '0')
  assert.equal(req.stopReason, '')
  assert.equal(req.offsiteDistance, 0)
  assert.equal(req.scantronId, 'sunrunId202609142335')
  assert.equal(req.token, 'TESTTOKEN')
  assert.equal(req.pointList.length, points.length)
  // v74 官方 getCurrentTime() 是完整本地日期时间（不是 HH:mm:ss）；缺 time 仍会被服务端判 GPS 为空。
  for (const p of req.pointList) {
    assert.match(p.time, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/, `点的时间格式不对：${p.time}`)
    assert.equal(typeof p.timestamp, 'number')
    assert.ok(typeof p.accuracy === 'number' && p.accuracy >= 5 && p.accuracy <= 30, `accuracy 应在 5~30m：${p.accuracy}`)
  }
  assert.equal(req.pointList[0]!.latitude, points[0]!.latitude)
  assert.equal(req.pointList[0]!.time, '2026-09-14 21:33:43', '首点=起跑时刻（v74 完整日期时间）')
  assert.equal(req.pointList[req.pointList.length - 1]!.time, '2026-09-14 21:49:43', '末点=结束时刻（durationSeconds=960）')
  assert.equal(req.pointList[0]!.timestamp, ctx.startMs)
  assert.equal(req.pointList[req.pointList.length - 1]!.timestamp, ctx.startMs + 960_000)
})

test('buildScoreDetailRequest：runType / motionTelemetry / 离场强停字段可透传', () => {
  const telemetry = { algoVersion: 'v3_obs' } as unknown as MpMotionTelemetry
  const req = buildScoreDetailRequest(makeContext(), {
    runType: 1,
    motionTelemetry: telemetry,
    forceStop: true,
    stopReason: '离场超限',
    offsiteDistance: 123.4,
  })
  assert.equal(req.runType, '1')
  assert.equal(req.motionTelemetry, telemetry)
  assert.equal(req.forceStop, '1')
  assert.equal(req.stopReason, '离场超限')
  assert.equal(req.offsiteDistance, 123.4)
  assert.equal(
    buildScoreDetailRequest(makeContext(), { motionTelemetry: null }).motionTelemetry,
    null,
    '显式 null 保留官方无分析器/对照实验口径',
  )
  const withGivenAccuracy = buildScoreDetailRequest(
    makeContext({ points: [{ ...points[0]!, accuracy: 12.3 }, points[1]!] }),
  )
  assert.equal(withGivenAccuracy.pointList[0]!.accuracy, 12.3, '源点自带 accuracy 时原样保留')
})

test('buildScoreDetailRequest：源点自带合法 v74 time/timestamp 时保留其非均匀时间戳，并用于遥测分桶', () => {
  const start = new Date(2026, 11, 19, 19, 13, 37).getTime()
  const startTime = '2026-12-19 19:13:37'
  const t1 = '2026-12-19 19:13:38'
  const t2 = '2026-12-19 19:13:40'
  const t3 = '2026-12-19 19:13:43'
  const t4 = '2026-12-19 19:13:47'
  const t5 = '2026-12-19 19:13:52'
  const t6 = '2026-12-19 19:13:58'
  const t7 = '2026-12-19 19:14:05'
  const rich = [
    { latitude: 31.9, longitude: 119.1, time: startTime, timestamp: start },
    { latitude: 31.90002, longitude: 119.1, time: t1, timestamp: start + 1043 },
    { latitude: 31.90004, longitude: 119.1, time: t2, timestamp: start + 3217 },
    { latitude: 31.90006, longitude: 119.1, time: t3, timestamp: start + 6004 },
    { latitude: 31.90008, longitude: 119.1, time: t4, timestamp: start + 10005 },
    { latitude: 31.90010, longitude: 119.1, time: t5, timestamp: start + 15008 },
    { latitude: 31.90012, longitude: 119.1, time: t6, timestamp: start + 21006 },
    { latitude: 31.90014, longitude: 119.1, time: t7, timestamp: start + 28000 },
  ]
  const req = buildScoreDetailRequest(makeContext({ startMs: start, endMs: start + 28000, durationSeconds: 28, points: rich, km: 0.02 }))
  assert.equal(req.pointList[1]!.timestamp, start + 1043)
  assert.equal(req.pointList[1]!.time, t1)
  assert.equal(req.pointList.at(-1)!.timestamp, start + 28000)
  const segTimes = req.motionTelemetry?.segments.map((seg) => seg.ts) ?? []
  assert.equal(segTimes.length, 3)
  assert.equal(segTimes[0], start)
  assert.ok(segTimes[1]! >= start + 10000 && segTimes[1]! <= start + 10070)
  assert.ok(segTimes[2]! > segTimes[1]! && segTimes[2]! < start + 28000)
})

test('buildScoreRequest：v74 离场强停才追加 3 字段，正常跑仍 18 字段', () => {
  const normal = buildScoreRequest(makeContext())
  assert.equal('forceStop' in normal, false)
  const forced = buildScoreRequest(makeContext(), { forceStop: true, stopReason: '离场超限', offsiteDistance: 123.4 })
  assert.equal(forced.forceStop, '1')
  assert.equal(forced.stopReason, '离场超限')
  assert.equal(forced.offsiteDistance, 123.4)
  assert.equal(Object.keys(forced).length, 21)
})

test('toSubmitPoints：字符串坐标转数字（接口习惯 6 位小数）', () => {
  const converted = toSubmitPoints([
    { latitude: '31.900000', longitude: '119.100000' },
    { latitude: 31.5, longitude: 119 }, // 数字也接受
  ])
  assert.deepEqual(converted, [
    { latitude: 31.9, longitude: 119.1 },
    { latitude: 31.5, longitude: 119 },
  ])
})
