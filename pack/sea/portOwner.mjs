/**
 * 「谁占着端口」的唯一解析 / 展示 / 可关闭判定层（2026-12-07）
 *
 * 背景：两个启动器（Windows SEA `launcher.mjs`、Mac `../mac/launch.mjs`）在 3000~3020 全被占时
 * 原先只会说"都被占用了" —— 用户不知道是谁占的、也不知道该关哪个。改成：**报出占用者，由用户决定是否关闭**。
 *
 * 本文件收三件事，两个启动器共用（避免两端各写一套、措辞与判据分叉）：
 *   ① 平台原始输出 → 统一行 `{ port, pid, app, path }`：`parsePipeRows`（PowerShell）/ `parseNetstatListeners`
 *      + `parseTasklistCsv`（netstat+tasklist 兜底）/ `parseLsofBlocks`（mac）；
 *   ② 同一进程占多个端口 ⇒ `groupOwners` 合并成一组，界面按"进程"报（不按端口重复报一遍）；
 *   ③ 用户可见文本只在这里拼（`formatOwnerLines` / `formatMissingPorts`），**不许含 markdown 标记**；
 *      「哪些进程不允许替用户关」也在这里判（系统进程 / 启动器自己 / 父进程）。
 *
 * ⚠️ 纯函数、零 import、无副作用 —— 单测与两个启动器 import 的是同一份。
 *    SEA 打包时 `build-sea.ps1` 会把本文件复制到 dist/sea（与 `banner.mjs` 同一条规则：入口新增本地
 *    import 就必须同步复制，否则 esbuild 报 "Could not resolve"）。
 */

/** 用户可见的"读不到进程名"占位（单独导出，测试与界面用同一份） */
export const UNKNOWN_APP = '（未知进程）'

/**
 * 不允许**替用户关掉**的进程（按名字小写比对）。
 *
 * 判据：关掉它们要么让系统不稳定、要么让用户正在用的桌面/终端直接消失 ——
 * 这种决定不能由一个"想启动小工具"的程序代劳。其余进程（node / 各类开发服务器 / 浏览器）
 * 都允许，但**必须用户当场按 y 确认**才动手。
 */
const PROTECTED_NAMES = new Set([
  // Windows
  'system', 'system idle process', 'idle', 'registry', 'memory compression',
  'smss.exe', 'csrss.exe', 'wininit.exe', 'winlogon.exe', 'services.exe', 'lsass.exe',
  'svchost.exe', 'fontdrvhost.exe', 'dwm.exe', 'explorer.exe',
  // macOS
  'launchd', 'kernel_task', 'windowserver', 'loginwindow', 'syslogd', 'configd',
])

/** 这个进程是否属于"绝不代关"的一类（pid ≤ 4 一律算系统） */
export function isProtectedOwner(app, pid) {
  const n = Number(pid)
  if (!Number.isFinite(n) || n <= 4) return true
  return PROTECTED_NAMES.has(String(app ?? '').trim().toLowerCase())
}

/**
 * 解析 Windows PowerShell 输出的 `port|pid|app|path` 行。
 * app/path 可能是空串（受保护进程读不到 Path）；path 里即使出现 `|` 也不会把行切坏。
 */
export function parsePipeRows(text) {
  const out = []
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line.includes('|')) continue
    const parts = line.split('|')
    const port = Number(parts[0])
    const pid = Number(parts[1])
    if (!Number.isInteger(port) || port <= 0 || !Number.isInteger(pid) || pid <= 0) continue
    out.push({ port, pid, app: String(parts[2] ?? '').trim(), path: parts.slice(3).join('|').trim() })
  }
  return out
}

/**
 * 解析 `netstat -ano -p tcp` 的 LISTENING 行（PowerShell 不可用时的兜底）。
 * 只看行首 TCP 与末列 PID、本地地址末段端口 —— 不依赖状态列的文字（各语言版本可能不同）。
 */
