/**
 * 「配速滑杆 + 记住上次几分配」纯逻辑测试（2026-12-06 用户口径）
 *
 * 用户原话：「对于配速相关的设定我们更改为一个拖动条来进行用户选取。
 * 用户拖动的时候，例如是 5：XX，则在记忆中记录 5 分配，下一次任务时，自动选取 5 分配周围的，
 * 也就是 5XX 随机初始值。假如记忆中的数值为超过或者是小于相关新预设区间，那么就取中点」。
 *
 * 定稿口径（问答确认过）：
 *   · 滑杆两端 = **本次任务允许区间**（算不出区间 ⇒ 固定 4'00"~10'00"）；
 *   · **拖到哪就是哪**（结算不再抽签）；点开没拖 ⇒ 用生成的初始值；
 *   · 记忆粒度 = **整分钟桶**（`5'23"` ⇒ 桶 `5'00"~5'59"`），下次在**桶 ∩ 区间**里随机取一个；
 *   · 桶与区间**完全不相交** ⇒ 取区间中点；记忆**只在用户拖动时**写。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  PACE_FALLBACK_HI,
  PACE_FALLBACK_LO,
  PACE_MEMORY_BUCKET_SEC,
  clampPaceToBounds,
  paceMemoryBucketStart,
  paceSliderBounds,
  parseStoredPaceMemoryOrNull,
  pickInitialPace,
  rerollPaceInBucket,
} from '../../utils/mp/pacePick.ts'

/** 南航演示任务换算出来的区间（3.2 km、10~25 分钟 ⇒ 约 187~469 秒/公里） */
const WIN = { lo: 300, hi: 420 } as const
/** 一个窄区间：只允许 5'30"~5'45" */
const NARROW = { lo: 330, hi: 345 } as const
/** 算不出区间（任务两个窗都没下发）*/
const NONE = { lo: 0, hi: Number.POSITIVE_INFINITY } as const

test('滑杆两端 = 任务区间取整（用 ceil/floor 把两端收进整数秒）', () => {
  assert.deepEqual(paceSliderBounds({ lo: 187.4, hi: 468.9 }), { min: 188, max: 468, bounded: true })
})

test('算不出区间（0~Infinity / 反向）⇒ 退回固定 4\'00"~10\'00"，并标明 bounded=false', () => {
  for (const w of [NONE, { lo: 420, hi: 300 }, { lo: Number.NaN, hi: 400 }]) {
    assert.deepEqual(paceSliderBounds(w), { min: PACE_FALLBACK_LO, max: PACE_FALLBACK_HI, bounded: false })
  }
})

test('区间窄到只有一个整数点 ⇒ 两端相同（滑杆退化成一点，如实不假装可选）', () => {
  const b = paceSliderBounds({ lo: 300.2, hi: 300.7 })
  assert.equal(b.min, b.max)
  assert.equal(b.bounded, true)
})

test('记忆值解析：坏数据一律当"没记过"（不猜、不修）', () => {
  assert.equal(parseStoredPaceMemoryOrNull(null), null)
  assert.equal(parseStoredPaceMemoryOrNull(''), null)
  assert.equal(parseStoredPaceMemoryOrNull('abc'), null)
  assert.equal(parseStoredPaceMemoryOrNull('NaN'), null)
  assert.equal(parseStoredPaceMemoryOrNull('-5'), null)
  assert.equal(parseStoredPaceMemoryOrNull('99999'), null)
  assert.equal(parseStoredPaceMemoryOrNull('323.6'), 324)
})

test('整分钟桶：5\'23" 与 5\'59" 同桶，6\'00" 进下一桶', () => {
  assert.equal(paceMemoryBucketStart(323), 300)
  assert.equal(paceMemoryBucketStart(359), 300)
  assert.equal(paceMemoryBucketStart(360), 360)
  assert.equal(PACE_MEMORY_BUCKET_SEC, 60)
})

test('没记忆值 ⇒ 默认 6\'00"；它在区间内就原样用', () => {
  const pick = pickInitialPace({ rememberedSec: null, window: { lo: 240, hi: 600 }, rng: () => 0.5 })
  assert.equal(pick.paceSecPerKm, 360)
  assert.equal(pick.clampedToMid, false)
  assert.equal(pick.note, '')
})

test('没记忆值且默认值不在区间内 ⇒ 取中点（同一条越界口径）', () => {
  /** 区间 5'00"~7'00"，默认 6'00"=360 在里面 ⇒ 不取中点 */
  const inside = pickInitialPace({ rememberedSec: null, window: { lo: 300, hi: 420 }, rng: () => 0 })
  assert.equal(inside.paceSecPerKm, 360)
  /** 区间 7'00"~8'00"，默认 6'00" 太快 ⇒ 取中点 7'30" */
  const outside = pickInitialPace({ rememberedSec: null, window: { lo: 420, hi: 480 }, rng: () => 0 })
  assert.equal(outside.paceSecPerKm, 450)
  assert.equal(outside.clampedToMid, true)
  assert.match(outside.note, /取中点/)
})

