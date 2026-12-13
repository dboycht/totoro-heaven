<template>
  <!--
    玻璃开关（2026-12-09 按 `code/web/liquid-glass-demo/SKILL.md` 重做）。

    两层口径与 GlassButton.vue 完全一致：
      · 主题选择：玻璃档 ⇒ 挂 React 岛（上游 Switch）；浅色/深色 ⇒ 原样 Vuetify v-switch。
        这是"这一档用什么设计语言"，不是 WebGL 兜底。
      · 换主题就重挂岛：resolvedTheme 一变卸了重建，避免上游 canvas 留着旧主题的 token。
  -->
  <v-switch
    v-if="!islandOn"
    :model-value="modelValue"
    :label="label"
    :disabled="disabled"
    :inset="inset"
    color="primary"
    density="compact"
    hide-details
    @update:model-value="emit('update:modelValue', $event === true)"
  />
  <span v-else ref="host" class="glass-switch-host" />
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useTheme } from 'vuetify'
import { isGlassMode, useAppTheme } from '~/composables/useAppTheme'
import { unmountGlass } from '~/glass/mount'
import { mountSwitch, paintSwitch } from '~/components/glass-switch/island'
import '~/assets/css/glass.css'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    /** 开关右边的文案；不传就只有开关本身（上游默认会给 "Notifications"，已在上游侧显式覆盖成空串） */
    label?: string
    description?: string
    size?: 'sm' | 'md' | 'lg'
    disabled?: boolean
    /**
     * 只影响**非玻璃档**的 `v-switch`（圆角轨道里塞住拇指，Material 3 那种观感）。
     * 上游玻璃开关没有这个参数 —— 玻璃档一律是它自己的形状，别把两档硬对齐。
     */
    inset?: boolean
  }>(),
  { size: 'md', disabled: false, inset: false },
)
const emit = defineEmits<{ 'update:modelValue': [value: boolean] }>()

const { mode, resolvedTheme } = useAppTheme()
const islandOn = computed(() => isGlassMode(mode.value))
const host = ref<HTMLElement | null>(null)
let root: ReturnType<typeof mountSwitch> | null = null

/** 轨道色跟 Vuetify 当前主题走（上游只收 hex/rgb/颜色名，所以传解析后的值，不传 CSS 变量） */
const FALLBACK_PRIMARY = '#2E7D32'
const vtTheme = (() => {
  try {
    return useTheme()
  } catch {
    return null
  }
})()
const trackColor = computed(() => {
  const c = vtTheme ? ((vtTheme.current.value.colors ?? {}) as Record<string, string>) : {}
  return c.primary || FALLBACK_PRIMARY
})

const islandProps = computed(() => ({
  checked: props.modelValue,
  label: props.label,
  description: props.description,
  size: props.size,
  disabled: props.disabled,
  color: trackColor.value,
  onChange: (next: boolean) => emit('update:modelValue', next),
}))

function attach() {
  if (!host.value || root) return
  root = mountSwitch(host.value, islandProps.value)
}

function detach() {
  unmountGlass(root)
  root = null
}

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
  if (root) paintSwitch(root, islandProps.value)
})
onBeforeUnmount(detach)
</script>
