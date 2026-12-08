/**
 * 极简 LevelDB 只读解析器（2026-12-08）
 *
 * 判据（可执行）：**用我们自己按格式写出来的文件**，解析器必须原样读回 ——
 *   ① WAL（`*.log`）：32 KB 块头 + WriteBatch（8 字节序号 + 4 字节条数）+ 三种块内记录类型（FULL/FIRST+LAST）；
 *   ② SSTable（`*.ldb`）：footer + index block + data block，前缀压缩条目 + restart 数组；
 *   ③ snappy 压缩块能解开（字面量 + 两种回溯）；
 *   ④ 截断/坏文件不抛（返回能读的部分），浏览器正在写时也不会把服务搞崩。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readSstable, readWal, snappyUncompress } from '../../server/utils/leveldbLite.ts'

/* ---------- 写入辅助（与 LevelDB 的格式逐字节对齐） ---------- */

function varint(n: number): Buffer {
  const out: number[] = []
  let v = n
  do {
    let b = v & 0x7f
    v = Math.floor(v / 128)
    if (v) b |= 0x80
    out.push(b)
  } while (v)
  return Buffer.from(out)
}

/** 一条 WriteBatch（tag=1 put / tag=0 delete） */
function writeBatch(pairs: Array<[string | Buffer, string | Buffer | null]>): Buffer {
  const parts: Buffer[] = [Buffer.alloc(8), Buffer.alloc(4)]
  const body: Buffer[] = []
  for (const [k, v] of pairs) {
    const key = typeof k === 'string' ? Buffer.from(k, 'latin1') : k
    if (v === null) {
      body.push(Buffer.from([0]), varint(key.length), key)
    } else {
      const value = typeof v === 'string' ? Buffer.from(v, 'latin1') : v
      body.push(Buffer.from([1]), varint(key.length), key, varint(value.length), value)
    }
  }
  const count = Buffer.alloc(4)
  count.writeUInt32LE(pairs.length)
  parts[1] = count
  return Buffer.concat([...parts, ...body])
}

/** 一个 WAL 文件；`split` 把同一条记录拆成 FIRST + LAST 两段（模拟跨块） */
function walFile(records: Buffer[], split = false): Buffer {
  const out: Buffer[] = []
  for (const payload of records) {
    if (!split) {
      const head = Buffer.alloc(7)
      head.writeUInt16LE(payload.length, 4)
      head[6] = 1 // FULL
      out.push(head, payload)
      continue
    }
    const half = Math.floor(payload.length / 2)
    const first = payload.subarray(0, half)
    const last = payload.subarray(half)
    const h1 = Buffer.alloc(7)
    h1.writeUInt16LE(first.length, 4)
    h1[6] = 2 // FIRST
    const h2 = Buffer.alloc(7)
    h2.writeUInt16LE(last.length, 4)
    h2[6] = 4 // LAST
    out.push(h1, first, h2, last)
  }
  return Buffer.concat(out)
}

/** 一个 data block（前缀压缩 + restart 数组，restart 间隔取全部条目 ⇒ 每项 shared=0） */
function dataBlock(entries: Array<[Buffer, Buffer]>): Buffer {
  const parts: Buffer[] = []
  const restarts: number[] = []
  let offset = 0
  entries.forEach(([k, v], i) => {
    if (i === 0) restarts.push(0)
    const shared = 0
    const body = Buffer.concat([varint(shared), varint(k.length), varint(v.length), k, v])
    parts.push(body)
    offset += body.length
  })
  const tail = Buffer.alloc(4 + restarts.length * 4)
  restarts.forEach((r, i) => tail.writeUInt32LE(r, i * 4))
  tail.writeUInt32LE(restarts.length, restarts.length * 4)
  return Buffer.concat([...parts, tail])
}

/** 一个块（数据 + 1 字节压缩类型 + 4 字节 crc 占位） */
function blockFile(data: Buffer, compressed = false): Buffer {
  return Buffer.concat([data, Buffer.from([compressed ? 1 : 0]), Buffer.alloc(4)])
}

/**
 * 用给定条目拼一个最小 SSTable。
 * footer 结构：metaHandle(2 varint) + indexHandle(2 varint) + 补齐到 40 字节 + 8 字节 magic。
 */
function sstableFile(entries: Array<[Buffer, Buffer]>): Buffer {
  const data = blockFile(dataBlock(entries))
  const dataHandle = Buffer.concat([varint(0), varint(data.length - 5)])
  const index = blockFile(dataBlock([[Buffer.from('z', 'latin1'), dataHandle]]))
  const head = Buffer.concat([varint(0), varint(0), varint(data.length), varint(index.length - 5)])
  const pad = Buffer.alloc(40 - head.length)
  const magic = Buffer.from('57fb808b247547db', 'hex')
  return Buffer.concat([data, index, head, pad, magic])
}

