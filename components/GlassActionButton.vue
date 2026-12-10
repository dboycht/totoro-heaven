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
    /**
     * 整屏那一下：成功后一道波**从按钮本身**扩散出去（`from: 'center'`），
     * 颜色就用**这颗按钮自己的颜色**摊成的四档（见 `sweepShadesOf`）。
     * 没有 WebGL / 视图过渡 / 开了减少动效时上游自己退化，不在这里包兜底。
     */
    sweep?: boolean
  }>(),
  { size: 'md', tone: 'plain', surface: false, disabled: false, sweep: false },
)

const { mode, resolvedTheme } = useAppTheme()
const islandOn = computed(() => isGlassMode(mode.value))
const host = ref<HTMLElement | null>(null)
let root: ReturnType<typeof mountActionButton> | null = null

/** 主题色（与 GlassButton 同源）：不写死品牌色，取不到就退回浅色主题的值 */
const FALLBACK = { primary: '#2E7D32', success: '#2E7D32', warning: '#EF6C00' }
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
    surface: c.surface || (dark ? '#282828' : '#ffffff'),
    onSurface: dark ? '#ffffff' : '#171717',
  }
})

const fallback = computed(() => {
  if (props.tone === 'primary') return { color: 'primary', variant: undefined }
  if (props.tone === 'success') return { color: 'success', variant: undefined }
  if (props.tone === 'warning') return { color: 'warning', variant: 'text' as const }
  return { color: undefined, variant: 'text' as const }
})

/**
 * 「这颗按钮自己的颜色」—— 与 `assets/css/glass.css` 里 `.glass-action-button--<tone>` 的底色同源
 * （清透那一档没有底色，就用它的字色当基准）。
 */
const buttonColor = computed(() => {
  const p = palette.value
  if (props.surface) return p.surface
  if (props.tone === 'primary') return p.primary
  if (props.tone === 'success') return p.success
  if (props.tone === 'warning') return p.warning
  return p.onSurface
})

/** `#RGB` / `#RRGGBB` → 三通道；解析不了返回 null（调用方回落到黑色，不至于抛错） */
function parseHex(hex: string): [number, number, number] | null {
  const raw = hex.trim().replace('#', '')
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw
  if (!/^[0-9a-f]{6}$/i.test(full)) return null
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number]
}

/** 把 `base` 朝 `target` 混 k（0 = 原色，1 = 目标色） */
function mixHex(base: string, target: string, k: number): string {
  const a = parseHex(base) ?? [0, 0, 0]
  const b = parseHex(target) ?? [0, 0, 0]
  const at = (x: number, y: number) => Math.round(x + (y - x) * k).toString(16).padStart(2, '0')
  return `#${at(a[0], b[0])}${at(a[1], b[1])}${at(a[2], b[2])}`
}

/**
 * 把按钮色摊成 sweep 要的四档 —— 从波的**背面到正面**：深 / 本色 / 浅 / 淡。
 * 走向照上游 demo 那一组（`BLUE = ['#0b3fb8', '#0a6cff', '#5aa9ff', '#d6e9ff']`）：深一档、本色、提亮两档。
 */
function sweepShadesOf(base: string): string[] {
  return [mixHex(base, '#000000', 0.45), base, mixHex(base, '#ffffff', 0.4), mixHex(base, '#ffffff', 0.82)]
}

const islandProps = computed(() => ({
  label: props.label,
  icon: props.icon,
  size: props.size,
  tone: props.tone,
  surface: props.surface,
  disabled: props.disabled,
  pendingLabel: props.pendingLabel,
  successLabel: props.successLabel,
  errorLabel: props.errorLabel,
  resetAfter: props.resetAfter,
  action: () => props.action?.(),
  sweep: props.sweep ? { from: 'center' as const, colors: sweepShadesOf(buttonColor.value) } : false,
}))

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
