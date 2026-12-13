<script setup lang="ts">
/**
 * 「先选一台设备」——**没设置过设备画像时**工作台弹一次的提示（2026-11-30 用户口径）
 *
 * 用户原话：「如果用户没有设置它的用户画像的时候，记着弹一个前页弹窗，让用户去更改自己的设备画像」。
 *
 * ## 口径
 *   · **只在"真的没选过"时弹**：判据是 `localStorage.mp_device_profile` 里存着一个画像表里存在的 id
 *     （`useDeviceProfile().hasChosen`）。没选过也能跑（用默认 Android 小米 14），这里只是提示；
 *   · **不选也能关**（「稍后再说」），下次进工作台还会弹 —— 用户要求"记着弹"，直到选过为止；
 *   · 选完立刻写盘（`setActive` → `localStorage`），所以选一次之后就不再打扰。
 *   · 只在**工作台**挂载（`pages/app.vue`），不在游戏页弹 —— 那页要保持"这就是个小游戏"的表面。
 *
 * ⚠️ 延迟与冲突：版本更新弹窗也是挂载即弹（全局）。这里等到**没有其它遮罩**时再开，
 *    最多等 8 秒，避免两层弹窗叠在一起。
 */
import { computed, onMounted, ref } from 'vue'
import { useDeviceProfile } from '~/composables/useDeviceProfile'
import type { DevicePlatform } from '~/utils/mp/deviceProfile'

const { activeId, active, profiles, setActive, hasChosen } = useDeviceProfile()

const open = ref(false)
const note = ref('')

/** 平台展示名（与工作台「设备画像」卡同一份口径） */
const PLATFORM_LABELS: Record<DevicePlatform, string> = { android: 'Android', ios: 'iOS', windows: 'Windows PC' }

/** 「系统」下拉：三个固定项 */
const platformItems = computed(() =>
  (Object.keys(PLATFORM_LABELS) as DevicePlatform[]).map((p) => ({ title: PLATFORM_LABELS[p], value: p as string })),
)

/**
 * 2026-12-10（用户口径）：与工作台那张卡一样**拆成「系统 + 机型」两个字段**。
 * 差别在时序：这里是"选好再确认"，所以两个字段先存在本地（`pick*`），点「就用这台」才写盘。
 */
const pickPlatform = ref<DevicePlatform>(active.value.platform)
const pickModel = ref(activeId.value)

/** 本次弹窗里每个系统各自选过的那台（在弹窗里切来切去不丢） */
const staged = ref<Record<string, string>>({ [active.value.platform]: activeId.value })

/** 「机型」下拉：只列 `pickPlatform` 名下的画像 */
const modelItems = computed(() =>
  profiles.filter((p) => p.platform === pickPlatform.value).map((p) => ({ title: p.label, value: p.id })),
)

/** 下方那句说明跟着**当前挑中的那台**走（不是已经写盘的那台），否则一边挑一边看的是旧说明 */
const stagedProfile = computed(() => profiles.find((p) => p.id === pickModel.value) ?? active.value)

const onPickPlatform = (next: unknown) => {
  if (typeof next !== 'string') return
  const platform = next as DevicePlatform
  if (platform === pickPlatform.value) return
  pickPlatform.value = platform
  const chosen =
    profiles.find((p) => p.id === staged.value[platform] && p.platform === platform) ?? profiles.find((p) => p.platform === platform)
  if (chosen) {
    pickModel.value = chosen.id
    staged.value[platform] = chosen.id
  }
}

const onPickModel = (next: unknown) => {
  if (typeof next !== 'string' || !next) return
  pickModel.value = next
  staged.value[pickPlatform.value] = next
}

/** 等到没有别的对话框遮罩（版本更新弹窗可能刚弹出来）再开；最多等 8 秒 */
const waitForNoOverlay = (tries = 0) => {
  if (document.querySelector('.v-overlay--active')) {
    if (tries < 16) window.setTimeout(() => waitForNoOverlay(tries + 1), 500)
    else open.value = true
    return
  }
  open.value = true
}

