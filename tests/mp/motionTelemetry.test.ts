import { test } from 'node:test'
import assert from 'node:assert/strict'
import { simulateMotionTelemetry } from '../../utils/mp/motionTelemetry.ts'
import { resolveDeviceProfile } from '../../utils/mp/deviceProfile.ts'
import type { MpMotionTelemetry } from '../../src/mp/types.ts'

const profile = resolveDeviceProfile('android-xiaomi-14')
const startMs = new Date(2026, 11, 18, 21, 46, 36).getTime()
const base = {
  km: 3.23,
  durationSeconds: 942,
  runType: 0 as const,
  startMs,
  profile,
}

test('simulateMotionTelemetry：v74 v3_obs 字段齐全且与输入/设备画像一致', () => {
  const t: MpMotionTelemetry = simulateMotionTelemetry(base)
  assert.equal(t.algoVersion, 'v3_obs')
  assert.equal(t.runType, '0')
  assert.equal(t.sensorStatus, 'ok')
  assert.equal(t.accAvailable, true)
  assert.equal(t.gyroAvailable, true)
  assert.equal(t.deviceBrand, profile.brand)
  assert.equal(t.deviceModel, profile.model)
  assert.equal(t.deviceSystem, profile.system)
  assert.equal(t.wxVersion, profile.wechatVersion)
  assert.equal(t.durationSec, 942)
  assert.equal(t.activeSensorSec, 942)
  assert.equal(t.throttledSec, 0)
  assert.equal(t.pausedSec, 0)
  assert.equal(t.validSensorPct, 100)
  assert.equal(t.observedRiskScore, 0)
  assert.equal(t.observedLabel, 'normal')
  assert.deepEqual(t.observedTags, [])
  assert.ok(t.totalAccPoints > 0)
  assert.ok(t.totalGyroPoints > 0)
  assert.ok(t.avgAccHz > 10 && t.avgAccHz < 25)
  assert.ok(t.avgGyroHz > 10 && t.avgGyroHz < 25)
  assert.ok(t.estimatedSteps > 0)
  assert.ok(t.segments.length > 0 && t.segments.length <= 180)
})

test('simulateMotionTelemetry：segments 与 summary 自洽，且是 NORMAL_RUN_MOTION', () => {
  const t = simulateMotionTelemetry(base)
  const sumDt = t.segments.reduce((a, s) => a + s.dt, 0)
  const sumGd = t.segments.reduce((a, s) => a + s.gd, 0)
  const sumSp = t.segments.reduce((a, s) => a + s.sp, 0)
  const sumAc = t.segments.reduce((a, s) => a + s.ac, 0)
  const sumGc = t.segments.reduce((a, s) => a + s.gc, 0)
  assert.ok(Math.abs(sumDt - 942) < 0.01, `dt 合计 ${sumDt}`)
  assert.ok(Math.abs(sumGd - 3230) < 0.05, `gd 合计 ${sumGd}`)
  assert.equal(sumSp, t.estimatedSteps)
  assert.equal(sumAc, t.totalAccPoints)
  assert.equal(sumGc, t.totalGyroPoints)
  assert.ok(Math.abs(t.gpsActiveDistM - 3230) < 0.05)
  assert.ok(Math.abs(t.gpsAvgSpeedKmh - 12.34) < 0.1, `gpsAvgSpeedKmh=${t.gpsAvgSpeedKmh}`)
  assert.ok(t.gpsMaxSpeedKmh >= t.gpsAvgSpeedKmh)
  assert.ok(t.stepStrideM > 0)
  for (const s of t.segments) {
    assert.equal(s.st, 'active')
    assert.equal(s.fg, 1)
    assert.equal(s.tg, 'NORMAL_RUN_MOTION')
    assert.ok(s.hz >= 2 && s.hz <= 4)
    assert.ok(s.ar >= 0.2)
    assert.ok(s.dt > 0)
  }
  assert.equal(t.segments[0]!.ts, startMs)
})

test('simulateMotionTelemetry：runType=1 原样成为 "1"；同输入确定性一致', () => {
  const a = simulateMotionTelemetry({ ...base, runType: 1 })
  const b = simulateMotionTelemetry({ ...base, runType: 1 })
  assert.equal(a.runType, '1')
  assert.deepEqual(a, b)
  const otherSeed = simulateMotionTelemetry({ ...base, seed: 12345 })
  assert.notDeepEqual(otherSeed.segments.slice(0, 2), a.segments.slice(0, 2))
})
