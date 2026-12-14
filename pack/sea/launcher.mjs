import { isSea, getAsset } from 'node:sea'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import net from 'node:net'
import { exec } from 'node:child_process'
import { pathToFileURL } from 'node:url'
import * as tar from 'tar'
import { buildBanner } from './banner.mjs'
import { formatLauncherState, parseLauncherState, probeOrder, stateFilePath } from './launcherState.mjs'
import {
  UNKNOWN_APP,
  buildPsOwnerQuery,
  classifyBindError,
  filterKillable,
  formatMissingPorts,
  formatOwnerLines,
  formatReservedNotice,
  groupOwners,
  parseExcludedRanges,
  parseNetstatListeners,
  parsePipeRows,
  parseTasklistCsv,
  skipExcludedRanges,
} from './portOwner.mjs'

const RUNTIME_DIR = path.join(os.tmpdir(), 'totoro-heaven-runtime')
/**
 * 期望端口（可用环境变量覆盖）。**实际端口在运行时才定**：
 * 若它被占用，会自动顺延到下一个可用端口（见 `pickPort`），
 * 并把最终端口写进 `process.env` / 用于打印与打开浏览器。
 */
const PREFERRED_PORT = (() => {
  const n = Number(process.env.TOTORO_PORT)
  return Number.isInteger(n) && n > 0 && n < 65536 ? n : 3000
})()
let PORT = PREFERRED_PORT
const ASSET_KEY = 'app.tar.gz'

/* ===== 端口处理（2026-09-18：修"端口被占就崩"）=====
 * 实测问题：3000 被别的实例/dev 服务占用时，Nitro 直接抛
 * `Error: listen EADDRINUSE: address already in use 127.0.0.1:3000`，
 * 用户只看到一大段栈、程序退出 —— 既没说是端口冲突、也没告诉怎么办。
 * 处理策略（三步，全部是"用户看得懂的行为"）：
 *   ① 该端口上已经跑着**本工具**（探测到页面特征）⇒ 直接打开浏览器、本进程退出（不重复起服务）；
 *   ② 该端口被**别的程序**占用 ⇒ 从 preferred+1 起找一个可用端口，用那个端口启动；
 *   ③ 连续若干端口都被占 ⇒ 打印一句人话再退出。
 */
const numOrNull = (line) => {
  const v = Number(String(line).trim())
  return Number.isInteger(v) && v > 0 && v < 65536 ? v : null
}

/** 该端口上是否已经跑着本工具（用页面特征判断，避免把别人的服务当自己的） */
async function looksLikeOurApp(port) {
  try {
    const ctrl = new AbortController()
    // ⚠️ 2026-09-21（审计）：原先 1200ms —— 冷启动时页面可能还没吐出来，会被判"不是本程序"，
    // 进而在"3000 被自家占用"时顺延出第二个实例（共享同一解包目录 ⇒ 互相踩）。放宽到 3 秒。
    const timer = setTimeout(() => ctrl.abort(), 3000)
    const res = await fetch(`http://127.0.0.1:${port}/`, { signal: ctrl.signal })
    clearTimeout(timer)
    if (!res.ok) return false
    const html = await res.text()
    return html.includes('龙猫天堂') || html.includes('Totoro Heaven')
  } catch {
    return false
  }
}

/**
 * 探测端口：能绑上就是空闲；绑不上**把 errno 带回来**。
 *
 * ⚠️ 2026-12-08（用户 Windows 实测）：原先只回 true/false，于是"绑定被系统拒绝（EACCES）"
 * 和"真被程序占用（EADDRINUSE）"混成一件事 —— 前者根本不是被占，报占用者永远是空。
 * 判据见 `portOwner.mjs` 的 `classifyBindError`。
 */
function probePort(port) {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.once('error', (e) => resolve({ free: false, code: String(e?.code ?? ''), message: String(e?.message ?? '') }))
    srv.once('listening', () => srv.close(() => resolve({ free: true, code: '', message: '' })))
    srv.listen(port, '127.0.0.1')
  })
}

const isPortFree = async (port) => (await probePort(port)).free

