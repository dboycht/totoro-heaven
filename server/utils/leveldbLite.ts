/**
 * 极简 LevelDB 只读解析器（2026-12-08，零依赖）
 *
 * 只解析浏览器 `Local Storage` 用得到的那部分：
 *   · `*.log` —— 写前日志（WAL）：32 KB 一块，记录头 7 字节（crc / 长度 / 类型），块内是 WriteBatch
 *     （8 字节序号 + **4 字节小端**条数 + 每条 `tag + varint keyLen + key + varint valLen + value`）；
 *   · `*.ldb` —— SSTable：尾部 48 字节 footer 指到 index block，index 里每项指向 data block；
 *     block 用前缀压缩条目 + 尾部 restart 数组，压缩方式为 0（无）或 1（snappy）。
 *
 * ## 为什么不用现成库
 * 项目零依赖、且这段逻辑要能离线单测；实现量可控（snappy 解压约 40 行）。
 *
 * ## 边界（如实写）
 * - 只支持 snappy / 无压缩两种 block（LevelDB 默认 zlib 之外的两种，Chromium 用它俩）；
 * - 只读，绝不写原文件（调用方先复制再传进来，见 `browserLocalStorage.ts`）；
 * - 坏块/坏记录一律**跳过**，不抛 —— 浏览器正在写的时候文件可能截断。
 */
import { readFileSync } from 'node:fs'

/** 一条 LevelDB 键值（原始字节；语义解码交给 `utils/mp/localStorageImport.ts`） */
export interface LevelEntry {
  key: Buffer
  /** `null` = 删除记录 */
  value: Buffer | null
  /**
   * 写入序号（SSTable 的 internal key 尾 / WAL 的 `WriteBatch` 头）。
   *
   * 同一个键在一个文件里可能有多条**同时活着**（compaction 之前），按"文件内出现顺序"取会把旧值当新值；
   * 只有序号能定先后。读不到时缺省 `0`。
   */
  seq?: number
}

/* ---------- varint（LevelDB 的 32 位变长整数） ---------- */

export function readVarint(buf: Buffer, pos: number): [number, number] {
  let result = 0
  let shift = 0
  let p = pos
  while (p < buf.length && shift < 35) {
    const b = buf[p++]!
    result += (b & 0x7f) * 2 ** shift
    if ((b & 0x80) === 0) return [result, p]
    shift += 7
  }
  throw new Error('varint 越界')
}

/* ---------- snappy（LevelDB 的 block 压缩） ---------- */

export function snappyUncompress(src: Buffer): Buffer {
  let p = 0
  let declared: number
  ;[declared, p] = readVarint(src, p)
  const out = Buffer.alloc(declared)
  let o = 0
  while (p < src.length && o < declared) {
    const tag = src[p++]!
    const type = tag & 3
    if (type === 0) {
      // 字面量：长度编码 1~4 字节
      let len = tag >> 2
      if (len < 60) len += 1
      else {
        const n = len - 59
        len = 0
        for (let i = 0; i < n; i++) len += src[p++]! * 2 ** (8 * i)
        len += 1
      }
      src.copy(out, o, p, p + len)
      p += len
      o += len
    } else {
      let len: number
      let offset: number
      if (type === 1) {
        len = ((tag >> 2) & 7) + 4
        offset = ((tag >> 5) << 8) | src[p++]!
      } else if (type === 2) {
        len = (tag >> 2) + 1
        offset = src[p]! | (src[p + 1]! << 8)
        p += 2
      } else {
        len = (tag >> 2) + 1
        offset = src[p]! | (src[p + 1]! << 8) | (src[p + 2]! << 16) | (src[p + 3]! << 24)
        p += 4
      }
      if (offset <= 0 || offset > o) throw new Error('snappy 回溯越界')
      for (let i = 0; i < len; i++, o++) out[o] = out[o - offset]!
    }
  }
  return out.subarray(0, o)
}

/* ---------- block / SSTable ---------- */

function readBlock(buf: Buffer, offset: number, size: number): Buffer {
  if (offset < 0 || size < 0 || offset + size + 5 > buf.length) throw new Error('block 越界')
  const data = buf.subarray(offset, offset + size)
  const ctype = buf[offset + size]!
  if (ctype === 0) return data
  if (ctype === 1) return snappyUncompress(data)
  throw new Error(`不支持的 block 压缩类型 ${ctype}`)
}

function blockEntries(block: Buffer): Array<[Buffer, Buffer]> {
  if (block.length < 4) return []
  const numRestarts = block.readUInt32LE(block.length - 4)
  const limit = block.length - 4 - numRestarts * 4
  if (limit <= 0) return []
  const out: Array<[Buffer, Buffer]> = []
  let p = 0
  let key = Buffer.alloc(0)
  while (p < limit) {
    let shared: number
    let nonShared: number
    let valueLen: number
    try {
      ;[shared, p] = readVarint(block, p)
      ;[nonShared, p] = readVarint(block, p)
      ;[valueLen, p] = readVarint(block, p)
    } catch {
      break
    }
    if (p + nonShared + valueLen > block.length) break
    key = Buffer.concat([key.subarray(0, Math.min(shared, key.length)), block.subarray(p, p + nonShared)])
    p += nonShared
    out.push([key, block.subarray(p, p + valueLen)])
    p += valueLen
  }
  return out
}

