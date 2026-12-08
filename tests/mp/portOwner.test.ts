/**
 * 「谁占着端口」的解析 / 展示 / 可关判定（2026-12-07）
 *
 * 背景：3000~3020 全被占时，启动器原先只会说"都被占用了"—— 用户不知道关哪个。改成"报出占用者 + 由用户决定"。
 * 两个启动器（Windows SEA / Mac）import 的是同一份 `pack/sea/portOwner.mjs`，本测试盯同一个真源。
 *
 * 判据（可执行）：
 *   ① 三种平台输出都能解析成 `{ port, pid, app, path }`（坏行/坏 PID/非监听行一律跳过，绝不抛）；
 *   ② 同一进程占多个端口 ⇒ 合并成一组，按进程报（不按端口重复报）；
 *   ③ 用户可见文本带端口 / 进程名 / PID，**不含 markdown 标记**，读不到进程名时如实说"未知"；
 *   ④ 系统进程、启动器自己、父进程进不了"可代关"清单（其余进程仍可，但启动器还要用户按 y 才动手）。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'

type OwnerModule = typeof import('../../pack/sea/portOwner.mjs')

async function importOwner(): Promise<OwnerModule> {
  const { join, dirname } = await import('node:path')
  const { existsSync } = await import('node:fs')
  const { pathToFileURL, fileURLToPath } = await import('node:url')
  let dir = dirname(fileURLToPath(import.meta.url))
  let root = ''
  for (let i = 0; i < 6; i++) {
    dir = dirname(dir)
    if (existsSync(join(dir, 'package.json')) && existsSync(join(dir, 'pack', 'sea', 'portOwner.mjs'))) {
      root = dir
      break
    }
  }
  if (!root) throw new Error('找不到仓库根（package.json + pack/sea/portOwner.mjs）')
  return (await import(pathToFileURL(join(root, 'pack', 'sea', 'portOwner.mjs')).href)) as OwnerModule
}

test('portOwner：PowerShell 的 port|pid|app|path 行照原样解析，坏行与 PID 0 跳过', async () => {
  const { parsePipeRows } = await importOwner()
  const rows = parsePipeRows(
    [
      '3000|1234|node|',
      '3001|1234|node|C:\\Tools\\node.exe',
      '3005|5678|Code Helper|C:\\Program Files\\Microsoft VS Code\\Code.exe',
      '随便一行没有竖线',
      '3006|0||',
      '|1234|node|',
    ].join('\r\n'),
  )
  assert.deepEqual(
    rows.map((r) => [r.port, r.pid, r.app]),
    [
      [3000, 1234, 'node'],
      [3001, 1234, 'node'],
      [3005, 5678, 'Code Helper'],
    ],
  )
  assert.equal(rows[1]!.path, 'C:\\Tools\\node.exe')
  // 路径里带竖线也不能把行切坏（Windows 路径合法字符里没有 |，但别让解析器依赖这一点）
  const odd = parsePipeRows('3007|42|app|C:\\a|b\\app.exe')
  assert.equal(odd[0]!.path, 'C:\\a|b\\app.exe')
  assert.deepEqual(parsePipeRows(undefined), [])
})

test('portOwner：netstat 监听行只认 LISTENING 的 TCP，端口取本地地址末段（IPv6 也认）', async () => {
  const { parseNetstatListeners } = await importOwner()
  const text = [
    '  TCP    127.0.0.1:3000         0.0.0.0:0              LISTENING       1234',
    '  TCP    127.0.0.1:3001         0.0.0.0:0              LISTENING       1234',
    '  TCP    [::1]:3002             [::]:0                 LISTENING       5678',
    '  UDP    0.0.0.0:500             *:*                                    999',
    '  TCP    127.0.0.1:3021         0.0.0.0:0              ESTABLISHED     4321',
  ].join('\r\n')
  const rows = parseNetstatListeners(text, [3000, 3001, 3002])
  assert.deepEqual(
    rows.map((r) => [r.port, r.pid]),
    [
      [3000, 1234],
      [3001, 1234],
      [3002, 5678],
    ],
  )
  // 只给端口段的过滤生效（3021 不在段内）
  assert.equal(parseNetstatListeners(text, [3000]).length, 1)
  assert.deepEqual(parseNetstatListeners('', [3000]), [])
})

test('portOwner：tasklist CSV 取 pid → 进程名（空/坏输出不抛）', async () => {
  const { parseTasklistCsv } = await importOwner()
  const apps = parseTasklistCsv('"node.exe","1234","Console","1","12,345 K"\r\n"Code.exe","5678","Console","1","100,000 K"')
  assert.equal(apps.get(1234), 'node.exe')
  assert.equal(apps.get(5678), 'Code.exe')
  assert.equal(apps.get(9), undefined)
  assert.equal(parseTasklistCsv('').size, 0)
})

test('portOwner：lsof 字段块按进程聚合（同一进程多个端口→多条；命令名带空格也读得对）', async () => {
  const { parseLsofBlocks } = await importOwner()
  const text = ['p1234', 'cnode', 'n127.0.0.1:3000', 'n127.0.0.1:3001', 'p5678', 'cGoogle Chrome', 'n*:3002'].join('\n')
  assert.deepEqual(
    parseLsofBlocks(text).map((r) => [r.port, r.pid, r.app]),
    [
      [3000, 1234, 'node'],
      [3001, 1234, 'node'],
      [3002, 5678, 'Google Chrome'],
    ],
  )
  assert.deepEqual(parseLsofBlocks('p0\nc\nn:3000'), [])
})

test('portOwner：同一 PID 的多个端口合并成一行，按进程报', async () => {
  const { groupOwners, formatOwnerLines } = await importOwner()
  const groups = groupOwners([
    { port: 3001, pid: 1234, app: 'node', path: '/usr/local/bin/node' },
    { port: 3000, pid: 1234, app: 'node', path: '' },
    { port: 3005, pid: 5678, app: 'Code Helper', path: 'C:\\Code.exe' },
  ])
  assert.deepEqual(
    groups.map((g) => ({ pid: g.pid, app: g.app, ports: g.ports, path: g.path })),
    [
      { pid: 1234, app: 'node', ports: [3000, 3001], path: '/usr/local/bin/node' },
      { pid: 5678, app: 'Code Helper', ports: [3005], path: 'C:\\Code.exe' },
    ],
  )
  const lines = formatOwnerLines(groups)
  assert.ok(lines[0]!.includes('端口 3000、3001'), `第一行没报端口段：${lines[0]}`)
  assert.ok(lines[0]!.includes('node'), '第一行没报进程名')
  assert.ok(lines[0]!.includes('PID 1234'), '第一行没报 PID')
  assert.ok(lines[0]!.includes('/usr/local/bin/node'), '第一行没报可执行文件路径')
  // 终端不渲染 markdown：星号/反引号只会变成噪声
  for (const line of lines) assert.ok(!line.includes('**') && !line.includes('`'), `占用者行里出现了 markdown 标记：${line}`)
})

test('portOwner：读不到进程名时如实说"未知"，读不到占用者时说明要管理员权限', async () => {
  const { formatOwnerLines, formatMissingPorts, UNKNOWN_APP } = await importOwner()
  const line = formatOwnerLines([{ pid: 999, app: '', path: '', ports: [3003] }])[0]!
  assert.ok(line.includes(UNKNOWN_APP), `没有用"未知进程"占位：${line}`)
  assert.ok(line.includes('PID 999'), '未知进程也要报 PID')
  assert.equal(formatMissingPorts([]), '')
  const missing = formatMissingPorts([3007, 3008])
  assert.ok(missing.includes('3007、3008'), `没报端口：${missing}`)
  assert.ok(missing.includes('管理员权限'), '没说明为什么读不到')
})

test('portOwner：系统进程 / 启动器自己 / 父进程不能代关，其余可以', async () => {
  const { isProtectedOwner, filterKillable } = await importOwner()
  for (const name of ['System', 'explorer.exe', 'svchost.exe', 'WindowServer', 'launchd']) {
    assert.equal(isProtectedOwner(name, 100), true, `${name} 应属于不许代关的一类`)
  }
  assert.equal(isProtectedOwner('node', 0), true)
  assert.equal(isProtectedOwner('node', 4), true)
  assert.equal(isProtectedOwner('node', 1234), false)
  const groups = [
    { pid: 1234, app: 'node', path: '', ports: [3000] },
    { pid: 5678, app: 'explorer.exe', path: '', ports: [3001] },
    { pid: Number(process.pid), app: 'node', path: '', ports: [3002] },
    { pid: 4321, app: 'node', path: '', ports: [3003] },
  ]
  assert.deepEqual(
    filterKillable(groups, { selfPid: process.pid, parentPid: 4321 }).map((g) => g.pid),
    [1234],
  )
})

/* ===== 2026-12-08：区分"真被程序占"与"被系统保留" =====
 * 现场（用户 Windows 实测）：3000~3020 全报被占用、却一个占用者也读不到 —— 因为 bind 返回的是
 * EACCES（Windows 排除端口段，Hyper-V/WSL2/Docker 常见），不是 EADDRINUSE。旧代码把两者混为一谈。
 */