/* ===== 退场前的"最后一步"必须等子进程跑完（2026-11-22，E111）=====
 * 用户真机实测：已有一个实例在跑，再双击 EXE ⇒ 打了「已在运行」提示就退出，**浏览器没开**。
 * 根因：`exec('start …')` 是**异步发射**，跟着立刻 `process.exit()` —— Windows Terminal
 * （Win11 默认终端）下父进程一退，伪控制台随之销毁，cmd 子进程还没执行到 `start` 就被连带杀掉；
 * 旧 conhost 下这也是竞态而非保证行为。对照：首次启动的 `openBrowserWhenReady()` 可靠，
 * 因为那里父进程会继续活着做服务。
 * 两道修（行为不变，只把"最后一步"变成**确定发生**）：
 *   ① `openBrowserThenExit`：await 到 cmd 退出再 exit(0)（3 s 兜底防挂）——
 *      浏览器是 ShellExecute 拉起的独立进程，不受本控制台生死影响；
 *   ② `pauseThenExit`：失败路径同理 —— 原先 `exec('pause')` 不等待，控制台可能随父进程
 *      一起消失，**错误信息根本来不及看**；现在父进程撑着控制台直到用户看完按了键（60 s 兜底）。
 */
const openBrowserThenExit = async (url) => {
  await Promise.race([
    new Promise((resolve) => exec(`start ${url}`, () => resolve())),
    new Promise((resolve) => setTimeout(resolve, 3000)),
  ])
  process.exit(0)
}
const pauseThenExit = async (code = 1) => {
  await Promise.race([
    new Promise((resolve) => exec('pause', () => resolve())),
    new Promise((resolve) => setTimeout(resolve, 60000)),
  ])
  process.exit(code)
}

/* ===== 端口占用者：是谁、要不要关（2026-12-07 用户口径）=====
 * 用户口径：「显示哪一个应用占用了这些端口，让用户决定是否进行关闭」。
 * 解析/展示/可关判据在 `./portOwner.mjs`（纯函数、有单测），这里只做三件平台事：
 *   ① 取原始输出（PowerShell → netstat+tasklist 兜底）；② 问 y/N；③ 真的关（taskkill /F）。
 * ⚠️ **绝不自动关**：只关用户当场按 y 确认的那几个进程；非交互终端（探针/脚本）只报不关。
 */
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** 跑一条命令拿 stdout（超时/无输出都返回空串，绝不抛） */
const runCmd = (cmd, timeoutMs = 6000) =>
  new Promise((resolve) => {
    exec(cmd, { timeout: timeoutMs, windowsHide: true, maxBuffer: 8 * 1024 * 1024 }, (_err, stdout) =>
      resolve(String(stdout ?? '')),
    )
  })

/**
 * 查这组端口上各是谁在听。
 * 首选 PowerShell（一次拿 端口/进程名/路径）；被策略禁用或老系统则退回 `netstat -ano` + `tasklist`。
 * ⚠️ PowerShell 输出改成 UTF-8（`[Console]::OutputEncoding`）——否则中文进程名会按 OEM 码页出来变乱码。
 */
async function collectOwners(ports) {
  if (!ports.length) return []
  const ps = buildPsOwnerQuery(Math.min(...ports), Math.max(...ports))
  const rows = parsePipeRows(await runCmd(ps)).filter((r) => ports.includes(r.port))
  if (rows.length) return rows
  const listeners = parseNetstatListeners(await runCmd('netstat -ano -p tcp'), ports)
  if (!listeners.length) return []
  const apps = parseTasklistCsv(await runCmd('tasklist /FO CSV /NH'))
  return listeners.map((r) => ({ ...r, app: apps.get(r.pid) ?? '' }))
}

/** 从首选端口往后找一个空闲端口（找不到返回 0） */
async function firstFreePort() {
  for (let p = PREFERRED_PORT; p <= PREFERRED_PORT + 20; p++) {
    if (await isPortFree(p)) return p
  }
  return 0
}

/**
 * 从 `start` 起找一个能绑的端口，**整段系统保留区直接跳过**。
 *
 * 实测（2026-12-08，用户机器）：Hyper-V 把 2709~3308 连成一片保留段，
 * 原先"从段尾往后试 200 个端口"全落在里头 ⇒ 报出保留段后仍然启动失败。
 * 保留段里的端口没有监听者，逐个 bind 只是白等，所以按段尾跳（`skipExcludedRanges`）。
 * 仍然最多试 200 个**非保留**端口，避免在异常机器上空转。
 */
async function findFreeSkippingReserved(start, ranges) {
  let p = start
  let tried = 0
  while (p > 0 && p < 65536 && tried < 200) {
    const skipped = skipExcludedRanges(p, ranges)
    if (skipped !== p) {
      p = skipped
      continue
    }
    tried++
    const probe = await probePort(p)
    if (probe.free) return p
    /**
     * ⚠️ 只对"真被占（EADDRINUSE）"的端口去问页面特征：
     * 保留段里每个端口都会绑失败，若逐个 `looksLikeOurApp`（3 s 超时）会白等好几分钟。
     * 段外也可能是本工具的上一次实例（上一轮就是这样跳出去的）⇒ 命中就开浏览器，不重复起服务。
     */
    if (classifyBindError(probe.code) === 'in-use' && (await looksLikeOurApp(p))) {
      console.log(`  ℹ 检测到本工具已在 http://localhost:${p}/ 运行，直接打开浏览器（不再重复启动服务）。`)
      await openBrowserThenExit(`http://localhost:${p}/`)
    }
    p++
  }
  return 0
}

