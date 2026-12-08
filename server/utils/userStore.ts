/**
 * 用户数据目录与 `store.json` 的**磁盘实现**（2026-12-08 用户口径：数据存"用户名相关的数据目录"）
 *
 * ## 口径
 * - 路径**只由 `userDataDir()` 决定**，别在别处拼（Windows `%LOCALAPPDATA%\totoro-heaven`，
 *   mac `~/Library/Application Support/totoro-heaven`，Linux `$XDG_DATA_HOME` / `~/.local/share`）。
 * - 结构 `{ v, entries }` 与判据（哪些键归本栈管、含凭据的键怎么处理）在契约层 `utils/mp/localStore.ts`，
 *   本文件只负责**读写**，不另定规则。
 * - 写盘 = 写同目录临时文件 → `rename` 原子替换；替换前把旧文件拷成 `store.json.bak`。
 * - 🔒 `store.json` 含 `mp_session`（token）⇒ 文件权限 0600（Windows 由默认 ACL 保证仅在当前用户下），
 *   **本文件不打印任何值**：日志里只会出现键的数量。
 * - ⚠️ 测试与探针可覆盖目录：`TOTORO_HEAVEN_USER_DATA`（**只给测试/开发用途**，打包件不读它以外的东西）。
 */
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  STORE_BACKUP_FILE_NAME,
  STORE_FILE_NAME,
  parseStoreFile,
  serializeStore,
  type StoreOp,
  applyStoreOp,
} from '../../utils/mp/localStore.ts'

/**
 * 用户数据目录（**唯一出口**）。
 *
 * 判据：`$TOTORO_HEAVEN_USER_DATA` 显式给了且是绝对路径 ⇒ 用它；否则按平台惯例。
 * 不写 `~/Documents`（用户明确否定过）。
 */
export function userDataDir(): string {
  const override = String(process.env.TOTORO_HEAVEN_USER_DATA || '').trim()
  if (override && /^([A-Za-z]:[\\/]|[\\/])/.test(override)) return override
  const home = homedir()
  if (process.platform === 'win32') {
    const base = String(process.env.LOCALAPPDATA || '').trim() || join(home, 'AppData', 'Local')
    return join(base, 'totoro-heaven')
  }
  if (process.platform === 'darwin') return join(home, 'Library', 'Application Support', 'totoro-heaven')
  const base = String(process.env.XDG_DATA_HOME || '').trim() || join(home, '.local', 'share')
  return join(base, 'totoro-heaven')
}

/** 数据目录下的 `<name>`（目录串只用上面那一个出口拼） */
export function userDataPath(...parts: string[]): string {
  return join(userDataDir(), ...parts)
}

/** 确保目录存在（`data` 子目录由调用方按需传）；已存在时不动 */
export function ensureUserDataDir(...parts: string[]): string {
  const dir = userDataPath(...parts)
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 })
  return dir
}

/** 读 `store.json`；读不到 / 坏掉 ⇒ 空库（**不抛**，启动不能被它挡住） */
export function readStoreEntries(): Record<string, string> {
  const file = join(dataDir(), STORE_FILE_NAME)
  try {
    if (!existsSync(file)) return {}
    const parsed = parseStoreFile(readFileSync(file, 'utf8'))
    return parsed.entries
  } catch {
    return {}
  }
}

let writeChain: Promise<unknown> = Promise.resolve()

/**
 * 把任务排进**单写者**队列（所有磁盘修改都从这里过 —— 并发写穿不会丢键）。
 *
 * ⚠️ 队列里的任务**不许再调用外面的串行函数**（`writeStoreEntries` / `applyStoreOpToDisk`）：
 * 那会等自己排进去的那一项，直接死锁（首版就是这样挂住的）。队列内部只用 `writeEntriesNow`。
 */
function enqueue<T>(task: () => Promise<T> | T): Promise<T> {
  const next = writeChain.then(task, task)
  writeChain = next.catch(() => {})
  return next
}

/** 真正落盘（**同步**、原子）：先 `.bak`，再临时文件 + rename，最后收紧权限 */
function writeEntriesNow(entries: Record<string, string>): void {
  const dir = ensureUserDataPathSafe()
  const file = join(dir, STORE_FILE_NAME)
  const tmp = join(dir, `${STORE_FILE_NAME}.${process.pid}.tmp`)
  try {
    if (existsSync(file)) copyFileSync(file, join(dir, STORE_BACKUP_FILE_NAME))
  } catch {
    /* 备份失败不挡主流程：真源仍会写 */
  }
  writeFileSync(tmp, serializeStore(entries), { encoding: 'utf8', mode: 0o600 })
  renameSync(tmp, file)
  try {
    chmodSync(file, 0o600)
  } catch {
    /* Windows 上没有 POSIX 权限位：默认 ACL 已只给当前用户 */
  }
}

/** 把 entries 原子写进 `store.json`（排队，等价于一次"整份覆盖"的变更） */
export function writeStoreEntries(entries: Record<string, string>): Promise<void> {
  return enqueue(() => writeEntriesNow(entries))
}

/** 串行地"读-改-写"一次：把 op 应用到磁盘真源，返回应用后的全量 */
export function applyStoreOpToDisk(op: StoreOp): Promise<Record<string, string>> {
  return enqueue(() => {
    const next = applyStoreOp(readStoreEntries(), op)
    writeEntriesNow(next)
    return next
  })
}

/** 把一批键补进磁盘（**不覆盖**已存在的键），返回补进去的数量 */
export function mergeStoreEntries(add: Record<string, string>): Promise<number> {
  return enqueue(() => {
    const current = readStoreEntries()
    let added = 0
    for (const [k, v] of Object.entries(add)) {
      if (!(k in current)) {
        current[k] = v
        added++
      }
    }
    if (added) writeEntriesNow(current)
    return added
  })
}

/** 真源所在的 `data` 目录（读写共用这一个出口，别在别处拼 `data/`） */
function dataDir(): string {
  return join(userDataDir(), 'data')
}

/** 确保数据目录与 `data/` 都存在并返回 `data/`（写盘前唯一入口） */
function ensureUserDataPathSafe(): string {
  const dir = userDataDir()
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 })
  const d = dataDir()
  if (!existsSync(d)) mkdirSync(d, { recursive: true, mode: 0o700 })
  return d
}

/** 是否已落盘过（`store.json` 存在且非空）—— 迁移判据之一 */
export function storeExists(): boolean {
  try {
    const file = join(dataDir(), STORE_FILE_NAME)
    return existsSync(file) && statSync(file).size > 0
  } catch {
    return false
  }
}
