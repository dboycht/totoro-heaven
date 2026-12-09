/**
 * GlassMenu（Grow · 生长）—— **空壳，未移植**。
 *
 * 上游：`glass/liquid-glass/glass-menu.tsx`
 * 主控件：`GlassMenu`
 * 子件：`…Trigger / …Content / …Item / …CheckboxItem / …RadioGroup / …RadioItem / …Group / …Label / …Shortcut / …Separator / …Sub*`
 * 文档：https://liquidglass.onemorethink.dev/docs/menu
 * 替什么：顶栏主题菜单（带勾选的单选组，原 v-menu）
 * 状态：空壳。移植时照 `components/glass-button/island.tsx` 的接法 ——
 *   挂岛（`mountGlass`）→ 重画（`paint*`）→ 卸载（`unmountGlass`），再配一个 `components/Glass<名>.vue` 给 Vue 侧用。
 *
 * 移植前先过这三条（`code/web/liquid-glass-demo/SKILL.md` §1 / §3 / §10）：
 *   ① 上游文件**一个字不改**，定制只走 props / `className` / `--glass-tint`；
 *   ② 清透玻璃要有东西可弯：压在纯色面板上就用 `material="tinted"` + `bg-*`，否则读起来是一粒灰药丸；
 *   ③ **不要自己包** fallback / `prefers-reduced-motion` / WebGL 判断 —— 组件已经兜底。
 */
export {}