test('portOwner：绑定失败的 errno 归类（EACCES 是"被保留"，不是"被占用"）', async () => {
  const { classifyBindError } = await importOwner()
  assert.equal(classifyBindError('EADDRINUSE'), 'in-use')
  assert.equal(classifyBindError('eaddrinuse'), 'in-use')
  assert.equal(classifyBindError('EACCES'), 'reserved')
  assert.equal(classifyBindError('EPERM'), 'reserved')
  assert.equal(classifyBindError('WSAEACCES'), 'reserved')
  assert.equal(classifyBindError(''), 'other')
  assert.equal(classifyBindError('ENOTFOUND'), 'other')
  assert.equal(classifyBindError(undefined), 'other')
})

test('portOwner：netsh 排除端口段能解析（表头/分隔线/说明行一律跳过）', async () => {
  const { parseExcludedRanges } = await importOwner()
  const text = [
    '',
    '协议 tcp 端口排除范围',
    '',
    '起始端口          结束端口',
    '=========    =========',
    '      3000         3099',
    '      5000         5000',
    '  1234   2345',
    '',
    '* - 管理的端口排除。',
    '      abc    def',
  ].join('\r\n')
  assert.deepEqual(parseExcludedRanges(text), [
    { start: 1234, end: 2345 },
    { start: 3000, end: 3099 },
    { start: 5000, end: 5000 },
  ])
  assert.deepEqual(parseExcludedRanges(''), [])
  assert.deepEqual(parseExcludedRanges('没有表格'), [])
})

