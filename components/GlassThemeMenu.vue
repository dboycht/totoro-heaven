<template>
  <!--
    顶栏「主题」菜单——玻璃档的那一半（2026-12-12，移植台账 #12 GlassMenu）。

    两层口径与其他玻璃壳一致：玻璃档挂上游 `GlassMenu` 岛；浅色/深色/跟随系统档仍用
    `ThemeSwitch.vue` 里原来那个 Vuetify `v-menu`（观感逐字不变）。

    ⚠️ 这枚按钮是「切到液态玻璃浅色」时整页扫过的圆心锚点：`setMode(next, control)` 用它的矩形
       算 `sweepFrom(el, 'center')`。所以选择回调必须把触发器元素一起交回
       （`pick(value, control)`），由壳层去 `querySelector('[aria-label="主题切换"]')` 取 ——
       岛里的 React 拿不到稳定引用，也不该关心动画。
  -->
  <div ref="host" class="glass-theme-menu-host" />
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useAppTheme } from '~/composables/useAppTheme'
import { unmountGlass } from '~/glass/mount'
import { mountThemeMenu, paintThemeMenu, type ThemeMenuGroup } from '~/components/glass-theme-menu/island'
import '~/assets/css/glass.css'

const props = defineProps<{
  /** 分组与条目（与 `ThemeSwitch.vue` 的 `groups` 同一份数据，不在这里再定义） */
  groups: readonly ThemeMenuGroup[]
  /** 当前模式 */
  value: string
  /** 触发器图标（MDI 类名） */
  icon: string
  /** 触发器无障碍名 / 悬停提示 */
  label: string
}>()
const emit = defineEmits<{ (e: 'pick', value: string, control: Element | null): void }>()

const { resolvedTheme } = useAppTheme()
const host = ref<HTMLElement | null>(null)
let root: ReturnType<typeof mountThemeMenu> | null = null

function islandProps() {
  return {
    groups: props.groups.map((g) => ({ title: g.title, items: g.items.map((i) => ({ ...i })) })),
    value: props.value,
    icon: props.icon,
    label: props.label,
    onPick: (value: string) => {
      const el = host.value?.querySelector('[aria-label="主题切换"]') ?? null
      emit('pick', value, el)
    },
  }
}

function attach() {
  if (!host.value || root) return
  root = mountThemeMenu(host.value, islandProps())
}

function detach() {
  unmountGlass(root)
  root = null
}

onMounted(() => nextTick(attach))
// 换深浅即重挂岛：上游 canvas 只在 React 重渲染时重画，重挂保证拿到新主题的 token
watch(resolvedTheme, () => {
  detach()
  nextTick(attach)
})
watch(
  () => [props.value, props.icon, props.groups] as const,
  () => {
    if (root) paintThemeMenu(root, islandProps())
  },
  { deep: true },
)
onBeforeUnmount(detach)
</script>
