<template>
  <!--
    玻璃动作按钮（2026-12-09 按 `code/web/liquid-glass-demo/SKILL.md` 移植 #4）。

    用它而不是 GlassButton 的判据（SKILL §2 选型表）：一个动作的异步结果要显示在按钮上。
    玻璃档把真实 promise 交给上游 `GlassActionButton`（按下箭头水滴融进本体 → 转圈 → 画勾并鼓一下）；
    浅色/深色档用 Vuetify `v-btn` 走同构的三档（loading / 成功 / 失败），观感与原来一致。
    ⚠️ 不要在外面再拼 loading 态：pending 的时长由返回的 promise 决定。

    未接入告警：见组件岛文件头（上游自己设 inline style，外部传 style 会把它冲掉 ⇒ 水滴压字）  -->
  <v-btn
    v-if="!islandOn"
    :color="fallback.color"
    :variant="fallback.variant"
    :prepend-icon="icon ? MDI[icon] : undefined"
    :loading="fbPending"
    :disabled="disabled"
    :size="size === 'sm' ? 'small' : size === 'lg' ? 'large' : undefined"
    @click="runFallback"
  >
    {{ fallbackLabel }}
  </v-btn>
  <span v-else ref="host" class="glass-action-button-host" />
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useTheme } from 'vuetify'
import { isGlassMode, useAppTheme } from '~/composables/useAppTheme'
import { unmountGlass } from '~/glass/mount'
import { mountActionButton, paintActionButton, type GlassActionIcon } from '~/components/glass-action-button/island'
import { GLASS_MDI_ICONS as MDI } from '~/components/glass-icons/mdi'
import '~/assets/css/glass.css'

const props = withDefaults(
  defineProps<{
    /** 空闲文案，也是无障碍名 */
    label: string
    icon?: GlassActionIcon
    size?: 'sm' | 'md' | 'lg'
    /** 身份（与 GlassButton 同一套口径）：primary/success = 着色玻璃，warning = 清透 + 警示色字 */
    tone?: 'plain' | 'primary' | 'success' | 'warning'
    /** 有实体底（见 GlassButton 的同名 prop / SKILL §3） */
    surface?: boolean
    disabled?: boolean
    pendingLabel?: string
    successLabel?: string
    errorLabel?: string
    /** 成功后多少 ms 回到空闲（不给 = 保持融合） */
    resetAfter?: number
    /** ⭐ 返回 promise 的动作；pending 一直持续到它落定 */
    action?: () => unknown
  }>(),
  { size: 'md', tone: 'plain', surface: false, disabled: false },
)

const { mode, resolvedTheme } = useAppTheme()
const islandOn = computed(() => isGlassMode(mode.value))
const host = ref<HTMLElement | null>(null)
let root: ReturnType<typeof mountActionButton> | null = null

/** 主题色（与 GlassButton 同源）：不写死品牌色，取不到就退回浅色主题的值 */
const FALLBACK = { primary: '#2E7D32', success: '#2E7D32', warning: '#EF6C00', onPrimary: '#ffffff', onSuccess: '#ffffff' }
const vtTheme = (() => {
  try {
    return useTheme()
  } catch {
    return null
  }
})()
const palette = computed(() => {
  const c = vtTheme ? ((vtTheme.current.value.colors ?? {}) as Record<string, string>) : {}
  const dark = resolvedTheme.value === 'dark'
  return {
    primary: c.primary || FALLBACK.primary,
    success: c.success || FALLBACK.success,
    warning: c.warning || FALLBACK.warning,
    onPrimary: c['on-primary'] || FALLBACK.onPrimary,
    onSuccess: c['on-success'] || FALLBACK.onSuccess,
    surface: c.surface || (dark ? '#282828' : '#ffffff'),
    onSurface: dark ? '#ffffff' : '#171717',
    surfaceBorder: dark ? 'rgba(255,255,255,0.45)' : 'rgba(0,0,0,0.15)',
  }
})

const fallback = computed(() => {
  if (props.tone === 'primary') return { color: 'primary', variant: undefined }
  if (props.tone === 'success') return { color: 'success', variant: undefined }
  if (props.tone === 'warning') return { color: 'warning', variant: 'text' as const }
  return { color: undefined, variant: 'text' as const }
})

const islandProps = computed(() => {
  const p = palette.value
  const tinted = props.surface || props.tone === 'primary' || props.tone === 'success'
  const background = props.surface ? p.surface : props.tone === 'primary' ? p.primary : props.tone === 'success' ? p.success : undefined
  const color = props.surface
    ? props.tone === 'warning'
      ? p.warning
      : p.onSurface
    : props.tone === 'primary'
      ? p.onPrimary
      : props.tone === 'success'
        ? p.onSuccess
        : props.tone === 'warning'
          ? p.warning
          : undefined
  return {
    label: props.label,
    icon: props.icon,
    size: props.size,
    material: tinted ? ('tinted' as const) : ('clear' as const),
    background,
    color,
    borderColor: props.surface ? p.surfaceBorder : undefined,
    disabled: props.disabled,
    pendingLabel: props.pendingLabel,
    successLabel: props.successLabel,
    errorLabel: props.errorLabel,
    resetAfter: props.resetAfter,
    action: () => props.action?.(),
  }
})

function attach() {
  if (!host.value || root) return
  root = mountActionButton(host.value, islandProps.value)
}

function detach() {
  unmountGlass(root)
  root = null
}

function sync() {
  if (islandOn.value) nextTick(attach)
  else detach()
}

/** 非玻璃档的同构三档（浅色/深色档用） */
const fbPending = ref(false)
const fbDone = ref(false)
const fbFailed = ref(false)
const fallbackLabel = computed(() =>
  fbPending.value ? props.pendingLabel || props.label : fbFailed.value ? props.errorLabel || props.label : fbDone.value ? props.successLabel || props.label : props.label,
)
const runFallback = async () => {
  fbPending.value = true
  fbDone.value = false
  fbFailed.value = false
  try {
    await props.action?.()
    fbDone.value = true
  } catch {
    fbFailed.value = true
  } finally {
    fbPending.value = false
  }
}

onMounted(sync)
watch(islandOn, sync)
watch(resolvedTheme, () => {
  detach()
  nextTick(attach)
})
watch(islandProps, () => {
  if (root) paintActionButton(root, islandProps.value)
})
onBeforeUnmount(detach)
</script>
