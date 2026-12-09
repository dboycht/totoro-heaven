<template>
  <!--
    玻璃按钮（2026-12-09 按 `code/web/liquid-glass-demo/SKILL.md` 重做）。

    这一层只做两件事，别让它长更多：
      · 主题选择：玻璃档（glass-light 等）⇒ 挂 React 岛用上游 GlassButton；浅色/深色 ⇒ 原样 Vuetify v-btn。
        这是"这一档用什么设计语言"，不是 WebGL 兜底 —— 上游组件自己会退回纯 CSS 外观。
      · 换主题就重挂岛：resolvedTheme 一变就卸了重建（上游 canvas 只在 React 重渲染时重画，重挂保证拿到新 token）。
  -->
  <v-btn
    v-if="!islandOn"
    :color="fallback.color"
    :variant="fallback.variant"
    :prepend-icon="icon ? MDI[icon] : undefined"
    :loading="loading"
    :disabled="disabled"
    :size="size === 'sm' ? 'small' : size === 'lg' ? 'large' : undefined"
    @click="emit('click')"
  >
    {{ label }}
  </v-btn>
  <span v-else ref="host" class="glass-button-host" />
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useTheme } from 'vuetify'
import { isGlassMode, useAppTheme } from '~/composables/useAppTheme'
import { unmountGlass } from '~/glass/mount'
import { mountButton, paintButton, type GlassButtonIcon } from '~/components/glass-button/island'
import { GLASS_MDI_ICONS as MDI } from '~/components/glass-icons/mdi'
import '~/assets/css/glass.css'

/**
 * `tone` 是"这颗按钮是什么身份"的唯一出处（两边各自翻译，不各写一套）：
 *   plain —— 次要动作：玻璃档用清透玻璃，Vuetify 档 variant="text"；
 *   primary / success —— 主动作：玻璃档用主题色**着色玻璃**（清透压在素面板上会读成灰药丸，见 SKILL §3），
 *                        Vuetify 档是实心色块；
 *   warning —— 破坏性动作：不加色块，两边都只把"字"染成警示色。
 */
const props = withDefaults(
  defineProps<{
    label: string
    icon?: GlassButtonIcon
    size?: 'sm' | 'md' | 'lg' | 'xl'
    tone?: 'plain' | 'primary' | 'success' | 'warning'
    /**
     * 有没有"实体底"：压在**平坦素面板**上的按钮要开它（`material="tinted"` + 面板色底 + 一道细边）。
     * 依据 `SKILL.md` §3：清透玻璃压在平坦纯色上会读成"一粒灰药丸"；上游 demo 的 Cancel 就是这么做的。
     * 不开 = 清透玻璃，适合背后有网格/渐变/图等"可弯的东西"的场合。
     * （非玻璃档的 Vuetify 回退按钮不受它影响 —— 那两档保持原来的 text 按钮观感。）
     */
    surface?: boolean
    /** 整行宽（原 `v-btn block`） */
    block?: boolean
    disabled?: boolean
    loading?: boolean
    /** loading 期间的文案（不传维持原文案）：玻璃档会触发上游 GlassSwap 的逐字模糊换入 */
    pendingLabel?: string
  }>(),
  { size: 'md', tone: 'plain', surface: false, block: false, disabled: false, loading: false },
)
const emit = defineEmits<{ (e: 'click'): void }>()

const { mode, resolvedTheme } = useAppTheme()
const islandOn = computed(() => isGlassMode(mode.value))
const host = ref<HTMLElement | null>(null)
let root: ReturnType<typeof mountButton> | null = null

/** 主题色从 Vuetify 当前主题读，不写死品牌色（取不到就退回浅色主题的品牌值） */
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
    /** 实体底（`surface`）用的面板色与字色：照上游 demo 的 Cancel（`bg-white text-neutral-900` + 一道细边） */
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
  /** pending 期间换成 `pendingLabel`（没传维持原文案）：上游 `GlassSwap` 会把换字演成模糊渐入 */
  const label = props.loading && props.pendingLabel ? props.pendingLabel : props.label
  /** 实体底：`surface` 或主动作（primary/success）都要 `tinted`；只有"次要 + 无实体底"才用清透玻璃 */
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
    label,
    icon: props.icon,
    size: props.size,
    material: tinted ? ('tinted' as const) : ('clear' as const),
    background,
    color,
    borderColor: props.surface ? p.surfaceBorder : undefined,
    block: props.block,
    disabled: props.disabled || props.loading,
    onClick: () => emit('click'),
  }
})

function attach() {
  if (!host.value || root) return
  root = mountButton(host.value, islandProps.value)
}

function detach() {
  unmountGlass(root)
  root = null
}

/** 卸要在 DOM 还在时做（watcher 是 pre），挂要等 host 渲染出来（nextTick） */
function sync() {
  if (islandOn.value) nextTick(attach)
  else detach()
}

onMounted(sync)
watch(islandOn, sync)
watch(resolvedTheme, () => {
  detach()
  nextTick(attach)
})
watch(islandProps, () => {
  if (root) paintButton(root, islandProps.value)
})
onBeforeUnmount(detach)
</script>
