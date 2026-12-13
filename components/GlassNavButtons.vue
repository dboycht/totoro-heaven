<template>
  <!--
    顶栏导航的玻璃标签栏（2026-12-08）。

    这个组件只做三件事：给 React 岛一个容器、把 Vue 侧的数据（条目 / 当前项）递进去、
    把入口点击转成 Vue 的导航事件。入口（真 `<a href>`，2026-12-13）与动效全部来自上游玻璃库，
    这里不写任何玻璃样式 —— 理由与边界见 `components/glass-nav/nav.tsx`。
  -->
  <div ref="host" class="glass-nav" />
</template>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { unmountGlass } from '~/glass/mount'
import { mountNav, paintNav, type GlassNavItem } from '~/components/glass-nav/nav'
import '~/assets/css/glass.css'

const props = defineProps<{ items: GlassNavItem[]; active: string }>()
const emit = defineEmits<{ (e: 'go', to: string): void }>()

const host = ref<HTMLElement | null>(null)
let root: ReturnType<typeof mountNav> | null = null

/** 当前 props 的岛参数（挂岛与重画共用同一份，避免两处写法漂移） */
function islandProps() {
  return {
    items: props.items,
    active: props.active,
    onNavigate: (to: string) => emit('go', to),
  }
}

onMounted(() => {
  if (!host.value) return
  root = mountNav(host.value, islandProps())
})

watch(
  () => [props.active, props.items] as const,
  () => {
    if (root) paintNav(root, islandProps())
  },
  { deep: true },
)

onBeforeUnmount(() => {
  unmountGlass(root)
  root = null
})
</script>
