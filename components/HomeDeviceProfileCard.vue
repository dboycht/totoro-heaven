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

      <!-- 2026-12-10（用户口径）：拆成两个下拉 —— 先选「系统」，再选「机型」。
           原来一个下拉把两者拼成 "Android · Xiaomi 14（Android 14）"，最长一条要 24.7rem，
           上游那个玻璃字段（默认 16rem）装不下就折行（见 `ERROR.md` E133）。
           玻璃档走上游 GlassSelect（列表整块玻璃、从按钮里拉伸出来）；浅色/深色档仍是 v-select
           （两档的切换在组件内，见 `components/GlassSelect.vue`）。 -->
      <div class="d-flex flex-wrap ga-3 mb-3">
        <GlassSelect :model-value="active.platform" :items="platformItems" label="系统" @update:model-value="onPickPlatform" />
        <GlassSelect :model-value="activeId" :items="modelItems" label="机型" @update:model-value="onPickModel" />
      </div>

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
import { computed, ref, watch } from 'vue'
import {
  phoneInfoBeginOf,
  phoneInfoMornSignOf,
  phoneInfoScoreOf,
  type DevicePlatform,
} from '~/utils/mp/deviceProfile'
import { useDeviceProfile } from '~/composables/useDeviceProfile'

const { activeId, active, setActive, profiles } = useDeviceProfile()

/** 平台展示名：两个下拉的「系统」档与右上角 chip 共用这一处，别在两处各写一份 */
const PLATFORM_LABELS: Record<DevicePlatform, string> = { android: 'Android', ios: 'iOS', windows: 'Windows PC' }

/** 「系统」下拉：三个固定项（取值就是画像表里的 `platform`，顺序 android → ios → windows） */
const platformItems = computed(() =>
  (Object.keys(PLATFORM_LABELS) as DevicePlatform[]).map((p) => ({ title: PLATFORM_LABELS[p], value: p as string })),
)

/** 「机型」下拉：只列当前系统名下的画像（上面一换系统，这一组立刻跟着换） */
const modelItems = computed(() =>
  profiles.filter((p) => p.platform === active.value.platform).map((p) => ({ title: p.label, value: p.id })),
)

/** 右上角 chip：当前系统名（与「系统」下拉同一份字，不另拼一份） */
const platformLabel = computed(() => PLATFORM_LABELS[active.value.platform])

const phoneInfoBegin = computed(() => phoneInfoBeginOf(active.value))
const phoneInfoScore = computed(() => phoneInfoScoreOf(active.value))
const phoneInfoMornSign = computed(() => phoneInfoMornSignOf(active.value))

/**
 * 每个系统「上一台选中的机型」（只在本页内存里）—— 用 watch 盯着**当前画像**记，而不是只在
 * 用户手动改机型时记：不这样的话，进页面时已经选好的那台（上一轮存在本机的）不会被记住，
 * Android → iOS → Android 会静默跳回该平台第一台，把用户原来的选择弄丢
 * （2026-12-10 实测：回来变成了 Xiaomi 14，而原来是 OPPO Reno12）。
 */
const lastModelOfPlatform = ref<Record<string, string>>({})
watch(active, (profile) => (lastModelOfPlatform.value[profile.platform] = profile.id), { immediate: true })

/** 选系统：切到该平台**上次用过**的那台机型；没有（本次启动以来没见过）就取该平台第一台 */
const onPickPlatform = (next: unknown) => {
  if (typeof next !== 'string') return
  const platform = next as DevicePlatform
  if (platform === active.value.platform) return
  const remembered = lastModelOfPlatform.value[platform]
  const pick =
    profiles.find((p) => p.id === remembered && p.platform === platform) ?? profiles.find((p) => p.platform === platform)
  if (pick) setActive(pick.id)
}

/** 选机型：落盘（`setActive` 同时更新契约层状态与 `localStorage`）；记忆由上面那个 watch 负责 */
const onPickModel = (next: unknown) => {
  if (typeof next !== 'string' || !next) return
  setActive(next)
}
</script>
