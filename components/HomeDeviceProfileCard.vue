<template>
  <v-card height="100%">
    <v-card-title class="text-subtitle-1 d-flex align-center flex-wrap ga-2">
      <v-icon color="primary" class="mr-2">mdi-cellphone-link</v-icon>
      设备画像（上报口径）
      <v-spacer />
      <v-chip size="small" variant="tonal" :color="active.platform === 'android' ? 'success' : active.platform === 'ios' ? 'info' : 'warning'">
        {{ platformLabel }}
      </v-chip>
    </v-card-title>

    <v-card-text>
      <div class="text-body-2 mb-2">
        上游从三处看"这是台什么手机"：<b>User-Agent</b>、报文体 <code>phoneInfo</code>、报文体 <code>version</code>。
        三者现在由同一份画像派生（原先 UA 透传浏览器、<code>phoneInfo</code> 写死 Windows PC 微信）。
      </div>

      <v-select
        :model-value="activeId"
        :items="selectItems"
        item-title="title"
        item-value="value"
        :menu-props="{ maxHeight: 420 }"
        label="上报成哪台设备"
        density="compact"
        hide-details
        class="mb-3"
        @update:model-value="onPick"
      />

      <v-table density="compact" class="text-caption mb-3">
        <tbody>
          <tr>
            <td class="text-medium-emphasis" style="width: 118px">User-Agent</td>
            <td class="text-break"><code>{{ active.ua }}</code></td>
          </tr>
          <tr>
            <td class="text-medium-emphasis">getRunBegin</td>
            <td><code>{{ phoneInfoBegin }}</code></td>
          </tr>
          <tr>
            <td class="text-medium-emphasis">sunRunExercises</td>
            <td><code>{{ phoneInfoScore }}</code></td>
          </tr>
          <tr>
            <td class="text-medium-emphasis">早操签到</td>
            <td><code>{{ phoneInfoMornSign }}</code></td>
          </tr>
          <tr>
            <td class="text-medium-emphasis">version</td>
            <td><code>{{ active.wechatVersion }}</code></td>
          </tr>
        </tbody>
      </v-table>

      <v-alert type="info" variant="tonal" density="compact" class="mb-2">
        {{ active.note }}
      </v-alert>

      <v-alert type="warning" variant="tonal" density="compact">
        <div class="font-weight-bold mb-1">换画像 = 换"上报设备"，属于改变报送口径</div>
        <div class="text-caption">
          中途切换会让同一账号的记录出现"换机"痕迹（老师能看到的设备信息会变）。
          选定后<b>保持稳定</b>比"选哪台"更重要；默认 Android 小米 14 是因为校园里最常见的机型、
          且"清晨户外用手机跑步"与 PC 微信口径不一致。
        </div>
      </v-alert>
    </v-card-text>
  </v-card>
</template>

<script setup lang="ts">
/**
 * 设备画像选择卡片（issue #21）
 *
 * ## 为什么放在工作台
 * 它决定**所有**上游请求的身份（UA + `phoneInfo` + `version`），不只是某一条链路：
 * 阳光跑提交、记录读取、早操签到、token 验活都走它。挂在工作台 = 用户改完立刻清楚
 * "整个程序上报成什么设备"。
 *
 * ## 数据来源
 * 全部来自 `src/mp/deviceProfile.ts` 的**唯一画像表**（本组件不拼任何字符串，
 * 展示的就是实际发出去的值 —— 避免"界面写 A、实发 B"）。
 */
import { computed } from 'vue'
import {
  phoneInfoBeginOf,
  phoneInfoMornSignOf,
  phoneInfoScoreOf,
} from '~/utils/mp/deviceProfile'
import { useDeviceProfile } from '~/composables/useDeviceProfile'

const { profiles, activeId, active, setActive } = useDeviceProfile()

/** 平台中文名（chip 用） */
const platformLabel = computed(() =>
  active.value.platform === 'android' ? 'Android' : active.value.platform === 'ios' ? 'iOS' : 'Windows PC',
)

/** 下拉项：`平台 · 展示名`（同平台内按表顺序） */
const selectItems = computed(() =>
  profiles.map((p) => ({
    title:
      p.platform === 'android'
        ? `Android · ${p.label}`
        : p.platform === 'ios'
          ? `iOS · ${p.label}`
          : `Windows · ${p.label}`,
    value: p.id,
  })),
)

const phoneInfoBegin = computed(() => phoneInfoBeginOf(active.value))
const phoneInfoScore = computed(() => phoneInfoScoreOf(active.value))
const phoneInfoMornSign = computed(() => phoneInfoMornSignOf(active.value))

const onPick = (id: unknown) => {
  if (typeof id === 'string' && id) setActive(id)
}
</script>