/** 问一句 y/N（非 TTY 一律当 N：脚本/探针不许被挂住，更不许代关） */
async function askYesNo(question) {
  if (!process.stdin.isTTY) return false
  process.stdout.write(`${question} [y/N] `)
  return new Promise((resolve) => {
    process.stdin.setEncoding('utf8')
    process.stdin.resume()
    const finish = (v) => {
      process.stdin.pause()
      process.stdin.removeListener('data', onData)
      resolve(v)
    }
    const onData = (chunk) => {
      const s = String(chunk).trim().toLowerCase()
      finish(s === 'y' || s === 'yes')
    }
    process.stdin.once('data', onData)
  })
}

/** 关掉选中的进程（taskkill /F 会连它的窗口一起结束；失败只忽略，不中断启动流程） */
async function closeOwners(groups) {
  for (const g of groups) await runCmd(`taskkill /PID ${g.pid} /F`, 5000)
  await sleep(700)
  return groups
}

async function pickPort() {
  /**
   * ⚠️ **2026-09-21 结构性修复（审计 B3）**：**探测整个候选端口段**，而不是只看首选端口。
   *
   * 原先只探 3000：若 3000 被别的程序占用、本程序已顺延到 3001，用户再双击一次时 3000 上不是我们的服务
   * ⇒ 起**第二个实例**；而第二个实例启动时会清空并重解包**共享目录**（`%TEMP%\totoro-heaven-runtime`）
   * ⇒ 正在服务的第一个实例开始偶发 500/`ERR_MODULE_NOT_FOUND`。
   * 判据：**"本工具是否已在运行"必须在整个候选端口段上判断**（空闲端口探测失败是瞬时的，代价可忽略）。
   *
   * 🔴 2026-12-14（待办 20）：段扫描还不够 —— 服务被系统保留段挤到 3309 时，3000~3020 里根本没有自己。
   * 所以先探"上次实际端口"（`./launcherState.mjs`），再做段扫描；命中就开浏览器退出，
   * 否则第二次双击会打第二份 banner、并把共享解包目录 rmSync 重来。
   */
  const running = await findRunningInstance()
  if (running) {
    console.log(`  ℹ 检测到本工具已在 ${running.origin} 运行，直接打开浏览器（不再重复启动服务）。`)
    console.log('  ℹ 原因：同一时间只应运行一个本程序实例（多个实例会共用同一个临时解包目录，可能互相影响）。')
    await openBrowserThenExit(running.origin)
  }
  /** 每个端口"为什么绑不上"（`in-use` / `reserved` / 其它），全占时用来分辨两种完全不同的情况 */
  const blocked = new Map()
  for (let p = PREFERRED_PORT; p <= PREFERRED_PORT + 20; p++) {
    const probe = await probePort(p)
    if (probe.free) {
      if (p !== PREFERRED_PORT) {
        // 顺延时把"3000 上是谁"报出来 —— 用户才知道为什么这次不是 3000
        const first = blocked.get(PREFERRED_PORT)
        if (first?.kind === 'reserved') {
          // 被系统保留的端口没有监听进程：这时候去报"某程序占用"是编的
          console.log(`  ℹ 端口 ${PREFERRED_PORT} 被系统保留（不是程序占用），本次改用 ${p}。`)
        } else {
          const groups = groupOwners(await collectOwners([PREFERRED_PORT]))
          const owner = groups.length ? `（${groups[0].app || UNKNOWN_APP}，PID ${groups[0].pid}）` : ''
          console.log(`  ℹ 端口 ${PREFERRED_PORT} 已被其它程序占用${owner}，本次改用 ${p}。`)
        }
      }
      return p
    }
    blocked.set(p, { kind: classifyBindError(probe.code), code: probe.code })
  }

  const ports = [...blocked.keys()]
  const reserved = ports.filter((p) => blocked.get(p)?.kind === 'reserved')
  const inUse = ports.filter((p) => blocked.get(p)?.kind === 'in-use')
  const unknown = ports.filter((p) => blocked.get(p)?.kind === 'other')

  /**
   * 🆕 2026-12-08：**整段被系统保留**（Windows 排除端口段，Hyper-V / WSL2 / Docker 常见）。
   * 判据：全都不是 EADDRINUSE，而是 EACCES —— 端口不在任何程序手里，问用户"关哪个程序"没有意义。
   * 处理：直接跳到段外找一个能绑的端口（不弹交互），并把保留段报出来。
   */
  if (reserved.length && !inUse.length) {
    const ranges =
      process.platform === 'win32'
        ? parseExcludedRanges(await runCmd('netsh interface ipv4 show excludedportrange protocol=tcp'))
        : []
    console.log(`\n⚠ 端口 ${PREFERRED_PORT}~${PREFERRED_PORT + 20} 都绑不上，但这不是"被程序占用"。`)
    for (const line of formatReservedNotice({ ports, ranges })) console.log(`  ${line}`)
    const from = Math.max(...ports) + 1
    /**
     * 🆕 2026-12-08（Windows 真机）：不能只"往后试 200 个端口" —— 用户机器上 Hyper-V 把
     * 2709~3308 连成一片保留段，3021~3221 全在里头，报完保留段照样起不来。
     * 改成按段尾跳（`skipExcludedRanges`），本机会落到 3309 这种真正能绑的端口。
     */
    const outside = await findFreeSkippingReserved(from, ranges)
    if (outside) {
      console.log(`  ℹ 本次改用段外的 ${outside}（保留段与本工具无关，不需要关任何程序）。`)
      return outside
    }
    console.error(
      `\n启动失败：${PREFERRED_PORT} 往后没有可用端口（保留段 + 占用）。\n` +
        `请用环境变量指定一个空闲端口，例如：\n` +
        `    set TOTORO_PORT=4100 && totoro-heaven.exe\n`,
    )
    await pauseThenExit()
  }

  /** 全占（真被程序占用）：把占用者列出来，由用户决定关不关（用户 2026-12-07 口径） */
  const groups = groupOwners(await collectOwners(ports))
  const lines = formatOwnerLines(groups)
  console.log(
    inUse.length && reserved.length
      ? `\n⚠ 端口 ${PREFERRED_PORT}~${PREFERRED_PORT + 20} 都不可用（${inUse.length} 个被程序占用、${reserved.length} 个被系统保留）。`
      : inUse.length
        ? `\n⚠ 端口 ${PREFERRED_PORT}~${PREFERRED_PORT + 20} 都被其它程序占用了。`
        : `\n⚠ 端口 ${PREFERRED_PORT}~${PREFERRED_PORT + 20} 都不可用（绑定失败，原因未识别）。`,
  )
  if (unknown.length) {
    // 原因不明时把 errno 原样给出来（EADDRNOTAVAIL 之类），比一句"被占用"有用
    const details = unknown.map((p) => `${p}（${blocked.get(p)?.code || '无错误码'}）`).join('、')
    console.log(`  ℹ 绑定失败：${details}`)
  }
  if (reserved.length) {
    // 混合情况：既有程序占着的，也有被系统保留的 —— 后者不该出现在"占用者"里
    console.log(`  ℹ 其中 ${reserved.join('、')} 是被系统保留的（没有监听进程，关不掉也不用关）。`)
  }
  if (lines.length) {
    console.log('\n占用这些端口的程序：')
    for (const line of lines) console.log(`  ${line}`)
    const covered = new Set(groups.flatMap((g) => g.ports))
    // 保留段刚在上一条说明里讲清楚"没有监听者" ⇒ 不能再列进"占用者读不到"，否则前后矛盾
    const missingText = formatMissingPorts(ports.filter((p) => !covered.has(p) && !reserved.includes(p)))
    if (missingText) console.log(`  ${missingText}`)
  } else {
    console.log(`  ${formatMissingPorts(ports)}`)
  }
  const killable = filterKillable(groups, { selfPid: process.pid, parentPid: process.ppid })
  if (killable.length) {
    if (!process.stdin.isTTY) {
      console.log('\n  （当前不是交互终端：不会替你关闭任何进程；请手动关闭后重试。）')
    } else if (await askYesNo('\n是否关闭以上程序后重试？')) {
      const closed = await closeOwners(killable)
      console.log(
        `  ℹ 已请求关闭 ${closed.length} 个进程（${closed.map((g) => `${g.app || UNKNOWN_APP} PID ${g.pid}`).join('、')}）。`,
      )
      const freed = await firstFreePort()
      if (freed) {
        console.log(`  ℹ 端口已释放，本次改用 ${freed}。`)
        return freed
      }
      /**
       * 🆕 混合情况（段里既有程序占着、又有系统保留）：关掉程序后剩下的端口仍绑不上
       * ⇒ 段内再怎么等也变不出空闲，直接跳到段外；否则会误报"关闭后端口仍被占用"。
       *
       * 起点取**窗口内第一个保留端口的起点**，不是窗口末尾：自定义端口或只保留一部分时，
       * 窗口末尾会跳过已经被释放的端口（如 `TOTORO_PORT=2700`、保留段 3009~3108）；没有保留段时退回窗口末尾。
       */
      const ranges =
        process.platform === 'win32'
          ? parseExcludedRanges(await runCmd('netsh interface ipv4 show excludedportrange protocol=tcp'))
          : []
      const reservedStart = Math.min(...reserved, PREFERRED_PORT + 21)
      const outside = await findFreeSkippingReserved(reservedStart, ranges)
      if (outside) {
        console.log(`  ℹ 段内剩余端口被系统保留，本次改用段外的 ${outside}。`)
        return outside
      }
      console.log('  ⚠ 关闭后端口仍被占用（可能被别的程序接手了），请手动检查。')
    }
  } else if (groups.length) {
    console.log('\n  以上进程属于系统进程或启动器自身，不能代关；请手动关闭后重试。')
  }
  console.error(
    `\n启动失败：端口 ${PREFERRED_PORT}~${PREFERRED_PORT + 20} 都被占用了。\n` +
      `请关掉占用这些端口的程序后重试，或用环境变量指定别的端口，例如：\n` +
      `    set TOTORO_PORT=4000 && totoro-heaven.exe\n`,
  )
  await pauseThenExit()
}

