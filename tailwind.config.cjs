/**
 * Tailwind 只给「玻璃库（glass/）」用：**不要 preflight**。
 *
 * 为什么：项目主体是 Vuetify，它自带一套 reset。Tailwind 的 preflight 会重置标题、列表、表单，
 * 和 Vuetify 叠在一起就是"全站悄悄变样"。
 *
 * ⚠️ 引用它的是各个玻璃壳（`components/Glass*.vue` 里 `import '~/assets/css/glass.css'`）。
 * `content` 只扫 `glass/**` 与 `components/glass-nav/**` ⇒ 岛（`components/glass-<名字>/island.tsx`）里写的
 * utilities 必须是 `glass/**` 里已出现过的类；要新类先放宽 `content`，否则那条样式不会生成。
 */
module.exports = {
  content: ['./glass/**/*.{ts,tsx}', './components/glass-nav/**/*.{ts,tsx}'],
  corePlugins: { preflight: false },
  /** 上游组件用 `dark:` 变体；判据是 `<html class="dark">`（与 SKILL 第 6 节一致）。 */
  darkMode: ['selector', '[data-theme="dark"]', '.dark'],
  theme: { extend: {} },
  plugins: [],
}
