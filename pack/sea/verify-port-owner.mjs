/**
 * Windows 特殊探针：**端口占用者识别 + "系统保留段"判定**（2026-12-08）
 *
 * 为什么单独一条：Windows 上有两样东西在 mac 上跑不出来 ——
 *   ① `netsh interface ipv4 show excludedportrange protocol=tcp`（排除端口段，本工具会拿它解释"为什么绑不上"）；
 *   ② `Get-NetTCPConnection` / `netstat -ano` / `tasklist` 的真实输出与码页。
 * 本探针**用真机真命令**验这三条链，并在 `pack/sea/build-sea.ps1` 的打包前置闸里跑一遍
 * （产出 EXE 之前就把"打出来也报不出占用者"的情况拦下）。
 *
 * 覆盖的判据（全部可执行）：
 *   A. netsh 表格能解析成 `{start,end}`（解析器不吞不编）；
 *   B. 空闲端口能绑 ⇒ `free`；被占端口 ⇒ `in-use`；**排除端口段里的端口 ⇒ `reserved`**；
 *   C. 启动器用的那条 PowerShell（`buildPsOwnerQuery`）能读到自己刚起的监听者（PID + 进程名）；
 *   D. netstat+tasklist 兜底同样能读到（PowerShell 被策略禁用时的唯一退路）；
 *   E. 用户可见文案：报端口/进程名/PID、无 markdown、留"被系统保留"的说明。
 *
 * 用法：node pack/sea/verify-port-owner.mjs
 * 退出码：0 全绿 / 1 有红项 / 2 不是 Windows（本探针只在 Windows 有意义）
 */
import { exec } from 'node:child_process'
import net from 'node:net'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import {
  buildPsOwnerQuery,
  classifyBindError,
  formatOwnerLines,
  formatReservedNotice,
  groupOwners,
  parseExcludedRanges,
  parseNetstatListeners,
  parsePipeRows,
  parseTasklistCsv,
} from './portOwner.mjs'

