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

/**
 * Windows：一条 PowerShell 查"从 from 到 to 这段端口上谁在听"，输出 `端口|PID|进程名|可执行文件路径`。
 *
 * ⚠️ 启动器与 Windows 探针（`pack/sea/verify-port-owner.mjs`）**共用这一份**：
 *    探针要验的就是"打包后真会跑的那条命令"，各写一份就等于验了另一条命令。
 * ⚠️ 先把控制台输出编码改成 UTF-8，否则中文进程名会按 OEM 码页出来变乱码。
 */
export function buildPsOwnerQuery(from, to) {
  return (
    'powershell -NoProfile -NonInteractive -Command "' +
    '[Console]::OutputEncoding=[System.Text.Encoding]::UTF8;' +
    `$p=${from}..${to};` +
    'Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |' +
    ' Where-Object { $p -contains $_.LocalPort } |' +
    ' ForEach-Object { $x = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue;' +
    " '{0}|{1}|{2}|{3}' -f $_.LocalPort, $_.OwningProcess, $x.ProcessName, $x.Path }\""
  )
}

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

/* ===== 2026-12-08：区分「真被程序占」与「被系统保留」（Windows 排除端口段）=====
 *
 * 现场（用户 Windows 实测，1.4.2）：3000~3020 全报"被占用"，而且**一个占用者也读不到**
 * —— netstat 里这段端口根本没有 LISTENING 行。真相不是"21 个程序占着"，而是
 * **绑定失败却不是 EADDRINUSE**：Windows 上启用 Hyper-V / WSL2 / Docker 后会保留若干端口段
 * （`netsh int ipv4 show excludedportrange protocol=tcp` 可查），bind 这类端口返回 EACCES。
 * 旧代码把它一并当"被占用"，于是 ① 报不出占用者（本来就没有）② 提示去关程序（无从关起）。
 */

/**
 * 绑定失败的 errno 归类：
 *   · `in-use`    真被别的 socket 占着（EADDRINUSE）—— 该报占用者、该问用户要不要关；
 *   · `reserved`  绑定被系统拒绝（EACCES / EPERM）—— 端口不在任何程序手里，是**保留段**；
 *   · `other`     其它（ENOTFOUND 之类），单独说，不冒充"被占用"。
 */
export function classifyBindError(code) {
  const c = String(code ?? '').trim().toUpperCase()
  if (c === 'EADDRINUSE') return 'in-use'
  if (c === 'EACCES' || c === 'EPERM' || c === 'WSAEACCES') return 'reserved'
  return 'other'
}

/**
 * 解析 `netsh interface ipv4 show excludedportrange protocol=tcp` 的表格。
 * 输出形如（表头 + 若干 `起始  结束` 行 + 末尾 `* - 管理的端口排除`）：
 *      协议 tcp 端口排除范围
 *      ----------  --------
 *            3000        3099
 * 只认"两个整数独占一行"的行；其余（表头、分隔线、说明）一律跳过，坏行绝不抛。
 */
export function parseExcludedRanges(text) {
  const out = []
  for (const raw of String(text ?? '').split(/\r?\n/)) {
    const m = /^\s*(\d{1,5})\s+(\d{1,5})\s*$/.exec(raw)
    if (!m) continue
    const start = Number(m[1])
    const end = Number(m[2])
    if (!Number.isInteger(start) || !Number.isInteger(end) || start <= 0 || end < start) continue
    out.push({ start, end })
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end)
}

/** 端口落在哪个保留段里（都没命中返回 null）
 * @param {number} port
 * @param {{ start: number, end: number }[]} ranges
 */
export function findExcludedRange(port, ranges) {
  const p = Number(port)
  if (!Number.isInteger(p)) return null
  for (const r of ranges ?? []) {
    if (p >= r.start && p <= r.end) return r
  }
  return null
}

/**
 * 从 `port` 起，跳过**整段**系统保留区，返回第一个不在保留段里的端口。
 *
 * 为什么需要：Hyper-V / WSL2 / Docker 会把保留段连成一大片（实测一台机器 2709~3308 连成 6 段），
 * 启动器原先只"往后试 200 个端口"，这 200 个全落在保留段里 ⇒ 报完保留段仍然起不来。
 * 保留段里的端口没有任何程序在听，逐个 bind 只是白等；直接跳到段尾才是有意义的下一步。
 *
 * 纯算术、不绑定：启动器与探针共用同一份。

 * @param {number} port 起点
 * @param {{ start: number, end: number }[]} ranges
 * @returns {number} 第一个不在保留段里的端口；起点非法或越界返回 0
 */
