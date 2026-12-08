/**
 * 用户数据目录与 `store.json` 的磁盘实现（2026-12-08 用户拍板「数据存用户数据目录」）
 *
 * 判据（可执行）：
 *   ① 路径按平台惯例（本机 mac：`~/Library/Application Support/totoro-heaven`），**只有一个出口**；
 *   ② 目录/文件自动创建，`store.json` 权限 0600（含 token）；
 *   ③ 写入是原子的：先 `.bak`，再临时文件 + rename；写完没有残留 `.tmp`；
 *   ④ 并发写穿不丢键（单写者串行）；
 *   ⑤ 坏文件不抛（空库），`storeExists()` 只认非空文件。
 *
 * ⚠️ 用 `TOTORO_HEAVEN_USER_DATA` 指到临时目录，**不碰**真实用户数据。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

type Store = typeof import('../../server/utils/userStore.ts')

/** 每次测试一个新的数据目录（模块会缓存目录 ⇒ 用不同进程内同一个值，测试间自己清理） */
async function withTempDir(fn: (store: Store, dir: string) => Promise<void>): Promise<void> {
  const dir = mkdtempSync(join(tmpdir(), 'totoro-store-'))
  process.env.TOTORO_HEAVEN_USER_DATA = dir
  // userStore 缓存了目录 ⇒ 动态 import 后手动清：模块级缓存对新进程无影响，这里同一进程内复用同一个 dir
  const store = (await import('../../server/utils/userStore.ts')) as Store
  try {
    await fn(store, dir)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

test('userStore：目录与文件按环境覆盖创建，store.json 只有当前用户可读（0600）', async () => {
  await withTempDir(async (store, dir) => {
    assert.equal(store.userDataDir(), dir)
    await store.applyStoreOpToDisk({ op: 'set', key: 'mp_device_profile', value: 'android-oppo-reno12' })
    const file = join(dir, 'data', 'store.json')
    assert.ok(statSync(file).isFile(), '没创建 data/store.json')
    if (process.platform !== 'win32') {
      assert.equal(statSync(file).mode & 0o777, 0o600, '含 token/画像的文件必须 0600')
    }
    assert.deepEqual(store.readStoreEntries(), { mp_device_profile: 'android-oppo-reno12' })
  })
})

test('userStore：写入原子（有 .bak、无残留 .tmp）且能被自己读回', async () => {
  await withTempDir(async (store, dir) => {
    await store.applyStoreOpToDisk({ op: 'set', key: 'mp_a', value: '1' })
    await store.applyStoreOpToDisk({ op: 'set', key: 'mp_b', value: '2' })
    const dataDir = join(dir, 'data')
    const names = readdirSync(dataDir).sort()
    assert.deepEqual(names, ['store.json', 'store.json.bak'], `残留了临时文件：${names.join(',')}`)
    assert.deepEqual(store.readStoreEntries(), { mp_a: '1', mp_b: '2' })
    // .bak 是上一版（第二次写入前的那份）
    assert.equal(JSON.parse(readFileSync(join(dataDir, 'store.json.bak'), 'utf8')).entries.mp_a, '1')
  })
})

test('userStore：并发写穿不丢键（单写者串行，最后一份是最新全量）', async () => {
  await withTempDir(async (store) => {
    await Promise.all(
      Array.from({ length: 20 }, (_v, i) =>
        store.applyStoreOpToDisk({ op: 'set', key: `mp_k${i}`, value: String(i) }),
      ),
    )
    const entries = store.readStoreEntries()
    assert.equal(Object.keys(entries).length, 20, `并发写丢了键：${Object.keys(entries).length}/20`)
    for (let i = 0; i < 20; i++) assert.equal(entries[`mp_k${i}`], String(i))
  })
})

test('userStore：merge 只补缺失的键，绝不覆盖磁盘已有值', async () => {
  await withTempDir(async (store) => {
    await store.applyStoreOpToDisk({ op: 'set', key: 'mp_a', value: 'disk' })
    const added = await store.mergeStoreEntries({ mp_a: 'cache', mp_new: 'x' })
    assert.equal(added, 1)
    assert.deepEqual(store.readStoreEntries(), { mp_a: 'disk', mp_new: 'x' })
  })
})

test('userStore：坏文件不抛（空库），storeExists 只认非空文件', async () => {
  await withTempDir(async (store, dir) => {
    assert.equal(store.storeExists(), false)
    mkdirSync(join(dir, 'data'), { recursive: true })
    writeFileSync(join(dir, 'data', 'store.json'), '{ 坏掉的半截', 'utf8')
    assert.deepEqual(store.readStoreEntries(), {}, '坏文件必须当空库，不得抛')
    assert.equal(store.storeExists(), true, '非空文件算"落过盘"')
    // 下一次写入能覆盖坏文件，恢复正常
    await store.applyStoreOpToDisk({ op: 'set', key: 'mp_a', value: '1' })
    assert.deepEqual(store.readStoreEntries(), { mp_a: '1' })
  })
})

test('userStore：remove 落盘后键真的消失（刷新不会复活）', async () => {
  await withTempDir(async (store) => {
    await store.applyStoreOpToDisk({ op: 'set', key: 'mp_a', value: '1' })
    await store.applyStoreOpToDisk({ op: 'set', key: 'mp_b', value: '2' })
    await store.applyStoreOpToDisk({ op: 'remove', key: 'mp_a' })
    assert.deepEqual(store.readStoreEntries(), { mp_b: '2' })
  })
})