test('portOwner：端口是否落在保留段里（端点算在内，段间空隙不算）', async () => {
  const { findExcludedRange } = await importOwner()
  const ranges = [{ start: 3000, end: 3020 }, { start: 5000, end: 5099 }]
  assert.deepEqual(findExcludedRange(3000, ranges), { start: 3000, end: 3020 })
  assert.deepEqual(findExcludedRange(3020, ranges), { start: 3000, end: 3020 })
  assert.equal(findExcludedRange(3021, ranges), null)
  assert.equal(findExcludedRange(4000, ranges), null)
  assert.equal(findExcludedRange(3000, []), null)
  assert.equal(findExcludedRange(Number.NaN, ranges), null)
})

test('portOwner：从段中起点跳过连片保留段（Hyper-V 实测 2709~3308 连成 6 段）', async () => {
  const { skipExcludedRanges } = await importOwner()
  const ranges = [2709, 2809, 2909, 3009, 3109, 3209].map((start) => ({ start, end: start + 99 }))
  assert.equal(skipExcludedRanges(3021, ranges), 3309, '段中起点应跳到整片段尾之后')
  assert.equal(skipExcludedRanges(2709, ranges), 3309, '正落在段首也要跳')
  assert.equal(skipExcludedRanges(3308, ranges), 3309, '段尾跳到下一段之外')
  assert.equal(skipExcludedRanges(3309, ranges), 3309, '已在段外原样返回')
  assert.equal(skipExcludedRanges(4000, ranges), 4000, '远离保留段原样返回')
  assert.equal(skipExcludedRanges(3000, []), 3000, '没有保留段时不动')
  assert.equal(skipExcludedRanges(9000, [{ start: 8990, end: 9005 }]), 9006)
  // 段没排序也认（netsh 输出本身有序，但纯函数不该依赖顺序）
  assert.equal(skipExcludedRanges(3000, [{ start: 3009, end: 3108 }, { start: 2709, end: 3008 }]), 3109)
  assert.equal(skipExcludedRanges(0, ranges), 0, '非法起点返回 0')
  assert.equal(skipExcludedRanges(65535, [{ start: 65500, end: 65535 }]), 0, '越过端口上限返回 0')
})