let pass = 0
let fail = 0
const check = (name, ok, extra = '') => {
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${name}${extra ? ' :: ' + extra : ''}`)
  ok ? pass++ : fail++
}

/** 跑一条命令拿 stdout（超时/失败都返回空串，绝不抛） */
const runCmd = (cmd, timeoutMs = 8000) =>
  new Promise((resolve) => {
    exec(cmd, { timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (_err, stdout) =>
      resolve(String(stdout ?? '')),
    )
  })

const probePort = (port) =>
  new Promise((resolve) => {
    const srv = net.createServer()
    srv.once('error', (e) => resolve({ free: false, code: String(e?.code ?? '') }))
    srv.once('listening', () => srv.close(() => resolve({ free: true, code: '' })))
    srv.listen(port, '127.0.0.1')
  })

async function findFreePort(from = 45100, to = 45300) {
  for (let p = from; p <= to; p++) if ((await probePort(p)).free) return p
  return 0
}

/** 起一个监听者（子进程），等它打印 listening 行 */
function startListener(port) {
  return new Promise((resolve) => {
    const proc = spawn(process.execPath, [join(import.meta.dirname, 'probe-listener.mjs'), String(port)], {
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let out = ''
    const timer = setTimeout(() => resolve({ proc, ready: false, out }), 8000)
    proc.stdout.on('data', (d) => {
      out += String(d)
      if (/listening /.test(out)) {
        clearTimeout(timer)
        resolve({ proc, ready: true, out })
      }
    })
    proc.once('error', () => {
      clearTimeout(timer)
      resolve({ proc, ready: false, out })
    })
  })
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

if (process.platform !== 'win32') {
  console.log('本探针只在 Windows 上有意义（netsh / Get-NetTCPConnection / tasklist）。')
  process.exit(2)
}

console.log('== Windows 端口探针 ==')

// ---------------------------------------------------------------- A. netsh 排除端口段
console.log('\n[A] netsh 排除端口段')
const netshRaw = await runCmd('netsh interface ipv4 show excludedportrange protocol=tcp')
const ranges = parseExcludedRanges(netshRaw)
check('netsh 有输出（命令可用，未被策略拦）', netshRaw.trim().length > 0, `${netshRaw.trim().split(/\r?\n/).length} 行`)
check('排除端口段能解析成 {start,end}', Array.isArray(ranges), `解析出 ${ranges.length} 段`)
check('每段 start ≤ end 且都在合法端口范围', ranges.every((r) => r.start > 0 && r.end >= r.start && r.end < 65536))
if (ranges.length) console.log(`      保留段：${ranges.map((r) => `${r.start}-${r.end}`).join('、')}`)

// ---------------------------------------------------------------- B. 绑定失败的归类
console.log('\n[B] 绑定失败归类（free / in-use / reserved）')
const freePort = await findFreePort()
check('找到空闲端口', freePort > 0, String(freePort))
const freeProbe = await probePort(freePort)
check('空闲端口 ⇒ free', freeProbe.free && classifyBindError(freeProbe.code) === 'other')

const listener = await startListener(freePort)
check('监听者已起（占住这个端口）', listener.ready, listener.out.trim())
const busyProbe = await probePort(freePort)
check('被占端口 ⇒ EADDRINUSE ⇒ in-use', busyProbe.code === 'EADDRINUSE' && classifyBindError(busyProbe.code) === 'in-use', busyProbe.code)

let reservedChecked = 0
for (const r of ranges) {
  // 只试保留段的头一个端口；命不中（被别人 SO_EXCLUSIVEADDRUSE 之类）就继续试下一段
  const p = r.start
  const probe = await probePort(p)
  if (probe.free) continue
  reservedChecked++
  check(`保留段 ${r.start}-${r.end} 的 ${p} ⇒ EACCES ⇒ reserved`, probe.code === 'EACCES' && classifyBindError(probe.code) === 'reserved', probe.code)
  break
}
if (!reservedChecked) console.log('  SKIP 本机没有排除端口段（或段首端口恰好可绑）—— 该分支由 mac 探针的 1000~1020 用例覆盖')

// ---------------------------------------------------------------- C. 启动器那条 PowerShell
console.log('\n[C] PowerShell 查占用者（启动器实际调用的命令）')
const psRows = parsePipeRows(await runCmd(buildPsOwnerQuery(freePort, freePort))).filter((r) => r.port === freePort)
check('读到一条监听记录', psRows.length === 1, JSON.stringify(psRows))
check('PID = 监听者 PID', psRows[0]?.pid === listener.proc.pid, `命令行 ${listener.proc.pid} / 解析 ${psRows[0]?.pid}`)
check('进程名是 node', /^node/i.test(String(psRows[0]?.app ?? '')), String(psRows[0]?.app ?? ''))

// ---------------------------------------------------------------- D. netstat + tasklist 兜底
console.log('\n[D] netstat + tasklist 兜底（PowerShell 被禁用时的唯一退路）')
const netstatRows = parseNetstatListeners(await runCmd('netstat -ano -p tcp'), [freePort])
const apps = parseTasklistCsv(await runCmd('tasklist /FO CSV /NH'))
const fallback = netstatRows.map((r) => ({ ...r, app: apps.get(r.pid) ?? '' }))
check('netstat 读到监听行', netstatRows.length >= 1, JSON.stringify(netstatRows.slice(0, 3)))
check('PID 对得上', fallback.some((r) => r.pid === listener.proc.pid), fallback.map((r) => r.pid).join(','))
check('tasklist 能补出进程名', fallback.some((r) => r.pid === listener.proc.pid && /^node/i.test(r.app)), JSON.stringify(fallback))

// ---------------------------------------------------------------- E. 用户可见文案
console.log('\n[E] 用户可见文案')
const groups = groupOwners(fallback.filter((r) => r.pid === listener.proc.pid))
const ownerLines = formatOwnerLines(groups)
// tasklist 给的是 `node.exe`、PowerShell 给的是 `node` —— 两条来路都算对，别把 `.exe` 当红
check('占用者行带端口 / 进程名 / PID', /端口 \d+ ← node(?:\.exe)?（PID \d+）/.test(ownerLines[0] ?? ''), ownerLines[0] ?? '')
check('占用者行没有 markdown 标记', ownerLines.every((l) => !l.includes('**') && !l.includes('`')))
// 用「真被保留的那个端口」组文案：机器上的保留段不一定从 3000 起（实测 3000 落在第 3 段）
const shownPort = ranges.length ? ranges[0].start : 3000
const reservedText = formatReservedNotice({ ports: [shownPort], ranges }).join('\n')
check('保留说明不带 markdown', !reservedText.includes('**') && !reservedText.includes('`'))
check('保留说明给了换端口的办法', reservedText.includes('TOTORO_PORT'))
if (ranges.length) check('保留说明报出真实保留段', reservedText.includes(`${ranges[0].start}-${ranges[0].end}`), `${ranges[0].start}-${ranges[0].end}`)

listener.proc.kill()
await sleep(500)
check('监听者已退出、端口已释放', (await probePort(freePort)).free)

console.log(`\n=== 通过 ${pass} / 失败 ${fail} ===`)
process.exit(fail ? 1 : 0)