test('🔴 记忆值在区间内 ⊂ 桶内随机：结果落在「桶 ∩ 区间」，且能抽出多种值', () => {
  const win = { lo: 300, hi: 420 }
  const seen = new Set<number>()
  for (let i = 0; i < 60; i++) {
    const pick = pickInitialPace({ rememberedSec: 323, window: win, rng: () => i / 60 })
    assert.ok(pick.paceSecPerKm >= 300 && pick.paceSecPerKm <= 359, `抽出 ${pick.paceSecPerKm} 越出桶 5'00"~5'59"`)
    assert.equal(pick.clampedToMid, false)
    seen.add(pick.paceSecPerKm)
  }
  assert.ok(seen.size >= 30, `60 次只抽出 ${seen.size} 种初始值，随机性不足（用户要的是「5XX 随机初始值」）`)
})

test('🔴 桶与区间部分相交 ⇒ 取交集随机（不是取中点、也不是越界）', () => {
  /** 记忆 5'10"（桶 5'00"~5'59"），新区间只允许 5'30"~5'45" ⇒ 交集就是区间本身 */
  for (let i = 0; i < 30; i++) {
    const pick = pickInitialPace({ rememberedSec: 310, window: NARROW, rng: () => i / 30 })
    assert.ok(pick.paceSecPerKm >= NARROW.lo && pick.paceSecPerKm <= NARROW.hi, `抽出 ${pick.paceSecPerKm} 越出窄区间`)
    assert.equal(pick.clampedToMid, false, '桶与区间有交集 ⇒ 不该判越界')
  }
})

test('🔴 桶与区间完全不相交 ⇒ 取区间中点（用户口径「取中点」）', () => {
  /** 记忆 5'23"，新区间 7'00"~8'00" ⇒ 完全不相交 ⇒ 中点 7'30" */
  const pick = pickInitialPace({ rememberedSec: 323, window: { lo: 420, hi: 480 }, rng: () => 0.9 })
  assert.equal(pick.paceSecPerKm, 450)
  assert.equal(pick.clampedToMid, true)
  assert.match(pick.note, /超出本次允许区间/)
  /** 反方向：记忆 9 分配，新区间 5'00"~5'30" ⇒ 同样取中点 5'15" */
  const fast = pickInitialPace({ rememberedSec: 545, window: { lo: 300, hi: 330 }, rng: () => 0 })
  assert.equal(fast.paceSecPerKm, 315)
  assert.equal(fast.clampedToMid, true)
})

test('同一个 rng ⇒ 同一个初始值（可复现，便于排查"怎么每次都不一样"）', () => {
  const a = pickInitialPace({ rememberedSec: 323, window: WIN, rng: () => 0.42 })
  const b = pickInitialPace({ rememberedSec: 323, window: WIN, rng: () => 0.42 })
  assert.equal(a.paceSecPerKm, b.paceSecPerKm)
  /** rng 为 1 时也不许越界（区间右端是闭的） */
  const top = pickInitialPace({ rememberedSec: 323, window: WIN, rng: () => 1 })
  assert.ok(top.paceSecPerKm <= WIN.hi)
})

test('「换一个」只在当前值的整分钟桶内挪动（不会跑到另一个「几分配」）', () => {
  const seen = new Set<number>()
  for (let i = 0; i < 40; i++) {
    const pace = rerollPaceInBucket({ currentSec: 323, window: WIN, rng: () => i / 40 })
    assert.ok(pace >= 300 && pace <= 359, `换一个抽出 ${pace} 跑出 5 分配`)
    seen.add(pace)
  }
  assert.ok(seen.size >= 20, `40 次只抽出 ${seen.size} 种，换一个没有效果`)
})

test('「换一个」在桶被区间切掉一半时仍不越界（结果始终落在区间内）', () => {
  for (let i = 0; i < 20; i++) {
    const pace = rerollPaceInBucket({ currentSec: 340, window: NARROW, rng: () => i / 20 })
    assert.ok(pace >= NARROW.lo && pace <= NARROW.hi, `抽出 ${pace} 越出 ${NARROW.lo}~${NARROW.hi}`)
  }
})

test('clampPaceToBounds：界面唯一的归一化入口 —— 夹紧并取整，坏值给中点', () => {
  assert.equal(clampPaceToBounds(500, WIN), 420)
  assert.equal(clampPaceToBounds(100, WIN), 300)
  assert.equal(clampPaceToBounds(361.6, WIN), 362)
  assert.equal(clampPaceToBounds(Number.NaN, WIN), 360)
  /** 没有区间时夹到固定范围，而不是返回 NaN */
  assert.equal(clampPaceToBounds(9999, NONE), PACE_FALLBACK_HI)
})
