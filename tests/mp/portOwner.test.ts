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
