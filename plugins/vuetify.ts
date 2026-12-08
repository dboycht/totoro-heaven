import { createVuetify } from 'vuetify'
import * as components from 'vuetify/components'
import * as directives from 'vuetify/directives'
import { initialThemeName, installAppTheme } from '~/composables/useAppTheme'

/**
 * 两套主题（2026-12-08 加浅色）。
 *
 * 品牌色沿用原来的绿/青/橙，只调**对比度**：浅色底上 `#4CAF50` 配白字只有 2.9:1，
 * 所以浅色主题的 primary/success 压到 `#2E7D32`（3.9:1 以上），深色主题保持原值不动
 * —— 深色是历史皮肤，不在这次改动范围内。
 *
 * ⚠️ 两套都要显式写全：只给 `dark` 的话 `theme.global.name = 'light'` 会切到 Vuetify 自带默认浅色
 *   （紫色 primary、白背景），与品牌色不一致。
 */
const brand = {
  secondary: '#26A69A',
  accent: '#FFB74D',
  error: '#EF5350',
  info: '#42A5F5',
  success: '#66BB6A',
  warning: '#FFA726',
} as const

export default defineNuxtPlugin((nuxtApp) => {
  const vuetify = createVuetify({
    components,
    directives,
    theme: {
      // 启动前先按本机偏好解析（`system` 时看系统），避免先深后浅闪一下
      defaultTheme: initialThemeName(),
      themes: {
        dark: {
          dark: true,
          colors: {
            ...brand,
            primary: '#4CAF50',
            background: '#121212',
            surface: '#1E1E1E',
          },
        },
        light: {
          dark: false,
          colors: {
            ...brand,
            // 深一档的绿/青/橙：白底上文字与按钮才够对比度
            primary: '#2E7D32',
            secondary: '#00796B',
            accent: '#EF6C00',
            error: '#C62828',
            info: '#1565C0',
            success: '#2E7D32',
            warning: '#EF6C00',
            background: '#F5F6F8',
            surface: '#FFFFFF',
          },
        },
      },
    },
    defaults: {
      VBtn: { variant: 'tonal' },
      VCard: { variant: 'elevated' },
    },
  })
  // 装好主题实例：之后 `useAppTheme()` 的切换才真正作用到 Vuetify，并同步 `<html data-theme>`
  installAppTheme(vuetify.theme)
  nuxtApp.vueApp.use(vuetify)
})
