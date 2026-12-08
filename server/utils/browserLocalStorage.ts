/**
 * 从**本机浏览器**读旧 `localStorage`（一次性迁移用，2026-12-08）
 *
 * ## 为什么要读浏览器
 * 换端口 = 换 origin = 换了一份 `localStorage`。用户的老设置在旧 origin 名下，页面自己读不到
 * （同源策略），只能由**服务端进程**去磁盘上读浏览器的 LevelDB，再交给页面写进新 origin。
 *
 * ## 安全与克制（每条都是硬约束）
 * 1. **只读，绝不写原库**：先把整个 `Local Storage/leveldb` 目录复制到临时目录再解析
 *    （浏览器开着时 LevelDB 有 LOCK；直接读可能读到截断状态，且绝不允许碰原库）。
 * 2. **只认已知浏览器**：Chrome / Edge / Brave / Chromium / Vivaldi 的候选根目录（按平台固定），
 *    不扫 `~/Library/Application Support` 下所有 Electron 应用（它们各有同名目录，与本工具无关）。
 * 3. **只认本机 origin 与自己的键**：`utils/mp/localStorageImport.ts` 的判据；
 *    第三方站点的数据一律不读、不留、不打印。
 * 4. 失败静默：浏览器没装 / 目录没有 / 文件损坏 ⇒ 返回空，不影响启动（迁移是"尽力而为"）。
 */
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { readWal, readSstable, type LevelEntry } from './leveldbLite.ts'
import { parseLocalStorageRecord, type RawStorageRecord } from '../../utils/mp/localStorageImport.ts'

/** 已知 Chromium 系浏览器的用户数据根（每项下面有 `Default` / `Profile N`） */
export function browserDataRoots(): string[] {
  const home = homedir()
  if (process.platform === 'win32') {
    const local = String(process.env.LOCALAPPDATA || '').trim() || join(home, 'AppData', 'Local')
    return [
      join(local, 'Google', 'Chrome', 'User Data'),
      join(local, 'Microsoft', 'Edge', 'User Data'),
      join(local, 'BraveSoftware', 'Brave-Browser', 'User Data'),
      join(local, 'Chromium', 'User Data'),
      join(local, 'Vivaldi', 'User Data'),
    ]
  }
  if (process.platform === 'darwin') {
    const app = join(home, 'Library', 'Application Support')
    return [
      join(app, 'Google', 'Chrome'),
      join(app, 'Microsoft Edge'),
      join(app, 'BraveSoftware', 'Brave-Browser'),
      join(app, 'Chromium'),
      join(app, 'Vivaldi'),
    ]
  }
  const cfg = String(process.env.XDG_CONFIG_HOME || '').trim() || join(home, '.config')
  return [
    join(cfg, 'google-chrome'),
    join(cfg, 'microsoft-edge'),
    join(cfg, 'BraveSoftware', 'Brave-Browser'),
    join(cfg, 'chromium'),
    join(cfg, 'vivaldi'),
  ]
}

/** 某个浏览器根下所有 profile 的 `Local Storage/leveldb` 目录（跳过 `System Profile` 之类） */
function profileLevelDbDirs(root: string): string[] {
  const out: string[] = []
  try {
    for (const name of readdirSync(root)) {
      if (!/^(Default|Profile \d+|Guest Profile)$/.test(name)) continue
      const dir = join(root, name, 'Local Storage', 'leveldb')
      if (existsSync(dir)) out.push(dir)
    }
  } catch {
    /* 没装这个浏览器 */
  }
  return out
}

/**
 * 本机所有候选 LevelDB 目录，**按最近写入时间从旧到新**排序。
 *
 * 为什么按旧→新：合并时 `order` 越大越新 ⇒ 新文件覆盖旧文件；同一个键在多个浏览器里都有时，
 * 最近用过的浏览器胜出（这才是用户真正在用的那份）。
 */
export function candidateLevelDbDirs(): string[] {
  const found: Array<{ dir: string; mtime: number }> = []
  for (const root of browserDataRoots()) {
    for (const dir of profileLevelDbDirs(root)) {
      try {
        const mtime = statSync(dir).mtimeMs
        found.push({ dir, mtime })
      } catch {
        /* 读不到 mtime：跳过 */
      }
    }
  }
  return found.sort((a, b) => a.mtime - b.mtime).map((f) => f.dir)
}

/**
 * 依次扫描候选目录，返回**全部**本机 localStorage 记录（含来源顺序）。
 *
 * @param dirs 覆盖候选目录（测试用）；缺省用 `candidateLevelDbDirs()`
 */
export function collectBrowserLocalStorageRecords(dirs: string[] = candidateLevelDbDirs()): RawStorageRecord[] {
  const records: RawStorageRecord[] = []
  /**
   * 目录秩占高位、文件名序号占低位：`order` 先比"哪个目录（浏览器/profile）更新"，
   * 再比"目录里哪个文件更新"（`000123.log` 永远比 `000045.ldb` 新 ⇒ 按文件名排即可）。
   */
  const DIR_STRIDE = 100000
  dirs.forEach((dir, dirIndex) => {
    const dirOrder = dirIndex * DIR_STRIDE
    const tmp = mkdtempSync(join(tmpdir(), 'totoro-ldb-'))
    try {
      // 复制一份再读：不碰原库（浏览器持锁），也不受读取过程中的写入影响
      for (const name of readdirSync(dir)) {
        if (!/\.(ldb|log|sst)$/.test(name)) continue
        try {
          copyFileSync(join(dir, name), join(tmp, name))
        } catch {
          /* 单个文件复制失败：跳过 */
        }
      }
      const names = readdirSync(tmp).filter((n) => /\.(ldb|log|sst)$/.test(n)).sort()
      for (const [fileIndex, name] of names.entries()) {
        let entries: LevelEntry[] = []
        try {
          const buf = readFileSync(join(tmp, name))
          entries = name.endsWith('.log') ? readWal(buf) : readSstable(buf)
        } catch {
          continue
        }
        for (const e of entries) {
          const rec = parseLocalStorageRecord(e.key, e.value, dirOrder + fileIndex, e.seq)
          if (rec) records.push(rec)
        }
      }
    } catch {
      /* 目录读不了：跳过这个浏览器 */
    } finally {
      rmSync(tmp, { recursive: true, force: true })
    }
  })
  return records
}
