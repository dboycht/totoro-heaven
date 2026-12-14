/**
 * assemble-local.mjs —— 本机「可点击运行」更新件：一条命令重建 + 自检（macOS，2026-12-04）
 *
 * 用户口径：**每轮开发都在本机留一份最新的、能双击跑起来的更新件**；版本一更新就把这份目录
 * 整体替换成新版本的信息。本脚本就是那一条命令（`npm run mac:local`）。
 *
 * ## 产物形态（固定路径，就地替换）
 *   `dist/totoro-heaven-mac-latest/`（**永远这一条路径**，不按版本号堆目录）
 *     README-Mac.txt                 ← 源文件 `pack/mac/README-Mac.txt`，标题版本按当前版本号改写
 *     版本信息.txt                    ← 版本号 / 生成时间 / 入口 / 自检结论（本脚本写，每次替换）
 *     package.json                   ← 项目 `package.json`（启动器运行时读版本号的单一来源）
 *     pack/mac/totoro-heaven-mac.command   ← **双击入口**（0755）
 *     pack/mac/launch.mjs            ← 启动器（端口探测 / 单实例 / 只绑 loopback）
 *     pack/sea/banner.mjs            ← launch.mjs 的依赖（横幅单一来源）
 *     pack/sea/portOwner.mjs         ← launch.mjs 的依赖（端口占用者解析 / 可关判定）
 *     pack/sea/launcherState.mjs     ← launch.mjs 的依赖（上次实际端口记号 / 单实例探活顺序）
 *     .output/                       ← `npm run build` 产物（自包含，无需 node_modules）
 *
 * ⚠️ 这是**本地开发态**更新件，不是发布物：版本号 = `package.json` 的开发版本号，
 *    版本页显示「开发中版本（…）」属预期。发布用的包仍走 `HANDOVER.md` §6 的流程（另有版本号目录），
 *    两者互不覆盖：本脚本只碰 `dist/totoro-heaven-mac-latest/`。
 *
 * ## 执行顺序（先构建、后替换：构建失败时上一份好件原样保留）
 *   ① `npm run build`（`--skip-build` 可跳过，复用现有 `.output`）
 *   ② 拼装到 `dist/totoro-heaven-mac-latest/`（先清目录再逐项复制，跳过 `.DS_Store`）
 *   ③ 自检：把整包复制到 `.tmp/local-artifact-selftest/` **隔离启动**（不依赖仓库 node_modules），
 *      轮询到 HTTP 200 + 页面特征命中才算过；随后杀进程、删暂存目录（`--no-selftest` 可跳过）
 *
 * 用法：
 *   npm run mac:local                  # 构建 + 拼装 + 自检（每轮版本更新的标准动作）
 *   npm run mac:local -- --skip-build  # 只重拼装（`.output` 已是最新时）
 *   npm run mac:local -- --no-selftest # 只构建 + 拼装，不启动自检
 * 退出码：0 = 更新件已就绪且自检通过；非 0 = 未就绪（原更新件保持不动或已报错）
 */
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '..', '..')
const DIST = path.join(ROOT, 'dist')
const ARTIFACT = path.join(DIST, 'totoro-heaven-mac-latest')
const SELFTEST_DIR = path.join(ROOT, '.tmp', 'local-artifact-selftest')
const OUTPUT = path.join(ROOT, '.output')
const OUTPUT_ENTRY = path.join(OUTPUT, 'server', 'index.mjs')
const README_SRC = path.join(ROOT, 'pack', 'mac', 'README-Mac.txt')

/** 整包逐项白名单：[源（相对仓库根）, 包内目标（相对包根）] —— 与发布包同一张清单 */
const COPY_FILES = [
  ['pack/mac/totoro-heaven-mac.command', 'pack/mac/totoro-heaven-mac.command'],
  ['pack/mac/launch.mjs', 'pack/mac/launch.mjs'],
  ['pack/sea/banner.mjs', 'pack/sea/banner.mjs'],
  ['pack/sea/portOwner.mjs', 'pack/sea/portOwner.mjs'],
  ['pack/sea/launcherState.mjs', 'pack/sea/launcherState.mjs'],
  ['package.json', 'package.json'],
]

