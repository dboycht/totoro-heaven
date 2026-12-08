/**
 * PostCSS：Tailwind + autoprefixer。
 *
 * 判据：Vuetify 的样式表里没有 `@tailwind` 指令 ⇒ Tailwind 原样放过，不会被改写；
 * 只有 `assets/css/glass.css`（目前没被任何页面引用）会被处理。
 * 改完必须 `npm run build` 复核客户端产物与改动前一致（`glass/README.md` 有比对方法）。
 */
module.exports = {
  plugins: {
    tailwindcss: {},
    autoprefixer: {},
  },
}