/**
 * 🔒 只绑本机 loopback：这个工具会读写**你本人的校园跑凭据**，绝不能被局域网访问。
 * Nitro 的 node-server 预设默认可能绑 0.0.0.0 → 这里显式收紧（用户显式设置 HOST 时不覆盖）。
 * ⚠️ 端口相关环境变量**在 pickPort() 之后**再写（见 main），否则会用到还没确定的 PORT。
 */
process.env.NITRO_HOST = process.env.NITRO_HOST || '127.0.0.1'
process.env.HOST = process.env.HOST || '127.0.0.1'
// NITRO_PORT / PORT 在 pickPort() 确定后写入（见 main）

// 打包脚本会把这行占位符替换为实际版本号
const APP_VERSION = '__APP_VERSION__'

/* ===== 终端横幅：实现在 ./banner.mjs（esbuild 打包时内联；单测与最小化 demo 共用同一份）=====
 * 两个变体：disguised（启动默认，小游戏口径）/ full（作弊码解锁后，与原版逐字一致，见 E88 同期的 §71）。 */
const banner = (variant) => buildBanner({ variant, version: APP_VERSION, port: PORT })

/* ===== 启动锁 + 按 PID 独立的解包压缩包（2026-10-31，E90）=====
 * 实测问题：同一秒内两个实例启动时都会往**共享临时目录**写同一个 `app.tar.gz`，
 * 后写的把先写的读崩（zlib "incorrect data check" / TAR_ABORT，用户看到一屏裸栈）。
 * 已有的单实例检测（pickPort 的端口段扫描）只在**服务开始监听之后**才生效，
 * 而解包发生在监听之前 ⇒ 中间有几秒的竞态窗口。
 * 两道修：
 *   ① 压缩包按 PID 独立命名（`app-<pid>.tar.gz`）—— 并发写同一文件的可能直接消失；
 *   ② `startup.lock`（内含持锁 PID）：第二个实例见锁且对方活着 ⇒ 优雅等待，
 *      等待期间若对方已起好服务（端口段扫描认出页面特征）就**转去打开浏览器并退出**；
 *      持锁进程已死 ⇒ 陈旧锁自动清掉后照常启动。
 * 判据：同时起两个实例 ⇒ 恰好一个起服务，另一个要么退出并打开浏览器、要么打印一句人话，**绝不出现裸栈**。
 */