export function parseNetstatListeners(text, ports) {
  const wanted = new Set((ports ?? []).map((p) => Number(p)))
  const out = []
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!/^TCP\s/i.test(line)) continue
    const cols = line.split(/\s+/)
    if (cols.length < 5) continue
    const local = cols[1] ?? ''
    const pid = Number(cols[cols.length - 1])
    const port = Number(local.slice(local.lastIndexOf(':') + 1))
    if (!Number.isInteger(port) || !Number.isInteger(pid) || pid <= 0) continue
    if (wanted.size > 0 && !wanted.has(port)) continue
    out.push({ port, pid, app: '', path: '' })
  }
  return out
}

/** 解析 `tasklist /FO CSV /NH`：`"node.exe","1234","Console","1","12,345 K"` ⇒ pid → 进程名 */
export function parseTasklistCsv(text) {
  const map = new Map()
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const m = /^"([^"]*)","(\d+)"/.exec(raw.trim())
    if (!m) continue
    map.set(Number(m[2]), m[1])
  }
  return map
}

/**
 * 解析 `lsof -nP -Fpcn -iTCP -sTCP:LISTEN` 的字段块（mac）。
 * 一个进程会先出 `p<pid>` / `c<命令名>`，随后是若干 `n<地址:端口>` 行 —— 每个端口一条。
 */
export function parseLsofBlocks(text) {
  const out = []
  let pid = 0
  let app = ''
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const tag = line[0]
    const value = line.slice(1)
    if (tag === 'p') {
      pid = Number(value)
      app = ''
    } else if (tag === 'c') {
      app = value.trim()
    } else if (tag === 'n') {
      const m = /:(\d+)$/.exec(value.trim())
      const port = m ? Number(m[1]) : 0
      if (pid > 0 && port > 0) out.push({ port, pid, app, path: '' })
    }
  }
  return out
}

/** 同一 PID 的多个端口合并成一组（界面按"进程"报，用户关的也是进程） */
export function groupOwners(owners) {
  const byPid = new Map()
  for (const o of owners ?? []) {
    const pid = Number(o?.pid)
    if (!Number.isInteger(pid) || pid <= 0) continue
    const port = Number(o?.port)
    let g = byPid.get(pid)
    if (!g) {
      g = { pid, app: String(o?.app ?? '').trim(), path: String(o?.path ?? '').trim(), ports: [] }
      byPid.set(pid, g)
    }
    if (!g.app && o?.app) g.app = String(o.app).trim()
    if (!g.path && o?.path) g.path = String(o.path).trim()
    if (Number.isInteger(port) && port > 0 && !g.ports.includes(port)) g.ports.push(port)
  }
  for (const g of byPid.values()) g.ports.sort((a, b) => a - b)
  return [...byPid.values()].sort((a, b) => (a.ports[0] ?? 0) - (b.ports[0] ?? 0) || a.pid - b.pid)
}

/**
 * 用户可见的占用者行。**不含 markdown 标记**（终端里不会渲染，星号/反引号只会变成噪声）。
 * 有可执行文件路径就附在后面（同一个进程名可能有多个副本，路径才是"到底是哪一个"）。
 */
export function formatOwnerLines(groups) {
  return (groups ?? []).map((g) => {
    const ports = g.ports.length ? g.ports.join('、') : '（端口未识别）'
    const app = g.app || UNKNOWN_APP
    const path = g.path ? ` · ${g.path}` : ''
    return `端口 ${ports} ← ${app}（PID ${g.pid}）${path}`
  })
}

/** 端口被占、却读不到占用者（权限不足 / 非本用户进程）：如实报，不编进程名 */
export function formatMissingPorts(ports) {
  const list = (ports ?? []).filter((p) => Number.isInteger(Number(p)))
  if (!list.length) return ''
  return `端口 ${list.join('、')} ← 占用者读不到（可能需要管理员权限；可用 netstat / lsof 手动查）`
}

/** 可代关的那一部分（系统进程 / 启动器自己 / 父进程都排除） */
export function filterKillable(groups, { selfPid = 0, parentPid = 0 } = {}) {
  return (groups ?? []).filter(
    (g) => !isProtectedOwner(g.app, g.pid) && g.pid !== Number(selfPid) && g.pid !== Number(parentPid),
  )
}
