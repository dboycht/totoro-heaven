/**
 * 设备画像（issue #21）—— 上报口径的唯一来源
 *
 * 守两件事：
 *   ① **三处字符串的拼接口径**（`getRunBegin` 三段式 / v74 `sunRunExercises` 三段式 / 早操签到 `VX:` 形态）；
 *   ② **画像本身不能自相矛盾**（UA 里的 `MicroMessenger/x.y.z` 必须等于 `wechatVersion`、
 *      `MiniProgramEnv/<平台>` 与 `platform` 一致、机型 + Build 号成对、绝不出现
 *      `google` / `mumu` / `virtual` 这类**会被厂商风控点名**的品牌/机型 —— 见
 *      `_mp-analyze/深挖/C-风控与人脸.md` §3 的 `checkStartRun()`）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_DEVICE_PROFILE_ID,
  DEVICE_PROFILES,
  MP_DEVICE_HEADER,
  getActiveDeviceProfile,
  getActiveDeviceProfileId,
  isKnownDeviceProfileId,
  phoneInfoBeginOf,
  phoneInfoMornSignOf,
  phoneInfoScoreOf,
  resolveDeviceProfile,
  setActiveDeviceProfileId,
} from '../../utils/mp/deviceProfile.ts'

test('画像表：id 唯一、默认画像存在、至少覆盖 Android/iOS/Windows 三种平台', () => {
  const ids = DEVICE_PROFILES.map((p) => p.id)
  assert.deepEqual(new Set(ids).size, ids.length, `画像 id 有重复：${ids.join(', ')}`)
  assert.ok(ids.includes(DEFAULT_DEVICE_PROFILE_ID), `默认画像 ${DEFAULT_DEVICE_PROFILE_ID} 不在表里`)
  const platforms = new Set(DEVICE_PROFILES.map((p) => p.platform))
  for (const p of ['android', 'ios', 'windows'] as const) {
    assert.ok(platforms.has(p), `缺少 ${p} 平台画像（用户要求"不止小米，可选多种机型"）`)
  }
  // 用户明确要求"不止有小米，用户可以选择多种机型"（2026-11-30 又要求"添加多一些手机型号"）
  const android = DEVICE_PROFILES.filter((p) => p.platform === 'android')
  const ios = DEVICE_PROFILES.filter((p) => p.platform === 'ios')
  assert.ok(android.length >= 12, `Android 画像只有 ${android.length} 个（至少 12 个才叫"多一些机型"）`)
  assert.ok(new Set(android.map((p) => p.brand)).size >= 8, 'Android 画像的品牌太单一')
  assert.ok(ios.length >= 4, `iOS 画像只有 ${ios.length} 个（至少 4 个）`)
})

test('画像表：UA 与 version 必须对得上，平台标识必须与 platform 一致', () => {
  for (const p of DEVICE_PROFILES) {
    assert.match(p.ua, new RegExp(`MicroMessenger/${p.wechatVersion.replace(/\./g, '\\.')}`), `${p.id}：UA 里的 MicroMessenger 版本必须等于 wechatVersion（${p.wechatVersion}）`)
    const env = p.platform === 'android' ? 'MiniProgramEnv/android' : p.platform === 'ios' ? 'MiniProgramEnv/iOS' : 'MiniProgramEnv/Windows'
    assert.ok(p.ua.includes(env), `${p.id}：UA 缺少 ${env}`)
    assert.ok(p.ua.includes('MicroMessenger/'), `${p.id}：UA 必须带 MicroMessenger 标识（微信生态识别用）`)
  }
})

test('画像表：绝不出现会被厂商风控点名的品牌/机型（google / mumu / virtual）', () => {
  // 依据：`checkStartRun()` 里 `model.includes('mumu'|'virtual') || brand.includes('google')`
  //   ⇒ 弹「设备环境异常，疑似使用作弊软件！」（`_mp-analyze/深挖/C-风控与人脸.md` §3）
  for (const p of DEVICE_PROFILES) {
    const hay = `${p.brand} ${p.model} ${p.ua}`.toLowerCase()
    for (const bad of ['google', 'mumu', 'virtual']) {
      assert.equal(hay.includes(bad), false, `${p.id}：出现了会被点名的 ${bad}`)
    }
  }
})

test('三处 phoneInfo 拼接口径：三段式 / 三段式 / 签到 VX 形态（v74 起成绩也发三段式）', () => {
  const p = resolveDeviceProfile('android-xiaomi-14')
  assert.equal(phoneInfoBeginOf(p), 'Xiaomi&23127PN0CC&Android 14')
  assert.equal(phoneInfoScoreOf(p), 'Xiaomi&23127PN0CC&Android 14', 'v74 主跑步页 sunRunExercises 改为三段式')
  assert.equal(phoneInfoMornSignOf(p), 'Xiaomi/23127PN0CC/Android 14 VX:8.0.50')
  // Windows 真包口径：9-14 那笔被判「有效」的提交长这样，留作对照
  const win = resolveDeviceProfile('windows-pc-wechat')
  assert.equal(phoneInfoBeginOf(win), 'microsoft&microsoft&Windows 11 x64')
  assert.equal(phoneInfoScoreOf(win), 'microsoft&microsoft&Windows 11 x64')
  assert.equal(phoneInfoMornSignOf(win), 'microsoft/microsoft/Windows 11 x64 VX:4.1.12.55')
})

test('resolveDeviceProfile：未知/空 id 一律回落默认（坏配置绝不能挡住提交）', () => {
  assert.equal(resolveDeviceProfile('no-such-profile').id, DEFAULT_DEVICE_PROFILE_ID)
  assert.equal(resolveDeviceProfile('').id, DEFAULT_DEVICE_PROFILE_ID)
  assert.equal(resolveDeviceProfile(undefined).id, DEFAULT_DEVICE_PROFILE_ID)
  assert.equal(resolveDeviceProfile(null).id, DEFAULT_DEVICE_PROFILE_ID)
  assert.equal(resolveDeviceProfile('  android-huawei-p40pro  ').id, 'android-huawei-p40pro', '去空白后应命中')
})

test('客户端当前画像：可设置、非法值回落默认（幂等）', () => {
  const before = getActiveDeviceProfileId()
  try {
    setActiveDeviceProfileId('ios-iphone-13')
    assert.equal(getActiveDeviceProfileId(), 'ios-iphone-13')
    assert.equal(getActiveDeviceProfile().model, 'iPhone 13')
    setActiveDeviceProfileId('nope')
    assert.equal(getActiveDeviceProfileId(), DEFAULT_DEVICE_PROFILE_ID)
  } finally {
    setActiveDeviceProfileId(before)
  }
})

/**
 * 🆕 2026-11-30（用户口径）：没设置过设备画像时，工作台要弹一次提示。
 * 判据 = "存储里有没有一个**画像表里存在**的 id"（不是"有没有默认值"）。
 */
test('isKnownDeviceProfileId：只有表里真实存在的 id 才算"选过"（空/坏值/下线 id 一律 false）', () => {
  assert.equal(isKnownDeviceProfileId('android-xiaomi-14'), true)
  assert.equal(isKnownDeviceProfileId(' ios-iphone-13 '), true, '两端空白应忽略')
  for (const bad of ['', '   ', 'no-such-profile', null, undefined, 0, 'FLAT']) {
    assert.equal(isKnownDeviceProfileId(bad as unknown), false, `${JSON.stringify(bad)} 不应算"选过"`)
  }
})

test('请求头常量：`x-mp-device`（代理据此决定上游 UA）', () => {
  assert.equal(MP_DEVICE_HEADER, 'x-mp-device')
})