/* ---------- 用例 ---------- */

test('leveldbLite：WAL 里的 put 与 delete 都能读回', () => {
  const buf = walFile([
    writeBatch([
      ['_http://localhost:3000\x00\x01mp_session', '\x01fake-token'],
      ['_http://localhost:3000\x00\x01mp_theme', null],
    ]),
  ])
  const entries = readWal(buf)
  assert.equal(entries.length, 2)
  assert.equal(entries[0]!.key.toString('latin1'), '_http://localhost:3000\x00\x01mp_session')
  assert.equal(entries[0]!.value?.toString('latin1'), '\x01fake-token')
  assert.equal(entries[1]!.value, null, '删除记录应以 value=null 返回')
})

test('leveldbLite：跨块的 FIRST/LAST 记录能拼回一条', () => {
  const batch = writeBatch([['_http://localhost:3000\x00\x01mp_a', '\x01v']])
  const buf = walFile([batch], true)
  const entries = readWal(buf)
  assert.equal(entries.length, 1)
  assert.equal(entries[0]!.key.toString('latin1').endsWith('mp_a'), true)
})

test('leveldbLite：SSTable 的 index + data block 能读回全部条目', () => {
  const entries: Array<[Buffer, Buffer]> = [
    [Buffer.from('_http://localhost:3000\x00\x01mp_a', 'latin1'), Buffer.from('\x01one', 'latin1')],
    [Buffer.from('_http://localhost:3000\x00\x01mp_b', 'latin1'), Buffer.from('\x01two', 'latin1')],
    [Buffer.from('META:http://localhost:3000', 'latin1'), Buffer.from([1])],
  ]
  const got = readSstable(sstableFile(entries))
  assert.equal(got.length, 3)
  assert.equal(got[0]!.key.toString('latin1').endsWith('mp_a'), true)
  assert.equal(got[1]!.value?.toString('latin1'), '\x01two')
})

test('leveldbLite：snappy 字面量与回溯都能解开', () => {
  // 字面量 "abcd" + 回溯（偏移 4、长度 4）⇒ "abcdabcd"
  const literal = Buffer.concat([varint(8), Buffer.from([(4 - 1) << 2]), Buffer.from('abcd', 'latin1')])
  const copy = Buffer.from([((4 - 4) << 2) | 1 | (0 << 5), 4])
  assert.equal(snappyUncompress(Buffer.concat([literal, copy])).toString('latin1'), 'abcdabcd')
})

test('leveldbLite：截断/坏文件不抛（浏览器正在写的时候也一样）', () => {
  const good = walFile([writeBatch([['_http://localhost:3000\x00\x01mp_a', '\x01v']])])
  const truncated = good.subarray(0, 9)
  assert.deepEqual(readWal(truncated), [])
  assert.deepEqual(readSstable(Buffer.alloc(10)), [])
  assert.deepEqual(readSstable(Buffer.alloc(0)), [])
})

test('leveldbLite：WAL 每条带写入序号（WriteBatch 头 + 批内偏移），同键新旧可区分', () => {
  const key = '_http://localhost:3309\x00\x01mp_track_library_v1'
  const batch = (base: number, value: string): Buffer => {
    const b = writeBatch([[key, value]])
    b.writeUInt32LE(base, 0)
    return b
  }
  const entries = readWal(walFile([batch(10, '\x01[]'), batch(500, '\x01["x"]')]))
  assert.equal(entries.length, 2)
  assert.equal(entries[0]!.seq, 10)
  assert.equal(entries[1]!.seq, 500, '后一批的序号更大 ⇒ 新值')
  assert.equal(entries[1]!.value?.toString('latin1'), '\x01["x"]')
})

test('leveldbLite：SSTable 的 internal key 尾能拆出序号（键尾不进键名）', () => {
  const ikey = (name: string, seq: number): Buffer => {
    const tail = Buffer.alloc(8)
    tail[0] = 1 // put
    tail.writeUInt32LE(seq, 1)
    return Buffer.concat([Buffer.from(`_http://localhost:3309\x00\x01${name}`, 'latin1'), tail])
  }
  const got = readSstable(sstableFile([
    [ikey('mp_a', 7), Buffer.from('\x01old', 'latin1')],
    [ikey('mp_a', 42), Buffer.from('\x01new', 'latin1')],
  ]))
  assert.equal(got.length, 2)
  assert.equal(got[0]!.key.toString('latin1').endsWith('mp_a'), true, '序号不能留在键名里')
  assert.equal(got[0]!.seq, 7)
  assert.equal(got[1]!.seq, 42, '同一键两条都在时靠序号定新旧')
})
