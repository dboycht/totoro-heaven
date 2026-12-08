/**
 * Tailwind 只给「玻璃库（glass/）」用：**不要 preflight**。
 *
 * 为什么：项目主体是 Vuetify，它自带一套 reset。Tailwind 的 preflight 会重置标题、列表、表单，
 * 和 Vuetify 叠在一起就是"全站悄悄变样"。
 *
 * ⚠️ 现在**没有任何页面引用玻璃库**，所以这份配置不会被用上（`assets/css/glass.css` 没进 `nuxt.config` 的 `css` 数组）。
 * 第一次要用玻璃时：在页面里 `import '~/assets/css/glass.css'`，再按 `glass/README.md` 挂岛。
 */
module.exports = {
  content: ['./glass/**/*.{ts,tsx}'],
  corePlugins: { preflight: false },
  /** 上游组件用 `dark:` 变体；判据是 `<html class="dark">`（与 SKILL 第 6 节一致）。 */
  darkMode: ['selector', '[data-theme="dark"]', '.dark'],
  theme: { extend: {} },
  plugins: [],
}