const argv = process.argv.slice(2)
const SKIP_BUILD = argv.includes('--skip-build')
const SKIP_SELFTEST = argv.includes('--no-selftest')
const SELFTEST_TIMEOUT_MS = 90_000
const SELFTEST_PORT_START = 3199

/* ===== 小工具 ===== */

function readVersion() {
  return String(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version ?? '')
}

/** 本机真实日期时间（不用 TZ=UTC；日期一律现读，不写死） */
function nowLocal() {
  const r = spawnSync('date', ['+%Y-%m-%d %H:%M'], { encoding: 'utf8' })
  return (r.stdout || '').trim() || new Date().toISOString()
}

/** 递归复制，跳过 macOS 的 `.DS_Store`（与发布包 zip 的排除口径一致） */
function copyTree(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.cpSync(from, to, {
    recursive: true,
    filter: (src) => path.basename(src) !== '.DS_Store',
  })
}

/** 目录体积 / 文件数（只用于打印给人看） */
function statTree(dir) {
  let bytes = 0
  let files = 0
  const walk = (d) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name)
      if (e.isDirectory()) walk(p)
      else {
        files++
        try {
          bytes += fs.statSync(p).size
        } catch {
          /* 复制期间的瞬时文件：忽略 */
        }
      }
    }
  }
  walk(dir)
  return { bytes, files }
}

const mb = (n) => (n / 1024 / 1024).toFixed(1) + ' MB'

function isPortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer()
    srv.once('error', () => resolve(false))
    srv.once('listening', () => srv.close(() => resolve(true)))
    srv.listen(port, '127.0.0.1')
  })
}

async function pickFreePort(start) {
  for (let p = start; p < start + 50; p++) {
    if (await isPortFree(p)) return p
  }
  return null
}

/* ===== ① 构建 ===== */

function build() {
  if (SKIP_BUILD && fs.existsSync(OUTPUT_ENTRY)) {
    console.log('  ℹ --skip-build：跳过 `npm run build`，复用现有 .output')
    return true
  }
  console.log('  ▶ npm run build（约 1 分钟）…')
  const r = spawnSync('npm', ['run', 'build'], { cwd: ROOT, stdio: 'inherit' })
  if (r.status !== 0) {
    console.error(`\n❌ 构建失败（npm run build 退出码 ${r.status}）—— 未改动现有的更新件。`)
    return false
  }
  if (!fs.existsSync(OUTPUT_ENTRY)) {
    console.error(`\n❌ 构建完成但找不到产物：${OUTPUT_ENTRY}`)
    return false
  }
  return true
}

/* ===== ② 拼装（就地替换 dist/totoro-heaven-mac-latest/）===== */

function assemble(version) {
  // 删除前的安全核验：解析出来的绝对路径必须正好是预期的那一条，绝不误删
  const expected = path.join(ROOT, 'dist', 'totoro-heaven-mac-latest')
  if (path.resolve(ARTIFACT) !== path.resolve(expected) || path.basename(ARTIFACT) !== 'totoro-heaven-mac-latest') {
    throw new Error(`拒绝删除：拼装目录不是预期路径（${ARTIFACT}）`)
  }
  console.log(`  ▶ 拼装 → ${ARTIFACT}`)
  fs.rmSync(ARTIFACT, { recursive: true, force: true })
  fs.mkdirSync(ARTIFACT, { recursive: true })

  for (const [src, dst] of COPY_FILES) {
    const s = path.join(ROOT, src)
    if (!fs.existsSync(s)) throw new Error(`拼装缺少源文件：${s}`)
    copyTree(s, path.join(ARTIFACT, dst))
  }
  copyTree(OUTPUT, path.join(ARTIFACT, '.output'))
  fs.chmodSync(path.join(ARTIFACT, 'pack', 'mac', 'totoro-heaven-mac.command'), 0o755)

  // README：源文件照抄，只把**标题行的版本号**改成本轮版本（其余文案不碰）
  const readme = fs.readFileSync(README_SRC, 'utf8')
  const nl = readme.indexOf('\n')
  const title = `龙猫天堂（totoro-heaven）macOS 版 ${version}`
  fs.writeFileSync(path.join(ARTIFACT, 'README-Mac.txt'), title + readme.slice(nl), 'utf8')

  // 版本信息：给人一眼看出这份是什么、什么时候生成的、怎么替换
  fs.writeFileSync(
    path.join(ARTIFACT, '版本信息.txt'),
    [
      `龙猫天堂 · 本机更新件（${version} 预发布）`,
      '================================================',
      `版本号：${version}`,
      `生成时间：${nowLocal()}`,
      '来源：本机开发副本（code/open/totoro-heaven）',
      '入口：双击 pack/mac/totoro-heaven-mac.command',
      '停止：在启动它的那个终端窗口按 Ctrl+C',
      '说明：每轮版本更新由 `npm run mac:local` 整体替换本目录；',
      '      版本号 = 项目 package.json 的版本号；版本页内容读 releaseArt 的当前版本条目。',
      '      发布动作（tag / Release / 对外附件）仍由用户触发，本目录不是发布物。',
      '',
    ].join('\n'),
    'utf8',
  )
  return statTree(ARTIFACT)
}

