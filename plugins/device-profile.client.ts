/**
 * 应用启动时把「设备画像选择」灌进契约层（issue #21）
 *
 * 为什么必须是 plugin 而不是组件里：`src/wrappers/MpApiWrapper.ts` 给**每个**上游请求加
 * `x-mp-device` 头，而工作台之外的页面（早操签到、记录、运行）也会发请求 ——
 * 组件挂载顺序不可靠，plugin 最早且只跑一次。
 *
 * ⚠️ 只写**内存状态 + 读存储**，不发请求、不阻塞启动；`localStorage` 不可用（隐私模式）时用默认画像。
 */
import { setActiveDeviceProfileId } from '~/utils/mp/deviceProfile'
import { readStoredDeviceProfileId } from '~/composables/useDeviceProfile'

export default defineNuxtPlugin(() => {
  try {
    setActiveDeviceProfileId(readStoredDeviceProfileId())
  } catch {
    // 读存储失败 ⇒ 保持契约层默认画像（不打断启动）
  }
})