const LOCK_FILE = path.join(RUNTIME_DIR, 'startup.lock')

/* ===== 上次实际端口记号（2026-12-14，待办 20）=====
 * 端口段扫描只能发现"3000~3020 里的自己"；服务被系统保留段挤到 3309 时它看不见，
 * 于是第二次双击会打第二份 banner、并重解包共享目录。记号文件把"我上次在哪个端口"留下来，
 * 启动时先探它（解析规则与探活顺序见 `./launcherState.mjs`）。
 */
const STATE_FILE = stateFilePath(os.tmpdir())

function readLauncherState() {
  try {
    return parseLauncherState(fs.readFileSync(STATE_FILE, 'utf8'))
  } catch {
    return null
  }
}

/**
 * 记下本次端口。**只在服务真正监听之后写**：解包/构建的窗口由启动锁负责，
 * 提前写反而会让"同时双击两次"里的后者把前者留下的记号覆盖掉（两条记录互相踩）。
 */
function writeLauncherState(port) {
  try {
    fs.writeFileSync(STATE_FILE, formatLauncherState({ port, origin: `http://localhost:${port}/`, pid: process.pid }))
  } catch {
    /* 写不了（权限/杀软）不影响启动：只是退回端口段扫描 */
  }
}

/**
 * 找出"已经在跑的本工具"。
 * 先探上次实际端口（可能落在 3000~3020 之外），再探候选段；命中返回它的 origin。
 * `quick` 只探两项，给持锁等待期的高频轮询用。
 */
