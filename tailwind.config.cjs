/**
 * Tailwind 只给「玻璃库（glass/）」用：**不要 preflight**。
 *
 * 为什么：项目主体是 Vuetify，它自带一套 reset。Tailwind 的 preflight 会重置标题、列表、表单，
 * 和 Vuetify 叠在一起就是"全站悄悄变样"。
 *
 * ⚠️ 引用它的只有顶栏导航的玻璃岛（`components/glass-nav/*.tsx` + `components/GlassNavButtons.vue`）：
 * 那个组件里 `import '~/assets/css/glass.css'`，所以这份配置现在真的会被用上。
 */
module.exports = {
  content: ['./glass/**/*.{ts,tsx}', './components/glass-nav/**/*.{ts,tsx}'],
  corePlugins: { preflight: false },
  /** 上游组件用 `dark:` 变体；判据是 `<html class="dark">`（与 SKILL 第 6 节一致）。 */
  darkMode: ['selector', '[data-theme="dark"]', '.dark'],
  theme: { extend: {} },
  plugins: [],
}