/* ===== ③ 隔离自检（复制到 .tmp 后按包内结构启动）===== */

function stopChild(child) {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve()
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL')
      } catch {
        /* 已经没了 */
      }
      resolve()
    }, 5000)
    child.once('exit', () => {
      clearTimeout(timer)
      resolve()
    })
    try {
      child.kill('SIGTERM')
    } catch {
      clearTimeout(timer)
      resolve()
    }
  })
}

async function selfTest() {
  const port = await pickFreePort(SELFTEST_PORT_START)
  if (!port) {
    return { ok: false, detail: `端口 ${SELFTEST_PORT_START}~${SELFTEST_PORT_START + 49} 都被占用，无法自检` }
  }
  fs.rmSync(SELFTEST_DIR, { recursive: true, force: true })
  fs.mkdirSync(SELFTEST_DIR, { recursive: true })
  console.log(`  ▶ 隔离自检：复制整包 → ${SELFTEST_DIR}，端口 ${port}`)
  copyTree(ARTIFACT, SELFTEST_DIR)

  const cmd = path.join(SELFTEST_DIR, 'pack', 'mac', 'totoro-heaven-mac.command')
  const child = spawn(cmd, [], {
    cwd: SELFTEST_DIR,
    env: { ...process.env, TOTORO_PORT: String(port), TOTORO_NO_BROWSER: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  let log = ''
  child.stdout.on('data', (d) => {
    log += String(d)
  })
  child.stderr.on('data', (d) => {
    log += String(d)
  })

  let ok = false
  let title = ''
  let detail = ''
  const deadline = Date.now() + SELFTEST_TIMEOUT_MS
  while (Date.now() < deadline && child.exitCode === null) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/`)
      if (res.ok) {
        const html = await res.text()
        const m = html.match(/<title>([^<]*)<\/title>/)
        title = m ? m[1].trim() : ''
        if (html.includes('龙猫天堂') || html.includes('Totoro Heaven')) {
          // HTTP 200 + 标题只能证明"服务活着"，不能证明**客户端能挂载**：
          // dev 形态的 .output 会把 <script> 指向 Vite dev 的绝对路径（/@vite/client、
          // /_nuxt/<本机绝对路径>/...），独立起服务时这些模块 404 ⇒ <div id="__nuxt"> 永远为空 ⇒ 白屏。
          // 所以必须再逐个拉一遍入口模块，任一非 2xx 就判不合格。
          const moduleError = await checkClientModules(html, port)
          if (moduleError) {
            detail = moduleError
            break
          }
          ok = true
          break
        }
      }
    } catch {
      /* 服务还没起来 */
    }
    await new Promise((r) => setTimeout(r, 600))
  }
  const exitedEarly = child.exitCode !== null && !ok && !detail
  await stopChild(child)
  fs.rmSync(SELFTEST_DIR, { recursive: true, force: true })

  if (ok) return { ok, port, title }
  const tail = log.trim().split('\n').slice(-12).join('\n')
  return {
    ok: false,
    port,
    detail: detail || (exitedEarly ? '启动进程提前退出' : `等待 ${SELFTEST_TIMEOUT_MS / 1000}s 未就绪`),
    logTail: tail,
    log,
  }
}

/** 逐个拉首页引用的入口模块；返回第一条错误描述，全通返回 '' */
async function checkClientModules(html, port) {
  const refs = [...html.matchAll(/(?:src|href)="(\/_nuxt\/[^"]+)"/g)].map((m) => m[1])
  if (refs.length === 0) return '首页没有引用任何 /_nuxt/ 模块（产物不完整）'
  const stale = refs.find((r) => r.includes('@vite') || r.includes('/node_modules/'))
  if (stale) return `产物是 dev 形态（引用了 ${stale}），独立服务下必然白屏；请重跑完整构建`
  for (const ref of refs) {
    const res = await fetch(`http://127.0.0.1:${port}${ref}`)
    if (!res.ok) return `客户端模块 ${res.status}：${ref}`
  }
  return ''
}

/* ===== 主流程 ===== */

async function main() {
  if (process.platform !== 'darwin') {
    console.error('❌ 本脚本只在 macOS 上产出 Mac 双击包；Windows 侧的对应产物是 `npm run sea` 的 EXE。')
    process.exit(1)
  }
  const version = readVersion()
  console.log(`\n=== 本机更新件重建（totoro-heaven ${version}，${nowLocal()}）===`)
  console.log(`  仓库根：${ROOT}`)

  if (!build()) process.exit(1)
  const { bytes, files } = assemble(version)
  console.log(`  ✅ 拼装完成：${files} 文件 · ${mb(bytes)}`)
  fs.chmodSync(ARTIFACT, 0o755)

  let selftest = { ok: true, skipped: true }
  if (SKIP_SELFTEST) {
    console.log('  ℹ --no-selftest：跳过隔离启动自检')
  } else {
    selftest = await selfTest()
    if (selftest.ok) {
      console.log(`  ✅ 隔离自检通过：HTTP 200（端口 ${selftest.port}）· 页面标题「${selftest.title}」`)
      fs.appendFileSync(
        path.join(ARTIFACT, '版本信息.txt'),
        `自检：生成时已隔离启动实测 HTTP 200 + 页面特征命中（标题「${selftest.title}」）\n`,
        'utf8',
      )
    } else {
      console.error(`  ❌ 隔离自检失败：${selftest.detail}`)
      if (selftest.logTail) console.error('  ── 启动输出末尾 ──\n' + selftest.logTail)
      // 失败必须留下**能事后判读**的全文：调用方常常 `| tail` 截走屏幕输出，
      // 1.4.2→1.4.3 升号后那次首跑就是这样把 detail / logTail 丢掉的（HANDOVER §2.2 #18）。
      const dump = path.join(ROOT, '.tmp', 'mac-local-selftest-fail.log')
      try {
        fs.mkdirSync(path.dirname(dump), { recursive: true })
        fs.writeFileSync(
          dump,
          `${nowLocal()} 自检失败（端口 ${selftest.port}）：${selftest.detail}\n\n${selftest.log || '(启动器没有任何输出)'}\n`,
          'utf8',
        )
        console.error(`  完整启动日志已留档：${dump}`)
      } catch (e) {
        console.error(`  （日志留档失败：${e?.message || e}）`)
      }
    }
  }

  console.log('\n=== 结果 ===')
  console.log(`  更新件：${ARTIFACT}`)
  console.log(`  双击入口：${path.join(ARTIFACT, 'pack', 'mac', 'totoro-heaven-mac.command')}`)
  console.log(`  版本：${version}（预发布）· 文件数：${files}`)
  if (!selftest.ok) {
    console.error('  ⚠️ 自检未过：这份更新件可能起不来，先按上面的启动输出排查再交给用户。')
    process.exit(1)
  }
  console.log('  ✅ 可以双击运行。')
}

main().catch((e) => {
  console.error('\n❌ 重建中断：', e?.message || e)
  process.exit(1)
})