async function findRunningInstance({ quick = false } = {}) {
  const state = readLauncherState()
  for (const p of probeOrder({ statePort: state?.port, preferred: PREFERRED_PORT, span: quick ? 0 : 20 })) {
    if (await looksLikeOurApp(p)) return { port: p, origin: state?.port === p ? state.origin : `http://localhost:${p}/` }
  }
  return null
}

function pidAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

async function acquireStartupLock() {
  for (let attempt = 0; ; attempt++) {
    // 等待期间对方可能已把服务起起来（解包完就监听了）⇒ 直接打开浏览器退出，**绝不继续解包**
    if (attempt > 0 && attempt % 2 === 0) {
      const running = await findRunningInstance({ quick: true })
      if (running) {
        console.log(`  ℹ 本工具已在 ${running.origin} 运行，直接打开浏览器。`)
        await openBrowserThenExit(running.origin)
      }
    }
    try {
      // 'wx'：独占创建；已存在则抛 EEXIST ⇒ 走等待分支
      const fd = fs.openSync(LOCK_FILE, 'wx')
      fs.writeSync(fd, String(process.pid))
      fs.closeSync(fd)
      return attempt // 返回等待了几轮（0 = 没等过，下面用作"要不要做缓冲复查"的依据）
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
      let holder = 0
      try {
        holder = Number(fs.readFileSync(LOCK_FILE, 'utf8').trim())
      } catch {
        /* 锁刚被释放 ⇒ 下轮重试创建 */
      }
      // holder 为 NaN/0（锁文件被截断/损坏，§73）视同陈旧锁：清掉照常启动，不许因此卡死启动
      if (!holder || !pidAlive(holder)) {
        // 持锁进程已死（如上一次被强杀）⇒ 陈旧锁，清掉后照常启动
        fs.rmSync(LOCK_FILE, { force: true })
        continue
      }
      if (attempt === 0) {
        console.log('  ℹ 检测到另一个实例正在启动（解包资源中），等待它完成…')
      }
      if (attempt >= 60) {
        console.error('启动失败：另一个实例长时间未完成启动。请关闭所有本程序窗口后重试；')
        console.error('若反复出现，删除这个临时目录后再试：  %TEMP%\\totoro-heaven-runtime')
        await pauseThenExit()
      }
      await new Promise((r) => setTimeout(r, 500))
    }
  }
}

function releaseStartupLock() {
  try {
    const holder = Number(fs.readFileSync(LOCK_FILE, 'utf8').trim())
    if (holder === process.pid) fs.rmSync(LOCK_FILE, { force: true })
  } catch {
    /* 没有锁可放（例如启动早期就失败）—— 尽力而为 */
  }
}

