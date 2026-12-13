/**
 * 设备画像选择（界面状态 + 本机持久化）——issue #21
 *
 * ## 它管什么
 * 用户在界面上选"我上报成哪台手机"，这个选择决定三处上报值（全部来自 `src/mp/deviceProfile.ts`
 * 的同一份画像表）：
 *   ① 上游 `User-Agent`（代理与直连都带）；
 *   ② 报文体 `phoneInfo`（`getRunBegin` 三段式 / `sunRunExercises` 纯品牌 / 早操签到 `brand/model/system VX:版本`）；
 *   ③ 报文体 `version`（微信客户端版本）。
 *
 * ⚠️ 这是**同一份事实的三处投影**：任何一处单独改都会自相矛盾（这正是 issue #21 之前的状态：
 *    UA 是浏览器 Chrome、`phoneInfo` 是 Windows、签到又是 `navigator.userAgent`）。
 *
 * ## 存哪
 * `localStorage`（键见 `DEVICE_PROFILE_STORAGE_KEY`）—— 与"自由跑里程 / 已读版本"同一套薄壳做法：
 * 读到坏值/隐私模式一律回落默认画像，**绝不因为设置坏了挡住提交**。
 *
 * ## 谁在用
 *   · `plugins/device-profile.client.ts`：应用启动时把存储值灌进契约层的模块级状态
 *     （`src/wrappers/MpApiWrapper.ts` 据此给每个请求加 `x-mp-device` 头）；
 *   · `components/HomeDeviceProfileCard.vue`：工作台上的选择卡片。
 */
import { computed, ref, watch } from 'vue'
import {
  DEFAULT_DEVICE_PROFILE_ID,
  DEVICE_PROFILES,
  isKnownDeviceProfileId,
  resolveDeviceProfile,
  setActiveDeviceProfileId,
  type DeviceProfile,
} from '~/utils/mp/deviceProfile'

/** `localStorage` 键（**改名 = 用户选择丢失**，别动） */
export const DEVICE_PROFILE_STORAGE_KEY = 'mp_device_profile'

/** 模块级单例：多个组件各自调 `useDeviceProfile()` 拿到的是同一个选择 */
const activeId = ref<string>(DEFAULT_DEVICE_PROFILE_ID)

/**
 * 🆕 2026-11-30（用户口径）：**用户是否真的选过**（不是"有没有默认值"）。
 *
 * 用途：没选过时，工作台要弹一次提示让他去选（`DeviceProfilePrompt.vue`）。
 * 判据：`localStorage` 里存着一个**画像表里存在的 id** ⇒ 选过；空 / 坏值 / 已下线的 id ⇒ 没选过。
 * ⚠️ 与 `resolveDeviceProfile()` 的兜底**不冲突**：没选过也能跑（用默认画像），只是会提示。
 */
const chosen = ref(false)

/**
 * 把选择写到"三处"（契约层模块状态 + localStorage）。
 *
 * ⚠️ 2026-12-13 修：这个动作以前**只挂在 `watch(activeId)` 上** ⇒ 用户选的正是当前值那台时
 *    （首次提示里最常见：默认就是 Android 小米 14）`activeId` 没变化、watcher 不触发
 *    ⇒ localStorage 里什么都没写 ⇒ 下次进工作台又弹「先选一台设备」，看起来像没记住。
 *    现在 `setActive()` 里也显式落一次，谁也不依赖"值必须变"。
 */
function persistActiveId(id: string): void {
  setActiveDeviceProfileId(id)
  try {
    localStorage.setItem(DEVICE_PROFILE_STORAGE_KEY, id)
  } catch {
    // 隐私模式：选择只在本次会话生效（不打扰用户）
  }
}

/** 是否已装过 `watch`（幂等；多个组件调用只装一次） */
let watched = false

/** 读本机存储（隐私模式下 `localStorage` 可能抛错 ⇒ 当作"没设过"） */
export function readStoredDeviceProfileId(): string {
  try {
    return localStorage.getItem(DEVICE_PROFILE_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

/**
 * 设备画像选择器。
 *
 * 返回的 `setActive()` 会**同时**更新界面状态、契约层模块状态与 `localStorage`；
 * 三个写入点必须一起改，否则"界面显示 A、请求发的是 B"。
 */
export function useDeviceProfile() {
  if (!watched && import.meta.client) {
    watched = true
    // 首次调用即用存储值初始化（plugin 已灌过一次，这里再兜一次：单测/HMR 下 plugin 不一定跑过）
    const stored = readStoredDeviceProfileId()
    chosen.value = isKnownDeviceProfileId(stored)
    activeId.value = resolveDeviceProfile(stored).id
    setActiveDeviceProfileId(activeId.value)
    watch(activeId, persistActiveId)
  }

  /** 当前画像（id 非法/未设 ⇒ 默认画像） */
  const active = computed<DeviceProfile>(() => resolveDeviceProfile(activeId.value))

  /** 切换画像（id 未知 ⇒ 回落默认，绝不写坏值）；**只要动过就算"选过"**（写盘由 watch 负责） */
  const setActive = (id: string): void => {
    activeId.value = resolveDeviceProfile(id).id
    chosen.value = true
    /** 选中的就是当前值也要落盘（此时上面的赋值不会触发 watcher） */
    persistActiveId(activeId.value)
  }

  /** 下拉项（`平台 · 展示名`）—— 卡片与"首次提示"共用，避免两处各拼一份 */
  const selectItems = computed(() =>
    DEVICE_PROFILES.map((p) => ({
      title:
        p.platform === 'android'
          ? `Android · ${p.label}`
          : p.platform === 'ios'
            ? `iOS · ${p.label}`
            : `Windows · ${p.label}`,
      value: p.id,
    })),
  )

  return { profiles: DEVICE_PROFILES, activeId, active, setActive, chosen, hasChosen: chosen, selectItems }
}
