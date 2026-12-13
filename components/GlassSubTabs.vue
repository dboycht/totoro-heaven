<template>
  <!--
    子页标签条（2026-12-12）：玻璃档挂上游 `GlassTabs` 岛，浅色/深色档原样 Vuetify `v-tabs`。

    两层口径与本项目其他玻璃壳（`GlassButton` / `GlassSelect` / `GlassSwitch`）一致：
      · 主题选择：玻璃档 ⇒ 挂岛；其余档 ⇒ 原样 Vuetify；
      · 换主题就重挂岛：`resolvedTheme` 一变卸了重建，避免上游 canvas 留着旧主题的 token。

    为什么标签条要单独一个组件：跑步与我的场地两处子页标签的写法必须一致（观感、无障碍名、
    路由语义），否则下次只改一处就会分叉。
  -->
  <v-tabs v-if="!islandOn" :model-value="active" density="compact" color="primary" v-bind="$attrs">
    <v-tab
      v-for="t in items"
      :key="t.key"
      :value="t.key"
      :to="`${base}/${t.key}`"
      :prepend-icon="t.icon"
    >
      {{ t.label }}
    </v-tab>
  </v-tabs>
  <div v-else ref="host" class="glass-subtabs-host" v-bind="$attrs" />
</template>

<script setup lang="ts">
import { nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { isGlassMode, useAppTheme } from '~/composables/useAppTheme'
import { unmountGlass } from '~/glass/mount'
import { mountSubtabRow, paintSubtabRow, type GlassSubtabItem } from '~/components/glass-subtabs/island'
import '~/assets/css/glass.css'

/** 子页定义（与 `pages/<分组>/[tab].vue` 的 `GROUP.tabs` 同形；图标是 MDI 类名） */
export interface SubtabItem {
  key: string
  label: string
  icon: string
}

const props = defineProps<{
  /** 分组基路径，如 `/field`（仅 Vuetify 档用于 `:to`） */
  base: string
  items: readonly SubtabItem[]
  /** 当前子页 key */
  active: string
  /** 无障碍名（玻璃档必填：上游 `GlassTabs` 要求一条标签栏有名字） */
  ariaLabel?: string
}>()
const emit = defineEmits<{ (e: 'go', key: string): void }>()

defineOptions({ inheritAttrs: false })

const { mode, resolvedTheme } = useAppTheme()
const islandOn = computed(() => isGlassMode(mode.value))
const host = ref<HTMLElement | null>(null)
let root: ReturnType<typeof mountSubtabRow> | null = null

/** 当前 props 的岛参数（挂岛与重画共用同一份，避免两处写法漂移） */
function islandProps() {
  return {
    items: props.items.map(
      (t): GlassSubtabItem => ({ value: t.key, href: `${props.base}/${t.key}`, label: t.label, icon: t.icon }),
    ),
    active: props.active,
    ariaLabel: props.ariaLabel ?? '子页',
    onNavigate: (value: string) => emit('go', value),
  }
}

/** 卸要在 DOM 还在时做（watcher 是 pre），挂要等 host 渲染出来（nextTick） */
function sync() {
  if (islandOn.value) nextTick(attach)
  else detach()
}

function attach() {
  if (!host.value || root) return
  root = mountSubtabRow(host.value, islandProps())
}

function detach() {
  unmountGlass(root)
  root = null
}

onMounted(sync)
watch(islandOn, sync)
watch(resolvedTheme, () => {
  detach()
  nextTick(attach)
})
// 标签集合 / 当前项变化：重画而不是重挂（焦点与透镜位置留在原地）
watch(
  () => [props.active, props.items] as const,
  () => {
    if (root) paintSubtabRow(root, islandProps())
  },
  { deep: true },
)
onBeforeUnmount(detach)
</script>
