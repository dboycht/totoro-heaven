<template>
  <!--
    主题切换控件（2026-12-08）：顶栏一枚图标按钮，点开选「浅色 / 深色 / 跟随系统」。
    图标本身反映当前生效的主题（跟随系统时是「自动」图标），标题里写明当前状态。
  -->
  <v-menu location="bottom end" :close-on-content-click="true">
    <template #activator="{ props }">
      <v-btn
        v-bind="props"
        :icon="currentIcon"
        :title="`主题：${currentLabel}（点击切换）`"
        aria-label="主题切换"
        class="mr-1"
      />
    </template>

    <v-list density="compact" min-width="220">
      <v-list-subheader>外观</v-list-subheader>
      <v-list-item
        v-for="opt in options"
        :key="opt.value"
        :title="opt.title"
        :subtitle="opt.hint"
        @click="setMode(opt.value)"
      >
        <template #prepend>
          <v-icon :icon="opt.icon" class="mr-3" />
        </template>
        <template #append>
          <v-icon v-if="mode === opt.value" icon="mdi-check" size="18" color="primary" />
        </template>
      </v-list-item>
    </v-list>
  </v-menu>
</template>

<script setup lang="ts">
import { useAppTheme, type ThemeMode } from '~/composables/useAppTheme'

const { mode, resolvedTheme, setMode } = useAppTheme()

/**
 * 三个选项。`system` 的副标题里带上"现在是深/浅"，用户才知道跟随系统当前会得到什么
 * （否则点了没明显变化时会以为失效）。
 */
const options: { value: ThemeMode; title: string; hint: string; icon: string }[] = [
  { value: 'light', title: '浅色', hint: '白色底、深色字', icon: 'mdi-weather-sunny' },
  { value: 'dark', title: '深色', hint: '原深色皮肤', icon: 'mdi-weather-night' },
  { value: 'system', title: '跟随系统', hint: '随系统深色模式自动切换', icon: 'mdi-theme-light-dark' },
]

const currentIcon = computed(() => {
  if (mode.value === 'system') return 'mdi-theme-light-dark'
  return resolvedTheme.value === 'dark' ? 'mdi-weather-night' : 'mdi-weather-sunny'
})

const currentLabel = computed(() => {
  if (mode.value === 'system') {
    return `跟随系统（当前${resolvedTheme.value === 'dark' ? '深色' : '浅色'}）`
  }
  return mode.value === 'dark' ? '深色' : '浅色'
})
</script>
