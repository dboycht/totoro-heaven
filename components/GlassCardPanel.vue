<template>
  <!--
    玻璃面板（2026-12-09，用户口径："全给我用玻璃"）：面板用上游 GlassCard，内容仍由 Vue 渲染（slot）。

    两层与控件壳同口径：
      · 主题选择：玻璃档 ⇒ 挂 React 岛；浅色/深色 ⇒ 什么也不挂（外壳 `display: contents`，等于没有这一层）；
      · 换主题重挂岛，并给清透玻璃写死着色调（见 `assets/css/glass.css`），免得沿用旧主题的缓存。
    ⚠️ 面板在外层、里面的控件是 canvas：引擎给面板拍"背后 DOM"时读不到那些 canvas。
       上游没有这种嵌套样例，所以我们先在沙箱页实测（`pages/glass-sandbox.vue`）再铺。
  -->
  <div ref="shell" class="glass-card-panel" :class="{ 'is-on': islandOn, 'is-fill': fill }">
    <div v-if="islandOn" ref="host" class="glass-card-panel__glass" aria-hidden="true" />
    <div class="glass-card-panel__content"><slot /></div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { isGlassMode, useAppTheme } from '~/composables/useAppTheme'
import { unmountGlass } from '~/glass/mount'
import { mountCard, paintCard } from '~/components/glass-card-panel/island'
import '~/assets/css/glass.css'

/**
 * `tint` 透给上游（清透玻璃的着色覆盖比例）；`live` 留给"背后有东西在动"的面板。
 *
 * `fill`（默认 true）= 面板撑满父容器高度，用来让**并排的两栏对齐**（/app 那两张就是这个用法）。
 * ⚠️ 但**堆叠**的多张面板不能开它：`v-col` 会被 flex 拉到行高，面板再 `height:100%` 就各自变成整行那么高
 * （2026-12-10 实测：跑步页左栏四张面板各 1409px，内容只有 75–663px）。堆叠的地方传 `:fill="false"`。
 */
const props = withDefaults(defineProps<{ tint?: number; live?: boolean; fill?: boolean }>(), { live: false, fill: true })

const { mode, resolvedTheme } = useAppTheme()
const islandOn = computed(() => isGlassMode(mode.value))
const host = ref<HTMLElement | null>(null)
let root: ReturnType<typeof mountCard> | null = null

const islandProps = () => ({ tint: props.tint, live: props.live })

function attach() {
  if (!host.value || root) return
  root = mountCard(host.value, islandProps())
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
watch(() => [props.tint, props.live] as const, () => {
  if (root) paintCard(root, islandProps())
})
onBeforeUnmount(detach)
</script>