async function extractAssets() {
  if (!fs.existsSync(RUNTIME_DIR)) fs.mkdirSync(RUNTIME_DIR, { recursive: true })
  const waitedAttempts = await acquireStartupLock()
  /**
   * ⚠️ 先清掉上一次解出来的 `server/` 与 `public/` 再解包：
   * 否则新版本与旧版本的残留会**混在同一个目录**里（实测：升到 1.1.9 后 temp 里仍留着 1.1.6 的贺图等文件），
   * 既占磁盘、也可能让"看到的页面"和"当前版本"不一致。`tar.x` 只覆盖同名文件、不会删除已消失的文件。
   * ⚠️ 这段必须持锁执行（E90）：两个实例同时 rmSync + 解包到同一目录会互相踩。
   * ⚠️ 锁**在这里不放** —— 一直握到 main() 里服务真正监听之后才放（E90 实测：放早了，
   *    第二个实例会在"对方刚放锁、还没监听"的窗口里把对方**正在服务的** server/ 清掉 ⇒ 500）。
   */
  // 刚等来的锁：对方刚放锁、可能还在 import→listen 的路上 ⇒ 给 1.2s 缓冲再确认一次；
  // 若对方已监听，直接打开浏览器退出（绝不 rmSync 对方正在服务的目录）。没等过锁 ⇒ 不用缓冲。
  if (waitedAttempts > 0) {
    await new Promise((r) => setTimeout(r, 1200))
    const running = await findRunningInstance()
    if (running) {
      releaseStartupLock()
      console.log(`  ℹ 本工具已在 ${running.origin} 运行（另一个实例先启动完了），直接打开浏览器。`)
      await openBrowserThenExit(running.origin)
    }
  }
  for (const sub of ['server', 'public']) {
    try {
      fs.rmSync(path.join(RUNTIME_DIR, sub), { recursive: true, force: true })
    } catch {
      /* 尽力而为：删不掉（例如被占用）也不影响本次启动，继续解包覆盖即可 */
    }
  }
  /**
   * 压缩包必须**全局唯一命名**，且**绝不删别人正在用的包**。
   *
   * 实测（2026-12-09，用户 Windows 报）：同一条 EXE 连开几次，偶发
   * `TAR_ABORT / incorrect data check`（gzip CRC 对不上）后直接退出，**原样再开一次就好**。
   * 旧写法有两处隐患：
   *   ① 解包**之前**把目录里其它 `app-<pid>.tar.gz` 一并删掉 —— 只要两个实例短暂共存
   *      （上一个被 `taskkill /F` 还没散干净、或 PID 复用），就可能删掉/截断**正在被读取**的包；
   *   ② 只按 PID 命名 ⇒ 复用 PID 时会撞上上一次留下的半截文件。
   * 现在：唯一名字（PID + 时间 + 随机）+ 写完校验长度 + 解包失败**自动重写重试一次**；
   * 清理只清"久未改动"的旧包（一次解包不到 1 s，10 分钟阈值足够安全），不再"不是我的就删"。
   */
  const buf = Buffer.from(getAsset(ASSET_KEY))
  cleanStaleArchives()
  const archive = writeArchive(buf)
  try {
    await tar.x({ file: archive, cwd: RUNTIME_DIR })
  } catch (first) {
    // 坏包也可能是磁盘/杀软瞬时干扰：重写一份再解，仍失败才认栽（把原始错误抛出去）
    console.warn(`  ⚠ 解包失败（${first?.message ?? first}），重写压缩包重试一次…`)
    const retry = writeArchive(buf)
    try {
      await tar.x({ file: retry, cwd: RUNTIME_DIR })
    } finally {
      rmQuiet(retry)
    }
  } finally {
    rmQuiet(archive)
  }
}

/** 旧包清理阈值：一次解包 < 1 s，10 分钟只可能是"上个实例留下的" */
const ARCHIVE_TTL_MS = 10 * 60 * 1000

function rmQuiet(p) {
  try {
    fs.rmSync(p, { force: true })
  } catch {
    /* 正在被别的实例读 / 已被删：都不影响本次启动 */
  }
}

/**
 * 清理**久未改动**的临时压缩包（含旧命名 `app-<pid>.tar.gz`）。
 * ⚠️ 判据是 mtime 而不是"名字不是我的"——后者正是 2026-12-09 那个 `incorrect data check` 的成因。
 */
function cleanStaleArchives() {
  let names = []
  try {
    names = fs.readdirSync(RUNTIME_DIR)
  } catch {
    return
  }
  const now = Date.now()
  for (const f of names) {
    if (!/^app-\d+(-\w+)?\.tar\.gz$/.test(f)) continue
    const p = path.join(RUNTIME_DIR, f)
    try {
      if (now - fs.statSync(p).mtimeMs < ARCHIVE_TTL_MS) continue
      fs.rmSync(p, { force: true })
    } catch {
      /* 正在用/已被删：跳过 */
    }
  }
}

/** 写一份唯一命名的压缩包并校验长度，返回路径（写不完整就再写一次，仍不对则明确报错） */
function writeArchive(buf) {
  const unique = `${process.pid}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  const p = path.join(RUNTIME_DIR, `app-${unique}.tar.gz`)
  fs.writeFileSync(p, buf)
  if (fs.statSync(p).size !== buf.length) {
    fs.writeFileSync(p, buf)
    const again = fs.statSync(p).size
    if (again !== buf.length) {
      throw new Error(`临时压缩包写入不完整：期望 ${buf.length} 字节，实际 ${again} 字节（${p}）`)
    }
  }
  return p
}

function openBrowserWhenReady() {
  const probe = setInterval(() => {
    fetch(`http://127.0.0.1:${PORT}/`)
      .then((r) => {
        if (r.ok) {
          clearInterval(probe)
          exec(`start http://localhost:${PORT}/`)
        }
      })
      .catch(() => {
        /* server not ready yet */
      })
  }, 500)
}

