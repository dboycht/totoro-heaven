import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildRealisticTrack } from '../../utils/mp/realisticTrack.ts'
import { buildScoreDetailRequest } from '../../utils/mp/submitPayload.ts'

function loopRoute() {
  const centerLat = 31.373
  const centerLng = 119.4805
  const radiusM = 35
  const radiusLat = radiusM / 111320
  const points: { latitude: number; longitude: number }[] = []
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2
    points.push({
      latitude: centerLat + radiusLat * Math.cos(a),
      longitude: centerLng + (radiusLat * Math.sin(a)) / Math.cos((centerLat * Math.PI) / 180),
    })
  }
  return points
}

const startMs = new Date(2026, 11, 19, 19, 13, 37).getTime()

test('realisticTrack：固定种子可复现，完整 v74 点字段 + 非均匀毫秒时间戳', () => {
  const opts = { route: loopRoute(), targetMeters: 1000, durationSeconds: 380, startMs, seed: 20261219 }
  const a = buildRealisticTrack(opts)
  const b = buildRealisticTrack(opts)
  assert.deepEqual(a, b)
  assert.ok(a.points.length > 250)
  assert.equal(a.points[0]!.timestamp, startMs)
  assert.equal(a.points.at(-1)!.timestamp, startMs + 380 * 1000)
  assert.equal(a.points[0]!.time, '2026-12-19 19:13:37')
  assert.equal(a.points.at(-1)!.time, '2026-12-19 19:19:57')
  for (const p of a.points) {
    assert.match(p.time, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
    assert.equal(typeof p.timestamp, 'number')
  }
  const intervals = a.points.slice(1).map((p, i) => (p.timestamp - a.points[i]!.timestamp) / 1000)
  assert.ok(Math.min(...intervals.slice(0, -1)) >= 0.85, '除末段对齐外，采样间隔应 ≥0.85s')
  assert.ok(Math.min(...intervals) >= 0.05, '末段对齐允许短尾，但不得出现 0 秒')
  assert.ok(Math.max(...intervals) > 1.05, '采样间隔不能全部等于 1 秒')
  assert.ok(intervals.some((x) => x < 1), '应有小于 1 秒的正常采样')
  assert.ok(a.totalMeters > 950 && a.totalMeters < 1060, `实测长度 ${a.totalMeters} 应贴近 1000m`)
  assert.ok(Number(a.fitDegree) >= 0.85, `拟合度 ${a.fitDegree} 应保持在高位`)
})

test('realisticTrack：不同种子产生不同轨迹（每场不是复用同一串坐标）', () => {
  const route = loopRoute()
  const a = buildRealisticTrack({ route, targetMeters: 1000, durationSeconds: 380, startMs, seed: 1 })
  const b = buildRealisticTrack({ route, targetMeters: 1000, durationSeconds: 380, startMs, seed: 2 })
  assert.notDeepEqual(a.points.slice(0, 30), b.points.slice(0, 30))
})

test('realisticTrack × buildScoreDetailRequest：高保真点列原样进入 v74 明细，遥测按点时间分桶', () => {
  const route = loopRoute()
  const track = buildRealisticTrack({ route, targetMeters: 1000, durationSeconds: 380, startMs, seed: 987654 })
  const req = buildScoreDetailRequest({
    snCode: 'TEST', schoolCode: 'TEST', task: null,
    line: { pointId: 'line-1', taskId: 'task-1', pointName: 'test-loop', pointList: route },
    km: 1, durationSeconds: 380, fitDegree: Number(track.fitDegree),
    points: track.points, token: 'token', scantronId: 'scantron', startMs, endMs: startMs + 380_000,
    deviceProfileId: 'android-xiaomi-14',
  })
  assert.equal(req.pointList.length, track.points.length)
  assert.equal(req.pointList[0]!.timestamp, startMs)
  assert.equal(req.pointList.at(-1)!.timestamp, startMs + 380_000)
  for (let i = 0; i < req.pointList.length; i++) {
    assert.equal(req.pointList[i]!.timestamp, track.points[i]!.timestamp, '应保留非均匀时间戳')
    assert.equal(req.pointList[i]!.time, track.points[i]!.time)
    assert.match(req.pointList[i]!.time, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
    assert.ok(req.pointList[i]!.accuracy! >= 5 && req.pointList[i]!.accuracy! <= 30)
  }
  const telemetry = req.motionTelemetry!
  assert.equal(telemetry.segments[0]!.ts, startMs)
  assert.ok(telemetry.segments.every((seg) => seg.tg === 'NORMAL_RUN_MOTION'))
  assert.ok(Math.abs(telemetry.gpsActiveDistM - 1000) < 0.1)
  assert.ok(Math.abs(telemetry.segments.reduce((sum, seg) => sum + seg.gd, 0) - telemetry.gpsActiveDistM) < 0.05)
})