/**
 * internal key 的末 8 字节 = 序号（56 位）+ 类型（低 8 位：put=1 / delete=0）。
 *
 * @returns 用户键与序号；末字节不是 0/1 时视为"键里没有尾"（旧格式），原样返回、序号 `0`
 */
function unpackInternalKey(ikey: Buffer): { key: Buffer; seq: number } {
  if (ikey.length < 8) return { key: ikey, seq: 0 }
  const t = ikey.subarray(ikey.length - 8)
  if (t[0]! > 1) return { key: ikey, seq: 0 }
  // 56 位序号：低位在前（超过 2^32 的部分用浮点累加，只用于比大小）
  const seq = (t[1]! | (t[2]! << 8) | (t[3]! << 16) | (t[4]! << 24)) + t[5]! * 0x100000000 + t[6]! * 0x10000000000
  return { key: ikey.subarray(0, ikey.length - 8), seq }
}

/** 解析一个 SSTable（`*.ldb`）里的全部条目 */
export function readSstable(buf: Buffer): LevelEntry[] {
  if (buf.length < 48) return []
  const footer = buf.subarray(buf.length - 48)
  const out: LevelEntry[] = []
  let p = 0
  try {
    let metaOff: number
    let metaSize: number
    ;[metaOff, p] = readVarint(footer, p)
    ;[metaSize, p] = readVarint(footer, p)
    let idxOff: number
    let idxSize: number
    ;[idxOff, p] = readVarint(footer, p)
    ;[idxSize, p] = readVarint(footer, p)
    void metaOff
    void metaSize
    for (const [, handle] of blockEntries(readBlock(buf, idxOff, idxSize))) {
      let q = 0
      let off: number
      let size: number
      ;[off, q] = readVarint(handle, q)
      ;[size, q] = readVarint(handle, q)
      for (const [k, v] of blockEntries(readBlock(buf, off, size))) {
        const { key, seq } = unpackInternalKey(k)
        out.push({ key, value: v, seq })
      }
    }
  } catch {
    // 文件正在写 / 截断：能读多少算多少
  }
  return out
}

/* ---------- WAL（*.log） ---------- */

const BLOCK_SIZE = 32768
const TYPE_FULL = 1
const TYPE_FIRST = 2
const TYPE_MIDDLE = 3
const TYPE_LAST = 4

function walRecords(buf: Buffer): Buffer[] {
  const out: Buffer[] = []
  let p = 0
  let pending: Buffer[] | null = null
  while (p + 7 <= buf.length) {
    const len = buf.readUInt16LE(p + 4)
    const type = buf[p + 6]!
    if (len === 0 && type === 0) {
      // 块尾空闲区：跳到下一个块
      p = Math.ceil((p + 1) / BLOCK_SIZE) * BLOCK_SIZE
      continue
    }
    const payload = buf.subarray(p + 7, Math.min(p + 7 + len, buf.length))
    if (type === TYPE_FULL) out.push(payload)
    else if (type === TYPE_FIRST) pending = [payload]
    else if (type === TYPE_MIDDLE && pending) pending.push(payload)
    else if (type === TYPE_LAST && pending) {
      pending.push(payload)
      out.push(Buffer.concat(pending))
      pending = null
    }
    p += 7 + len
  }
  return out
}

/** 解析一个 WAL（`*.log`）里的全部写入记录（删除记录 value 为 null） */
export function readWal(buf: Buffer): LevelEntry[] {
  const out: LevelEntry[] = []
  for (const rec of walRecords(buf)) {
    try {
      if (rec.length < 12) continue
      const count = rec.readUInt32LE(8)
      // WriteBatch 头 8 字节是本批首个序号；批内每条 +1（只取低 32 位，够比先后）
      const baseSeq = rec.readUInt32LE(0)
      let p = 12
      for (let i = 0; i < count && p < rec.length; i++) {
        const tag = rec[p++]!
        let klen: number
        ;[klen, p] = readVarint(rec, p)
        if (p + klen > rec.length) break
        const key = rec.subarray(p, p + klen)
        p += klen
        if (tag === 1) {
          let vlen: number
          ;[vlen, p] = readVarint(rec, p)
          const value = rec.subarray(p, p + vlen)
          p += vlen
          out.push({ key, value, seq: baseSeq + i })
        } else {
          out.push({ key, value: null, seq: baseSeq + i })
        }
      }
    } catch {
      // 半截记录：跳过
    }
  }
  return out
}

/** 按扩展名解析一个文件（`.log` → WAL，`.ldb`/`.sst` → SSTable） */
export function readLevelDbFile(path: string): LevelEntry[] {
  const buf = readFileSync(path)
  if (path.endsWith('.log')) return readWal(buf)
  return readSstable(buf)
}