/** 「确认选过」的记号：`confirm()` 关窗前先置真，watcher 据此区分"选过了"与"Esc 关掉" */
let confirmed = false

const confirm = () => {
  confirmed = true
  setActive(pickModel.value)
  open.value = false
}

const later = () => {
  open.value = false
  note.value = '以后可在工作台「设备画像」卡片里随时改。'
}

/**
 * 玻璃档的 Esc / 点遮罩也会把 `open` 置 false，而**不是**走 `later()`。
 * 统一在这里兜：只要不是"确认选过"（`confirm()`）关掉的，都按「稍后再说」记账。
 * 判据：Esc 关掉后 `note` 是"以后可随时改"、`staged` 未被提交（`hasChosen` 仍 false）。
 */
watch(open, (isOpen) => {
  if (isOpen) return
  if (confirmed) {
    confirmed = false
    return
  }
  if (!note.value) note.value = '以后可在工作台「设备画像」卡片里随时改。'
})

onMounted(() => {
  if (hasChosen.value) return
  window.setTimeout(() => waitForNoOverlay(), 400)
})
</script>

<template>
  <!--
    玻璃档走上游 `GlassDialog`（2026-12-13，台账 #11 最后三处之一）；浅色/深色仍原样 `v-dialog`。
    ⚠️ 非玻璃档原来是 `persistent`（不许 Esc/点遮罩关）；上游面板没有这个口子 ⇒ 玻璃档里
       Esc/点遮罩等同于「稍后再说」（`later()`），语义一致：都不算选过。
  -->
  <GlassDialog
    v-model="open"
    title="先选一台设备（上报口径）"
    :max-width="560"
    persistent
    primary-label="就用这台"
    secondary-label="稍后再说"
    :on-primary="confirm"
    :on-secondary="later"
  >
    <template #title>
      <v-card-title class="d-flex align-center ga-2 pt-4">
        <v-icon color="primary">mdi-cellphone-link</v-icon>
        先选一台设备（上报口径）
      </v-card-title>
    </template>
    <v-card-text>
        <p class="text-body-2 mb-3">
          上游会从三处看"这是一台什么手机"：<b>User-Agent</b>、报文体 <code>phoneInfo</code>、报文体 <code>version</code>。
          选一台之后这三处就固定下来；不选也能用，但会一直用默认的 Android 小米 14。
        </p>
        <!-- 与工作台那张卡同一形态：先选「系统」，再选「机型」（玻璃档走上游 GlassSelect，浅色/深色档走 v-select） -->
        <div class="d-flex flex-wrap ga-3 mb-2">
          <GlassSelect
            :model-value="pickPlatform"
            :items="platformItems"
            label="系统"
            density="comfortable"
            @update:model-value="onPickPlatform"
          />
          <GlassSelect
            :model-value="pickModel"
            :items="modelItems"
            label="机型"
            density="comfortable"
            @update:model-value="onPickModel"
          />
        </div>
        <v-alert type="info" variant="tonal" density="compact" class="mb-2">
          {{ stagedProfile.note }}
        </v-alert>
        <v-alert type="warning" variant="tonal" density="compact">
          <div class="font-weight-bold mb-1">选完请保持稳定</div>
          <div class="text-caption">
            中途反复换画像，同一账号的记录会出现"换机"痕迹；这个选择存在本机，刷新/重启都还在。
          </div>
        </v-alert>
        <div v-if="note" class="text-caption text-medium-emphasis mt-2">{{ note }}</div>
    </v-card-text>
    <template #actions>
      <v-card-actions class="px-4 pb-4">
        <v-btn variant="text" @click="later">稍后再说</v-btn>
        <v-spacer />
        <v-btn color="primary" variant="flat" @click="confirm">就用这台</v-btn>
      </v-card-actions>
    </template>
  </GlassDialog>
</template>
