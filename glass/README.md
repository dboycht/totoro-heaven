# glass/ —— 液态玻璃基础库（已接入：顶栏 / 子页标签 / 卡片 / 对话框 / 表单控件）

上游 [bilalgursen/liquid-glass](https://github.com/bilalgursen/liquid-glass)（MIT）的 React 控件库，逐字拷贝。
**`glass/liquid-glass/**` 一个字不改**（许可见 `LICENSE-upstream.txt`）；定制只走 props / `className` / `--glass-tint`，
不往上游文件里加分支。

## 现状：谁在用

| 层 | 文件 | 说明 |
| --- | --- | --- |
| 挂载 | `glass/mount.tsx` | `mountGlass(container, node)` / `unmountGlass(root)`：一个容器只 `createRoot` 一次，卸载必须 `root.unmount()`（否则 canvas 与 WebGL 上下文留在内存里） |
| 内容层 | `glass/island.tsx` | `GlassSurface`：React 只画玻璃面，Vue 用 slot 叠文字与控件（两层绝对定位，互不认识） |
| 主题扫过 | `glass/theme-sweep.ts` | kit `glass-sweep` 的**薄封装**（`sweepToGlassLight`）：只换节奏与配色，动画本体全在上游；调用方是 `composables/useAppTheme.ts` |
| 顶栏 | `components/glass-nav/nav.tsx` ＋ `components/GlassNavButtons.vue` | 7 个入口；入口渲染在 `components/glass-tabs/links.tsx`（真 `<a href>`，中键/右键/⌘ 可用） |
| 图标 | `components/glass-icons/` | 语义名 → 内联 SVG（`icons.tsx`）＋ Vue 侧的 MDI 名单（`mdi.ts`）；MDI 的 `::before` 字形进不了透镜快照，玻璃档必须用这份 |

已接的控件 = Vue 壳 + `components/glass-<名字>/island.tsx`。非玻璃档回落到原来的 Vuetify 控件
（壳里按 `html.glass` 分岔；`GlassNavButtons` 例外，回落由父级换成 `v-btn`）：

| 壳 | 岛目录 | 非玻璃档 |
| --- | --- | --- |
| `GlassButton` | `glass-button` | `v-btn` |
| `GlassActionButton` | `glass-action-button` | `v-btn`（异步动作，玻璃档带 sweep 过场） |
| `GlassCardPanel` | `glass-card-panel` | `display: contents`（等于没有这一层） |
| `GlassDialog` | `glass-dialog` | `v-dialog > v-card` |
| `GlassSelect` | `glass-select` | `v-select` |
| `GlassSlider` | `glass-slider` | `v-slider` |
| `GlassSubTabs` | `glass-subtabs` | `v-tabs` |
| `GlassSwitch` | `glass-switch` | `v-switch` |
| `GlassThemeMenu` | `glass-theme-menu` | `v-menu` |

空壳（目录已建；`island.tsx` 里写着上游文件、动词、替什么与移植规矩）：
`glass-accordion`、`glass-badge`、`glass-button-group`、`glass-checkbox`、`glass-dropdown-menu`、`glass-input`、
`glass-menu`、`glass-popover`、`glass-search`、`glass-slide-to-confirm`、`glass-toast`。
其中 `glass-slide-to-confirm` 按用户口径暂不接（真实提交走 `GlassActionButton` 的 sweep 过场）。

试新控件先用沙箱页 `pages/glass-sandbox.vue`（最小复现 + 实时读数，已排除发布）。

判据：

```bash
ls components/glass-*/island.tsx | wc -l               # 20 个岛：已接 9 + 空壳 11
grep -rln "from '~/glass/mount'" components/*.vue | wc -l   # 10 = 表里 9 个壳 + 顶栏
```

## 三处接线（全在 `nuxt.config.ts`）

| # | 位置 | 做什么 |
| --- | --- | --- |
| 1 | `postcss.plugins.tailwindcss` | 只处理 `assets/css/glass.css`（`@tailwind utilities`，无 preflight）；配置在 `tailwind.config.cjs` |
| 2 | `vite.plugins` 的 `reactTsxPlugin()` | `enforce: 'pre'` 抢在 Vue 的 JSX 插件之前，用 esbuild 把 React 侧 `.tsx` 编成 JS（automatic 运行时） |
| 3 | `vite.vueJsx.exclude` | 双保险：让 Vue 的 JSX 插件不碰同一批文件 |

2 与 3 走同一条**路径前缀**规则（`REACT_TSX`：`glass/liquid-glass`、`glass`、`components/glass-<名字>`），
**新增岛时两处必须同时放宽**。漏了会静默变成 Vue VNode ⇒ React 抛
`Objects are not valid as a React child (found: object with keys {__v_isVNode, ...})`；
只写 `createElement`、没有 JSX 的岛照样正常，于是看起来像"个别组件坏了"。
约定：新岛一律放 `components/glass-<名字>/`。

判据：

```bash
curl 'http://127.0.0.1:3000/_nuxt/components/glass-nav/nav.tsx' | head -2   # 必须是 react/jsx-runtime
```

出现 `createVNode ... from "vue"` 就是插件没生效。**别建根级 `postcss.config.cjs`**：Nuxt 明确不支持，
写在那里 Tailwind 根本不跑，组件会拿到一堆无样式。

## 样式分两层

- `assets/css/glass-theme.css`：常驻（在 `nuxt.config.ts` 的 `css` 数组里），只有 `<html class="glass">` 时才改外观。
- `assets/css/glass.css`：Tailwind 的 utilities 层，由各壳按需 `import`。`tailwind.config.cjs` 的 `content`
  只扫 `glass/**` 与 `components/glass-nav/**` ⇒ 岛里新写的 `text-*` / `size-*` / `gap-*` 不会被生成，
  只有 `glass/**` 里出现过的类才安全（要么复用已有类，要么先放宽 `content`）。

## 为什么不能"只靠改主题"得到它

Vuetify 的主题只是几个颜色变量（`plugins/vuetify.ts`）。玻璃控件的折射、色散、边缘高光由
`glass/liquid-glass/engine.ts` 用 WebGL2 **逐帧画在 canvas 里**，不读 CSS 变量，所以换主题换不出它。

## 代价

| 项 | 量级 |
| --- | --- |
| React + ReactDOM | 约 75 KB gzip |
| 引擎与控件（按用到的切） | 约 50–66 KB gzip |
| canvas | 每块玻璃一个；同屏 3–5 块以内 |

## 判据（改完必须跑）

```bash
TZ=UTC npm run verify                           # 退出码 0
node _mp-analyze/scratch/verify_dev_parity.mjs  # 0 差异
```

界面（玻璃档）：切到「浅色（玻璃）」后顶栏与子页标签是 canvas 玻璃、控制台 `pageerror` 0；
切回普通浅色 `v-btn` / `v-tabs` 回来，再切回玻璃档仍是 canvas（重挂岛拿新 token，不吃旧缓存）。