async function main() {
  if (!isSea()) {
    console.error('此 EXE 须以打包后的 SEA 单文件运行（直接双击即可）。')
    process.exit(1)
  }
  // ① 先定端口（可能顺延；若已有本工具在跑就直接打开浏览器并退出）
  PORT = await pickPort()
  /**
   * ⚠️ 2026-09-20 审计修复（端口必须**强制覆盖**）：原先写 `process.env.NITRO_PORT || String(PORT)`，
   * 只要父进程/shell 里残留 `NITRO_PORT`（或 Windows 用户环境变量里设过，含无效空串），
   * 服务就会绑那个**旧端口**，而横幅与自动打开的浏览器用的是本次 `pickPort()` 选出的端口
   * ⇒ 用户看到"白页 / 打不开"，甚至点开的是**别的程序**。
   * 期望端口的唯一入口是 `TOTORO_PORT`（`pickPort` 已经消费它），这里不再给外部变量留后门。
   */
  process.env.NITRO_PORT = String(PORT)
  process.env.PORT = String(PORT)
  // ② 横幅要显示**实际**端口，所以放到定端口之后再打印；启动即**伪装口径**（§71）
  console.log(banner('disguised'))
  // 2026-12-07 用户口径：打包版默认安静，想看后台流程时才用 TOTORO_CONSOLE_LOG=1 打开
  if (String(process.env.TOTORO_CONSOLE_LOG ?? '').trim() === '1') {
    console.log('  ℹ 终端日志已开启（TOTORO_CONSOLE_LOG=1）：后台动作会打印在下面（内容已脱敏）。')
  }
  await extractAssets()
  // ②.5 解包期间的竞态收口（E90）：解包要几秒，这期间另一个实例可能已把服务起了起来
  //    （我们手里的 PORT 是解包**之前**选的）。重扫一遍：是我们 ⇒ 打开浏览器优雅退出；
  //    端口被别的程序占了 ⇒ 换下一个可用端口再起（横幅已打、以提示行为准）。
  const alreadyUp = await findRunningInstance()
  if (alreadyUp) {
    releaseStartupLock()
    console.log(`  ℹ 本工具已在 ${alreadyUp.origin} 运行（另一个实例先启动完了），直接打开浏览器。`)
    await openBrowserThenExit(alreadyUp.origin)
  }
  if (!(await isPortFree(PORT))) {
    for (let p = PORT + 1; p <= PREFERRED_PORT + 20; p++) {
      if (await isPortFree(p)) {
        console.log(`  ℹ 端口 ${PORT} 在解包期间被其它程序占用，本次改用 ${p}。`)
        PORT = p
        process.env.NITRO_PORT = String(PORT)
        process.env.PORT = String(PORT)
        break
      }
    }
  }
  const entry = path.join(RUNTIME_DIR, 'server', 'index.mjs')
  console.log(`Server assets ready at ${RUNTIME_DIR}`)
  openBrowserWhenReady()
  // ③ 解锁通知钩子（§71，2026-10-31 用户要求）：浏览器端在游戏里输入作弊码后，
  //    本地服务（与 launcher **同进程**，见下面这行的 in-process import）调用这个钩子，
  //    终端此时才打印与原版逐字一致的完整横幅（「阳光跑助手 · 本地 Web 服务」）。
  //    幂等：作弊码可反复输、页面可刷新，只打一次；dev（npm run dev）不经过 launcher ⇒ 钩子不存在、自然空转。
  let unlockAnnounced = false
  globalThis.__TOTORO_ON_UNLOCK__ = () => {
    if (unlockAnnounced) return
    unlockAnnounced = true
    console.log(banner('full'))
  }
  await import(pathToFileURL(entry).href)
  // 服务真监听之后刷新一次（此时 origin 已确定）
  writeLauncherState(PORT)
  // ④ 服务已监听（E90）：到这里才放启动锁 —— 之后的第二个实例会被 pickPort 的
  //    "已在运行"路径接走，不会再有"解包竞态/清掉对方正在服务的目录"。
  releaseStartupLock()
}

main().catch(async (e) => {
  releaseStartupLock()
  console.error('启动失败:', e)
  await pauseThenExit()
})