export function skipExcludedRanges(port, ranges) {
  let p = Math.trunc(Number(port))
  if (!Number.isInteger(p) || p <= 0) return 0
  const list = (ranges ?? []).filter(
    (r) => r && Number.isInteger(r.start) && Number.isInteger(r.end) && r.end >= r.start,
  )
  // 段可能首尾相接，跳一段可能又落进下一段 ⇒ 反复跳到稳定为止（段数很有限）
  for (let guard = 0; guard <= list.length; guard++) {
    const hit = list.find((r) => p >= r.start && p <= r.end)
    if (!hit) break
    p = hit.end + 1
  }
  return p > 65535 ? 0 : p
}

/**
 * 用户可见的「端口被系统保留」说明。**不含 markdown 标记**。
 * 命中真实保留段时把段报出来（用户才知道是 Hyper-V 那类东西，而不是自己装了什么软件）；
 * 没读到（netsh 要权限 / 非 Windows）时给命令让用户自查，不说"可能就是"。
 */
/**
 * 端口清单的用户可见写法：少就直接列，多了用 `3000~3020` 概览（21 个端口逐个列一行太吵，
 * 用户在 Windows 上看到的第一版正是这样 —— 一整行长串数字，重点全被淹了）。
 */
export function summarizePorts(ports) {
  const list = (ports ?? []).map(Number).filter((p) => Number.isInteger(p) && p > 0).sort((a, b) => a - b)
  if (!list.length) return ''
  if (list.length <= 4) return list.join('、')
  const contiguous = list.every((p, i) => i === 0 || p === list[i - 1] + 1)
  return contiguous ? `${list[0]}~${list[list.length - 1]}` : `${list[0]} 起共 ${list.length} 个端口`
}

/**
 * @param {{ ports?: number[], ranges?: { start: number, end: number }[], envName?: string, platform?: string }} [options]
 */
export function formatReservedNotice({ ports, ranges, envName = 'TOTORO_PORT', platform = 'win32' } = {}) {
  const list = (ports ?? []).filter((p) => Number.isInteger(Number(p)))
  if (!list.length) return []
  const win = platform === 'win32'
  const hit = new Map()
  for (const p of list) {
    const r = findExcludedRange(p, ranges)
    if (r) hit.set(`${r.start}-${r.end}`, r)
  }
  const lines = [`端口 ${summarizePorts(list)} 绑不上，但没有任何程序在监听它们 —— 这些端口被系统保留（排除）了。`]
  if (hit.size) {
    const spans = [...hit.values()].map((r) => `${r.start}-${r.end}`)
    lines.push(`本机保留段：${spans.join('、')}（TCP）。启用 Hyper-V / WSL2 / Docker 后 Windows 会这样占掉一片端口。`)
  } else if (win) {
    lines.push('判定依据：绑定被拒（EACCES），而 netstat 里这段端口没有 LISTENING 记录。')
    lines.push('自查保留段：netsh interface ipv4 show excludedportrange protocol=tcp')
  } else {
    lines.push('判定依据：绑定被拒（EACCES），而这段时间里没有任何进程在监听。')
    lines.push('本机若指定的端口低于 1024，那是"需要管理员权限"的端口；换到 1024 以上即可。')
  }
  lines.push(
    win
      ? `处理：换一个段外的端口启动，例如  set ${envName}=4100 && totoro-heaven.exe`
      : `处理：换一个段外的端口启动，例如  ${envName}=4100 ./totoro-heaven`,
  )
  lines.push(
    win
      ? '（保留段是动态分配的，重启系统后可能变；与本工具无关，不需要关任何程序。）'
      : '（与本工具无关，不需要关任何程序。）',
  )
  return lines
}


/** 可代关的那一部分（系统进程 / 启动器自己 / 父进程都排除） */
export function filterKillable(groups, { selfPid = 0, parentPid = 0 } = {}) {
  return (groups ?? []).filter(
    (g) => !isProtectedOwner(g.app, g.pid) && g.pid !== Number(selfPid) && g.pid !== Number(parentPid),
  )
}
