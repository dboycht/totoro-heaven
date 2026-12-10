<template>
  <!--
    玻璃下拉（2026-12-10 按 `code/web/liquid-glass-demo/SKILL.md` 移植 #8）。

    用它而不是 v-select 的判据（SKILL §2 选型表）：表单里一个值、从几个里选一个 ⇒ GlassSelect。
    玻璃档挂 React 岛：列表整块是液态玻璃，从整颗按钮里拉伸出来（一根细脖颈连着，
    收起来时反向演一遍）；浅色/深色档仍是原来的 Vuetify `v-select`，观感不变。

    两层口径与 GlassButton.vue 完全一致：
      · 主题选择：玻璃档 ⇒ 挂岛；浅色/深色 ⇒ 原样 Vuetify。
      · 换主题就重挂岛：`resolvedTheme` 一变卸了重建，避免上游 canvas 留着旧主题的 token。
  -->
  <v-select
    v-if="!islandOn"
    :model-value="modelValue"
    :items="items"
    item-title="title"
    item-value="value"
    :label="label"
    :placeholder="placeholder"
    :menu-props="{ maxHeight: 420 }"
    :disabled="disabled"
    :density="density"
    hide-details
    @update:model-value="emit('update:modelValue', $event as string | null)"
  />
  <span v-else ref="host" class="glass-select-host" />
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { isGlassMode, useAppTheme } from '~/composables/useAppTheme'
import { unmountGlass } from '~/glass/mount'
import { mountSelect, paintSelect } from '~/components/glass-select/island'
import '~/assets/css/glass.css'

/** 选项形状与 `useDeviceProfile().selectItems` 同源（v-select 用 title/value，玻璃侧再映射成 label/value） */
export type GlassSelectItem = { title: string; value: string }

const props = withDefaults(
  defineProps<{
    /** 当前值；`''` / `null` = 未选 */
    modelValue?: string | null
    /** 字段名（上方那行字，也是无障碍名） */
    label: string
    items: GlassSelectItem[]
    placeholder?: string
    disabled?: boolean
    /** 非玻璃档（Vuetify `v-select`）的密度；玻璃档恒为上游的 48px 行高，不受它影响 */
    density?: 'compact' | 'comfortable'
  }>(),
  { modelValue: null, placeholder: undefined, disabled: false, density: 'compact' },
)
const emit = defineEmits<{ 'update:modelValue': [value: string | null] }>()

const { mode, resolvedTheme } = useAppTheme()
const islandOn = computed(() => isGlassMode(mode.value))
const host = ref<HTMLElement | null>(null)
let root: ReturnType<typeof mountSelect> | null = null

const islandProps = computed(() => ({
  label: props.label,
  options: props.items.map((i) => ({ value: i.value, label: i.title })),
  value: props.modelValue ?? null,
  placeholder: props.placeholder,
  disabled: props.disabled,
  onValueChange: (next: string | null) => emit('update:modelValue', next),
}))

function attach() {
  if (!host.value || root) return
  root = mountSelect(host.value, islandProps.value)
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
  if (root) paintSelect(root, islandProps.value)
})
onBeforeUnmount(detach)
</script>
