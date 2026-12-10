<template>
  <!--
    玻璃滑杆（2026-12-10 按 `code/web/liquid-glass-demo/SKILL.md` 移植 #6）。

    玻璃档挂 React 岛：轨道是玻璃，拇指是一枚被按下去的透镜（按住会涨、会跟手）。
    浅色/深色档仍是原来的 Vuetify `v-slider`，观感不变。

    `drag-end`：只在这次手势真的改过值之后才发（`pointerdown` 起手 → 期间有 `change` → 抬起时发）。
    为什么不是无脑转发 pointerup：父组件的 `drag-end` 会落盘配速记忆、并让真实路径的"拖动覆盖归档"生效，
    误点一下也算"拖动"就错了。
  -->
  <v-slider
    v-if="!islandOn"
    :model-value="modelValue"
    :min="min"
    :max="max"
    :step="step"
    :disabled="disabled"
    density="compact"
    hide-details
    thumb-label
    @update:model-value="onFallbackChange"
    @end="emit('drag-end')"
  />
  <span
    v-else
    ref="host"
    class="glass-slider-host"
    @pointerdown="touched = false"
    @pointerup="finishGesture"
    @pointercancel="finishGesture"
    @keyup="finishGesture"
  />
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useTheme } from 'vuetify'
import { isGlassMode, useAppTheme } from '~/composables/useAppTheme'
import { unmountGlass } from '~/glass/mount'
import { mountSlider, paintSlider } from '~/components/glass-slider/island'
import '~/assets/css/glass.css'

const props = withDefaults(
  defineProps<{
    modelValue: number
    min: number
    max: number
    step?: number
    disabled?: boolean
    /** 已填充那段的颜色；不给就用 Vuetify 的 secondary（与原来的 v-slider `color="secondary"` 同源） */
    size?: 'sm' | 'md' | 'lg' | 'xl'
  }>(),
  { step: 1, disabled: false, size: 'md' },
)
const emit = defineEmits<{
  'update:modelValue': [value: number]
  /** 一次手势真的改过值、并且已经抬起（父组件据此落盘 / 覆盖归档） */
  'drag-end': []
}>()

const { mode, resolvedTheme } = useAppTheme()
const islandOn = computed(() => isGlassMode(mode.value))
const host = ref<HTMLElement | null>(null)
let root: ReturnType<typeof mountSlider> | null = null

/** 填充色跟 Vuetify 当前主题走（上游只收 hex/rgb/颜色名，所以传解析后的值，不传 CSS 变量） */
const FALLBACK_SECONDARY = '#26A69A'
const vtTheme = (() => {
  try {
    return useTheme()
  } catch {
    return null
  }
})()
const trackColor = computed(() => {
  const c = vtTheme ? ((vtTheme.current.value.colors ?? {}) as Record<string, string>) : {}
  return c.secondary || FALLBACK_SECONDARY
})

/** 这次手势有没有改过值（`drag-end` 的判据） */
const touched = ref(false)

const islandProps = computed(() => ({
  value: props.modelValue,
  min: props.min,
  max: props.max,
  step: props.step,
  color: trackColor.value,
  size: props.size,
  disabled: props.disabled,
  onChange: (next: number) => {
    touched.value = true
    emit('update:modelValue', next)
  },
}))

const finishGesture = () => {
  if (!touched.value) return
  touched.value = false
  emit('drag-end')
}

/** 非玻璃档：Vuetify 的 `@update:model-value` 给的是 number | null */
const onFallbackChange = (next: number | null) => {
  if (typeof next === 'number') emit('update:modelValue', next)
}

function attach() {
  if (!host.value || root) return
  root = mountSlider(host.value, islandProps.value)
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
  if (root) paintSlider(root, islandProps.value)
})
onBeforeUnmount(detach)
</script>
