/**
 * `POST /api/local/token-scan/start` —— 开始一次「一键获取 token」
 *
 * 流程：本机校验 → 生成一次性 nonce → 启动内存扫描器（异步）→ 返回 nonce 供前端轮询。
 * 扫描器稍后会把候选 POST 到 `/api/local/token-import`（带同一个 nonce）。
 */
import { assertLocalRequest, beginScan, localCallbackOrigin } from '../../../utils/tokenScanState'
import { launchTokenScanner } from '../../../utils/tokenScanRunner'
import { tokenScanSupportedOn } from '../../../utils/tokenScanScript'
import { logInfo } from '../../../utils/logger'

export default defineEventHandler(async (event) => {
  assertLocalRequest(event)

  /** 🆕 issue #21：本次扫描的设备画像（验活请求的上游 UA 由它派生；缺省 = 默认画像） */
  const body = (await readBody(event).catch(() => ({}))) as { deviceProfileId?: string }

  /**
   * 🆕 2026-11-22（Mac 门控，fail-closed）：扫描器用 Win32 调试 API 读 **Windows 微信**进程内存
   * ⇒ 非 win32 平台一律拒绝，绝不启动一个注定失败的扫描。前端的按钮灰禁
   * （`composables/useClientPlatform.ts`，按 UA 判）只是引导，**这里才是硬闸**。
   * Mac 拿 token 走「粘贴 → 读取真实账号与任务」（输入框本来就与平台无关）。
   */
  if (!tokenScanSupportedOn()) {
    logInfo('token', `平台 ${process.platform} 不支持一键扫描，已拒绝（fail-closed）`)
    return {
      ok: false,
      nonce: '',
      message: 'Mac 版暂不支持一键获取 token（扫描器只支持 Windows 微信客户端）——请直接粘贴 token，再点「读取真实账号与任务」。',
    }
  }

  /**
   * 回传地址**按请求实际来的地址族**拼（`localCallbackOrigin`，纯函数、有单测）——
   * ⚠️ 以前这里写死 `http://127.0.0.1`，dev 只监听 `::1` 时回传 POST 会被拒 ⇒
   * 扫描器 `exit 1`、界面报"扫描器未回传结果"（`ERROR.md` E59）。现在两种地址族都不会再断。
   */
  const hostHeader = String(event.node?.req?.headers?.host || '')
  const port = /:(\d+)$/.exec(hostHeader)?.[1] || process.env.NITRO_PORT || process.env.PORT || '3000'
  const endpoint = `${localCallbackOrigin(hostHeader, port)}/api/local/token-import`

  const st = beginScan(String(body?.deviceProfileId ?? '').trim() || undefined)
  launchTokenScanner(endpoint, st.nonce)
  logInfo('token', '开始扫描微信小程序进程内存', { port, callback: endpoint.replace(/\/api\/local\/.*$/, '') })

  return {
    ok: true,
    nonce: st.nonce,
    message: '已开始扫描；请确保电脑版微信已打开并登录「龙猫体育锻炼」',
  }
})
