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
import { onMounted, ref } from 'vue'
import { useDeviceProfile } from '~/composables/useDeviceProfile'

const { activeId, active, setActive, hasChosen, selectItems } = useDeviceProfile()

const open = ref(false)
const pick = ref(activeId.value)
const note = ref('')

/** 等到没有别的对话框遮罩（版本更新弹窗可能刚弹出来）再开；最多等 8 秒 */
const waitForNoOverlay = (tries = 0) => {
  if (document.querySelector('.v-overlay--active')) {
    if (tries < 16) window.setTimeout(() => waitForNoOverlay(tries + 1), 500)
    else open.value = true
    return
  }
  open.value = true
}

const confirm = () => {
  setActive(pick.value)
  open.value = false
}

const later = () => {
  open.value = false
  note.value = '以后可在工作台「设备画像」卡片里随时改。'
}

onMounted(() => {
  if (hasChosen.value) return
  window.setTimeout(() => waitForNoOverlay(), 400)
})
</script>

<template>
  <v-dialog v-model="open" max-width="560" persistent>
    <v-card>
      <v-card-title class="d-flex align-center ga-2 pt-4">
        <v-icon color="primary">mdi-cellphone-link</v-icon>
        先选一台设备（上报口径）
      </v-card-title>
      <v-card-text>
        <p class="text-body-2 mb-3">
          上游会从三处看"这是一台什么手机"：<b>User-Agent</b>、报文体 <code>phoneInfo</code>、报文体 <code>version</code>。
          选一台之后这三处就固定下来；不选也能用，但会一直用默认的 Android 小米 14。
        </p>
        <v-select
          v-model="pick"
          :items="selectItems"
          item-title="title"
          item-value="value"
          :menu-props="{ maxHeight: 420 }"
          label="上报成哪台设备"
          density="comfortable"
          class="mb-2"
        />
        <v-alert type="info" variant="tonal" density="compact" class="mb-2">
          {{ active.note }}
        </v-alert>
        <v-alert type="warning" variant="tonal" density="compact">
          <div class="font-weight-bold mb-1">选完请保持稳定</div>
          <div class="text-caption">
            中途反复换画像，同一账号的记录会出现"换机"痕迹；这个选择存在本机，刷新/重启都还在。
          </div>
        </v-alert>
        <div v-if="note" class="text-caption text-medium-emphasis mt-2">{{ note }}</div>
      </v-card-text>
      <v-card-actions class="px-4 pb-4">
        <v-btn variant="text" @click="later">稍后再说</v-btn>
        <v-spacer />
        <v-btn color="primary" variant="flat" @click="confirm">就用这台</v-btn>
      </v-card-actions>
    </v-card>
  </v-dialog>
</template>
