<template>
  <!--
    对话框的玻璃档外壳（2026-12-13，移植台账 #11 `GlassDialog`）

    两层口径与其他玻璃壳一致：
      · 玻璃档 ⇒ 挂上游 `GlassDialog` 岛（面板 / 遮罩 / 焦点 / Esc 全归它）；
      · 浅色 / 深色 / 跟随系统 ⇒ 原样 Vuetify `v-dialog`，DOM 与改造前逐字一致（v-card 里三个槽）；
      · 换主题即卸岛重挂（避免上游 canvas 留着旧主题的 token）。

    内容怎么进玻璃面板：上游没有"塞 Vue 子树"的口子，所以岛里只留一个挂载点
    （`min-h-0 overflow-y-auto`，见 `components/glass-dialog/island.tsx`），Vue 用 `<Teleport>` 投进去。
    ⚠️ 投进去的内容不要再套一层 `v-card`：面板本身就是玻璃，再套一层就是"玻璃上叠玻璃"。
  -->
  <template v-if="islandOn">
    <div ref="mountHost" class="glass-dialog-mount" />
    <Teleport v-if="contentHost" :to="contentHost">
      <div class="glass-dialog-body"><slot /></div>
    </Teleport>
  </template>

  <v-dialog v-else v-model="model" :max-width="maxWidth" :scrollable="scrollable" :persistent="persistent">
    <v-card>
      <slot name="title" />
      <slot />
      <slot name="actions" />
    </v-card>
  </v-dialog>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { isGlassMode, useAppTheme } from '~/composables/useAppTheme'
import { unmountGlass } from '~/glass/mount'
import { mountDialog, paintDialog, type GlassDialogIslandProps } from '~/components/glass-dialog/island'
import '~/assets/css/glass.css'

const props = withDefaults(
  defineProps<{
    /** 玻璃档的面板标题（上游必填：读屏要靠它认这块面板；非玻璃档用 `#title` 槽自己画） */
    title: string
    /** 标题下一句（可选）。没有就别传：内容里的副标题已经说了，不要两处各写一遍 */
    description?: string
    /** 主按钮文案（关闭类动作用它；上游画成实心蓝） */
    primaryLabel?: string
    /** 主按钮是否禁用（如"正在提交"期间） */
    primaryDisabled?: boolean
    /** 次按钮文案（可选，如「看完整版本说明」） */
    secondaryLabel?: string
    onPrimary?: () => void
    onSecondary?: () => void
    /** 只影响非玻璃档的 `v-dialog`；玻璃档的宽度由上游定（28rem） */
    maxWidth?: number | string
    scrollable?: boolean
    /**
     * 只影响非玻璃档的 `v-dialog`（点遮罩/Esc 不关）。玻璃档上游没有这个口子 ——
     * 需要"关掉就等于选了稍后"的语义时，由调用方在 `open` 变 false 时自己兜（见 `DeviceProfilePrompt`）。
     */
    persistent?: boolean
    /**
     * 玻璃档额外类名，用来放宽上游固定的 28rem（见 `assets/css/glass.css` 的 `glass-dialog-pane--wide`）。
     * 非玻璃档不看这个。
     */
    paneClass?: string
  }>(),
  { primaryLabel: '关闭', maxWidth: 480, scrollable: false },
)

const model = defineModel<boolean>({ default: false })

const { mode, resolvedTheme } = useAppTheme()
const islandOn = computed(() => isGlassMode(mode.value))

const mountHost = ref<HTMLElement | null>(null)
/** 上游给的内容挂载点（岛挂好才有；关掉对话框时 React 会把它收回去 ⇒ 置 null） */
const contentHost = ref<HTMLElement | null>(null)
let root: ReturnType<typeof mountDialog> | null = null

/**
 * ⚠️ 必须是**稳定引用**：React 的 ref 回调一变就会"先 null 再 el"，
 * Vue 的 Teleport 会跟着卸载重挂（内容里的状态全丢）。
 */
function onContentHost(el: HTMLElement | null) {
  contentHost.value = el
}

function islandProps(): GlassDialogIslandProps {
  return {
    open: model.value,
    title: props.title,
    description: props.description,
    primaryLabel: props.primaryLabel,
    primaryDisabled: props.primaryDisabled,
    secondaryLabel: props.secondaryLabel,
    onOpenChange: (open: boolean) => {
      model.value = open
    },
    onPrimary: props.onPrimary,
    onSecondary: props.onSecondary,
    onContentHost,
    paneClass: props.paneClass,
  }
}

function attach() {
  if (!mountHost.value || root) return
  root = mountDialog(mountHost.value, islandProps())
}

function detach() {
  unmountGlass(root)
  root = null
  contentHost.value = null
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
// 开关与文案变化：重画（不重建 root），让上游的焦点/Esc 行为留着
watch(
  () => [model.value, props.title, props.description, props.primaryLabel, props.secondaryLabel] as const,
  () => {
    if (root) paintDialog(root, islandProps())
  },
)
onBeforeUnmount(detach)
</script>

<style scoped>
/* 投进玻璃面板的内容：Vuetify 那两层的默认内边距去掉（面板自己的 padding 已经够了） */
.glass-dialog-body :deep(.v-card-text),
.glass-dialog-body :deep(.v-card-subtitle) {
  padding: 0;
}
</style>
