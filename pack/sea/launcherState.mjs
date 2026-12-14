/**
 * 启动器「上次实际端口」记号 —— 单实例检测的第二条腿（HANDOVER 待办 20）。
 *
 * 现象（Windows 真机语境）：Hyper-V / WSL2 会把 2709~3308 连成一片**系统保留段**，
 * 于是服务被顺延到段外的 3309。用户再双击一次时，旧版检测只扫 3000~3020 ⇒ 认不出 3309 上的自己：
 * 打第二份 banner、并且把**共享**的临时解包目录 rmSync 重解包 ⇒ 正在服务的那个实例开始 500 / 模块找不到。
 *
 * 做法：服务**真正监听之后**，把「本次端口 + origin」写进一个**解包目录之外**的小文件（`os.tmpdir()` 下），
 * 下次启动先探它；命中就开浏览器退出，探不到（文件读坏 / 端口早已换人）才退回端口段扫描。
 * 只在监听之后写：解包/构建的窗口由启动锁负责，提前写会让"同时双击两次"里的后者覆盖前者的记号。
 *
 * 判据（可执行，见 `tests/mp/launcherState.test.ts`）：
 *   · 坏 JSON、缺端口、越界端口一律当"没有记号"，**绝不抛**；
 *   · origin 只认 `http://localhost|127.0.0.1:<port>/`，且端口必须与 port 一致，否则回落到 localhost；
 *   · `probeOrder` 把上次端口排在最前、与候选段去重、非法值跳过 —— 3309 场景的第一项就是 3309。
 */
import path from 'node:path'

export const STATE_FILE_NAME = 'totoro-heaven-launcher-state.json'

const ORIGIN_RE = /^http:\/\/(?:localhost|127\.0\.0\.1):(\d{1,5})\/$/
const isPort = (n) => Number.isInteger(n) && n > 0 && n < 65536

/**
 * 记号文件位置：与运行时解包目录**分开**（`删除临时目录再试` 这条建议不该把身份一起删掉）
 * @param {string} tmpdir
 * @returns {string}
 */
export function stateFilePath(tmpdir) {
  return path.join(String(tmpdir ?? ''), STATE_FILE_NAME)
}

/**
 * 解析记号文件内容；任何不确定都返回 null（调用方据此退回端口段扫描）
 * @param {string} text
 * @returns {{ port: number, origin: string } | null}
 */
export function parseLauncherState(text) {
  if (typeof text !== 'string' || !text.trim()) return null
  let raw
  try {
    raw = JSON.parse(text)
  } catch {
    return null
  }
  if (!raw || typeof raw !== 'object') return null
  // 只认数字或纯数字字符串：`true` / `null` / "3000x" 这类手改坏值一律当没有（Number(true) 会变成 1）
  const rawPort = raw.port
  const port =
    typeof rawPort === 'number'
      ? rawPort
      : typeof rawPort === 'string' && /^\d{1,5}$/.test(rawPort.trim())
        ? Number(rawPort.trim())
        : NaN
  if (!isPort(port)) return null
  const matched = typeof raw.origin === 'string' ? ORIGIN_RE.exec(raw.origin) : null
  const origin = matched && Number(matched[1]) === port ? raw.origin : `http://localhost:${port}/`
  return { port, origin }
}

/**
 * 生成记号文件内容（`pid` / `savedAt` 只用于排错，不参与判定）
 * @param {{ port: number, origin?: string, pid?: number, now?: number }} state
 * @returns {string}
 */
export function formatLauncherState({ port, origin, pid, now = Date.now() }) {
  const body = {
    port,
    origin: typeof origin === 'string' && origin ? origin : `http://localhost:${port}/`,
    pid: Number(pid) || 0,
    savedAt: new Date(now).toISOString(),
  }
  return `${JSON.stringify(body)}\n`
}

/**
 * 探活顺序：上次端口在最前，然后才是指望的端口段。
 * `span: 0` 只探两项（用于持锁等待期的高频轮询，别每次都扫 21 个端口）。
 * @param {{ statePort?: number, preferred: number, span?: number }} args
 * @returns {number[]}
 */
export function probeOrder({ statePort, preferred, span = 20 }) {
  const out = []
  const add = (p) => {
    const n = Number(p)
    if (isPort(n) && !out.includes(n)) out.push(n)
  }
  add(statePort)
  for (let p = preferred; p <= preferred + span; p++) add(p)
  return out
}
