<template>
  <!--
    主题切换控件（2026-12-08）：顶栏一枚图标按钮，点开分两组选。
    上面一组是普通外观（浅色 / 深色 / 跟随系统），下面一组是液态玻璃皮肤（浅色 / 深色 / 自动切换）。
    图标本身反映当前生效的主题，标题里写明当前状态。
  -->
  <v-menu location="bottom end" :close-on-content-click="true">
    <template #activator="{ props }">
      <v-btn
        ref="activatorRef"
        v-bind="props"
        :icon="currentIcon"
        :title="`主题：${currentLabel}（点击切换）`"
        aria-label="主题切换"
        class="mr-1"
      />
    </template>

    <v-list density="compact" min-width="248">
      <template v-for="(group, gi) in groups" :key="group.title">
        <v-list-subheader>{{ group.title }}</v-list-subheader>
        <v-list-item
          v-for="opt in group.items"
          :key="opt.value"
          :subtitle="opt.hint"
          @click="pick(opt.value)"
        >
          <template #title>
            {{ opt.title }}<span v-if="opt.test" class="text-medium-emphasis">（测试）</span>
          </template>
          <template #prepend>
            <v-icon :icon="opt.icon" class="mr-3" />
          </template>
          <template #append>
            <v-icon v-if="mode === opt.value" icon="mdi-check" size="18" color="primary" />
          </template>
        </v-list-item>
        <v-divider v-if="gi < groups.length - 1" class="my-1" />
      </template>
    </v-list>
  </v-menu>
</template>

<script setup lang="ts">
import { isGlassMode, useAppTheme, type ThemeMode } from '~/composables/useAppTheme'

const { mode, resolvedTheme, setMode } = useAppTheme()

/**
 * 🆕 2026-12-09：把**触发它的这枚按钮**交给 `setMode` —— 切到「液态玻璃浅色」时，
 * 整页扫过的环从这个按钮的**中心**开出（用户口径：中心从右上角那个主题按钮开始扩散）。
 * 其余档不用这个参数。
 */
const activatorRef = ref<{ $el?: HTMLElement } | null>(null)
function pick(m: ThemeMode): void {
  const el = (activatorRef.value?.$el as HTMLElement | undefined) ?? null
  setMode(m, el)
}

interface Option {
  value: ThemeMode
  title: string
  hint: string
  icon: string
  /** 实验性外观：文案后标「（测试）」，用户据此判断"这是新东西、可能会变" */
  test?: boolean
}

/**
 * 六个选项分两组：前三个只换配色，后三个在此基础上叠加玻璃皮肤（半透明 + 模糊 + 高光）。
 * 提示语写"看得见的结果"，不写实现方式（用户不关心 backdrop-filter）。
 */
const groups: { title: string; items: Option[] }[] = [
  {
    title: '外观',
    items: [
      { value: 'light', title: '浅色', hint: '白色底、深色字', icon: 'mdi-weather-sunny' },
      { value: 'dark', title: '深色', hint: '原深色皮肤（默认）', icon: 'mdi-weather-night' },
      { value: 'system', title: '跟随系统', hint: '随系统深色模式自动切换', icon: 'mdi-theme-light-dark' },
    ],
  },
  {
    title: '液态玻璃',
    items: [
      { value: 'glass-light', title: '液态玻璃浅色', hint: '半透明面板 + 彩色光斑壁纸', icon: 'mdi-blur', test: true },
      { value: 'glass-dark', title: '液态玻璃深色', hint: '深色玻璃，夜里不刺眼', icon: 'mdi-blur', test: true },
      { value: 'glass-auto', title: '液态玻璃自动切换', hint: '跟随系统的玻璃皮肤', icon: 'mdi-blur-radial', test: true },
    ],
  },
]

const currentIcon = computed(() => {
  if (isGlassMode(mode.value)) {
    return mode.value === 'glass-auto' ? 'mdi-blur-radial' : 'mdi-blur'
  }
  if (mode.value === 'system') return 'mdi-theme-light-dark'
  return resolvedTheme.value === 'dark' ? 'mdi-weather-night' : 'mdi-weather-sunny'
})

function labelOf(m: ThemeMode): string {
  const all = groups.flatMap((g) => g.items)
  return all.find((o) => o.value === m)?.title ?? m
}

const currentLabel = computed(() => {
  if (mode.value === 'system' || mode.value === 'glass-auto') {
    return `${labelOf(mode.value)}（当前${resolvedTheme.value === 'dark' ? '深色' : '浅色'}）`
  }
  return labelOf(mode.value)
})
</script>
