# glass/ —— 液态玻璃基础库（**已装进仓库，当前零引用**）

上游 [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass)（MIT）的 React 控件库，逐字拷贝，**一个字没改**（许可见 `LICENSE-upstream.txt`）。

## 现状

- **没有任何页面 import 它。** `nuxt.config.ts` 没把它加进 `css`，也没有路由引用 `.tsx`。
- 因此运行时**不加载**它：客户端包里没有 React、没有引擎、没有 canvas，界面与行为跟装它之前完全一样。
- 这是有意的：先把 B（玻璃栈）放进基础库，应用继续只用 A（Vuetify），要用时再按下面接。

## 为什么不能"只靠改主题"得到它

Vuetify 的主题只是 9 个颜色变量（`plugins/vuetify.ts:14-24`）。玻璃控件的折射、色散、边缘高光由
`glass/liquid-glass/engine.ts` 用 WebGL2 **逐帧画在 canvas 里**，不读 CSS 变量，所以主题切换换不出它。

## 接进来需要三步（还没做，等要用时按顺序）

1. **样式**：在目标页面 `import '~/assets/css/glass.css'`（Tailwind utilities，Tailwind 插件在 `nuxt.config.ts` 的 `postcss.plugins` 里，配置在 `tailwind.config.cjs`，preflight 关掉了，不会动 Vuetify）。
2. **挂岛**：Vue 里留一个容器，`onMounted` 用 `glass/mount.tsx` 的 `mountGlass()` 挂 React，`onBeforeUnmount` 里 `unmountGlass()`。
   容器里 React 只画玻璃面，Vue 用 slot 放内容 —— 见 `glass/island.tsx` 的 `GlassSurface`。
3. **主题同步**：切主题时**同时**写 `<html data-theme>` 与 `class`（引擎只认 class）。

## 代价（用上之后才产生）

| 项 | 量 |
| --- | --- |
| React + ReactDOM | 约 75 KB gzip |
| 引擎与控件（按用到的切） | 约 50–66 KB gzip |
| canvas | 每块玻璃一个；同屏 3–5 块以内，滚动时懒挂载 |

## 判据

装进来之后（零引用状态）必须同时满足：

```bash
npm run verify                                            # exit 0
node _mp-analyze/scratch/verify_dev_parity.mjs             # 0 差异
npm run build && grep -rl "react-dom" .output/public      # 必须无输出（没进客户端包）
```

第三条是"确实没被用上"的机械判据：只要产物里出现 React，就说明有代码把它拉进了 bundle。

保留量测（2026-12-08 实测）：客户端 JS **逐文件同大小**；CSS 总字节 **-384 B**，差异只有
"相邻同声明规则被合并成一条选择器列表"（如 `.v-field--variant-solo` 与 `-solo-filled` 的 box-shadow 合成一条），
计算值不变（样式没被改动，只是同内容的写法合并了）。
要完全零字节差异，就把 `nuxt.config.ts` 的 `postcss.plugins` 摘掉（那样 Tailwind 也不再生效）。

## Tailwind 挂在哪

- 插件在 `nuxt.config.ts` 的 **`postcss.plugins`**，配置在 `tailwind.config.cjs`。
- **不要**再建根级 `postcss.config.cjs`：Nuxt 明确不支持（`Using postcss.config.cjs is not supported together with Nuxt`），
  写在那里 Tailwind 根本不会跑，将来接页面会拿到一堆无样式组件。