test('launcher：混合占用关掉程序后从"窗口内第一个保留端口"起跳（不从窗口末尾）', async () => {
  // 源码级盯判据：起点写成 `PREFERRED_PORT + 21`（窗口末尾）时，自定义端口或只保留一部分的情况下，
  // 关程序刚释放的端口会被一起跳过 —— 用户机器 2700~2720 占 / 2709~2720 保留改成别的组合就能触发。
  const { readFileSync } = await import('node:fs')
  const { join, dirname } = await import('node:path')
  const { existsSync } = await import('node:fs')
  const { fileURLToPath } = await import('node:url')
  let dir = dirname(fileURLToPath(import.meta.url))
  let root = ''
  for (let i = 0; i < 6; i++) {
    dir = dirname(dir)
    if (existsSync(join(dir, 'package.json')) && existsSync(join(dir, 'pack', 'sea', 'launcher.mjs'))) {
      root = dir
      break
    }
  }
  assert.ok(root, '找不到项目根')
  const src = readFileSync(join(root, 'pack', 'sea', 'launcher.mjs'), 'utf8')
  assert.ok(/const reservedStart = Math\.min\(\.\.\.reserved, PREFERRED_PORT \+ 21\)/.test(src), '混合分支起点应为 min(窗口内保留端口, 窗口末尾)')
  assert.ok(/findFreeSkippingReserved\(reservedStart, ranges\)/.test(src), '混合分支应拿 reservedStart 去跳')
})

test('launcher：到段外找端口时，保留段只影响"落在其中的起点"，不吞掉整段偏移', async () => {
  const { skipExcludedRanges } = await importOwner()
  const only = [{ start: 3009, end: 3108 }]
  // 自定义 TOTORO_PORT=2700 + 窗口内只有 3009~3108 被保留：2709 已被释放 ⇒ 必须用 2709，不能跳到 3109
  assert.equal(skipExcludedRanges(2709, only), 2709)
  assert.equal(skipExcludedRanges(3009, only), 3109)
})

test('portOwner：被系统保留时的说明报出保留段、给命令与环境变量、不含 markdown', async () => {
  const { formatReservedNotice } = await importOwner()
  const ports = Array.from({ length: 21 }, (_v, i) => 3000 + i)

  const withRanges = formatReservedNotice({ ports, ranges: [{ start: 3000, end: 3099 }] })
  const joined = withRanges.join('\n')
  assert.ok(joined.includes('3000~3020'), `端口多了应概览成段：${joined}`)
  assert.ok(joined.includes('本机保留段：3000-3099'), `没报保留段：${joined}`)
  assert.ok(joined.includes('TOTORO_PORT'), '没给换端口的办法')
  assert.ok(!joined.includes('**') && !joined.includes('`'), '终端文本里出现了 markdown 标记')

  const withoutRanges = formatReservedNotice({ ports }).join('\n')
  assert.ok(withoutRanges.includes('netsh interface ipv4 show excludedportrange protocol=tcp'), '读不到保留段时没给自查命令')
  assert.ok(!withoutRanges.includes('本机保留段'), '没读到就不该编造保留段')

  // 少数端口仍逐个列（用户要能直接照着敲）
  assert.ok(formatReservedNotice({ ports: [3000] }).join('\n').includes('端口 3000 绑不上'))
  assert.ok(formatReservedNotice({ ports: [3000, 3001, 4000, 4100, 4200] }).join('\n').includes('3000 起共 5 个端口'))
  assert.deepEqual(formatReservedNotice({ ports: [] }), [])
})

test('portOwner：真实绑定一个特权端口拿到的确实是 EACCES（非 root 时）', async (t) => {
  const { classifyBindError } = await importOwner()
  if (typeof process.getuid === 'function' && process.getuid() === 0) {
    t.skip('root 下特权端口能直接绑，测不了 EACCES')
    return
  }
  // Windows 没有特权端口概念（普通用户也能绑 80）⇒ 这条在 Windows 上不成立；
  // Windows 的"EACCES 是保留段"由 pack/sea/verify-port-owner.mjs 的 B 组用真保留段覆盖。
  if (process.platform === 'win32') {
    t.skip('Windows 无特权端口概念；保留段归类由 verify-port-owner.mjs 真机覆盖')
    return
  }
  const net = await import('node:net')
  const code = await new Promise((resolve) => {
    const srv = net.createServer()
    srv.once('error', (e) => resolve(String((e as NodeJS.ErrnoException).code ?? '')))
    srv.once('listening', () => srv.close(() => resolve('')))
    srv.listen(80, '127.0.0.1')
  })
  assert.equal(code, 'EACCES', `特权端口的 errno 不是 EACCES（拿到 ${code}），归类逻辑的前提不成立`)
  assert.equal(classifyBindError(code), 'reserved')
})
