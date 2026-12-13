/**
 * 子页标签条的玻璃岛（React 侧，2026-12-12）
 *
 * 用途：把「跑步」「我的场地」两组子页标签（原 Vuetify `v-tabs`）在**玻璃档**换成玻璃标签栏，
 * 与顶栏那颗玻璃标签栏同一套控件、同一套观感（整条一块玻璃 + 一枚滑动的透镜）。
 *
 * 边界（与 `components/glass-nav/nav.tsx` 同口径）：
 *   ① 这个文件**只转述**：有哪些标签、亮哪个、写什么字都由 Vue 侧传进来；不读路由、不读主题、不碰数据。
 *   ② 不写任何"像玻璃"的样式（外观全部来自上游组件与引擎）。
 *   ③ 图标是**内联 SVG**（Hugeicons），不是 MDI 字体：透镜扫过时要把背后的 DOM 拍成快照，
 *      而 MDI 的字形在 `::before` 里 —— 伪元素进不了快照，图标会在动画里消失（见下面 `ICONS` 的注释）。
 *   ④ 选中交回 Vue（`onNavigate`）做路由跳转；入口本身是**真 `<a href>`**
 *      （走 `components/glass-tabs/links.tsx`）⇒ 中键新开、右键复制链接、悬停看 URL 可用。
 */
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react'
import {
  ClipboardIcon,
  EditRoadIcon,
  FileSearchIcon,
  ListViewIcon,
  MapPinIcon,
  MapsEditingIcon,
  Route01Icon,
  RunningShoesIcon,
  Sun02Icon,
} from '@hugeicons/core-free-icons'
import { createElement } from 'react'
import type { Root } from 'react-dom/client'
import { mountGlass } from '../../glass/mount'
import { GlassTabsLinks } from '../glass-tabs/links'

/**
 * 子页图标：**必须是真 SVG（Hugeicons），不能用 MDI 字体类**。
 *
 * ⚠️ 2026-12-12 实测（用户反馈"点下去移动时图标会消失"）：引擎画透镜时要把控件背后的 DOM
 *    拍成一张图（`dom-snapshot.ts`），而 MDI 图标是 `::before` 里放字形 —— **伪元素进不了那张快照**。
 *    于是透镜扫过时文字在、图标没了，停下来才又出现。顶栏那颗本来就用 Hugeicons（内联 `<svg>`），所以没问题。
 *    SKILL §3 的"看不见清单"里已经有 `::before` / `::after`，这里是它在图标上的具体表现。
 *
 * 键沿用 `GROUP.tabs` 里的 MDI 名（那是给非玻璃档 `v-tab` 用的），只在这一处翻译成 SVG。
 *
 * ⚠️ 这张表**必须覆盖三组分组页里出现的每一个 `icon:`**（跑步 / 我的场地 / 数据）。
 *    少一条不会报错 —— 那个标签在玻璃档就**没有图标**（`ICONS[name]` 取不到 ⇒ icon 传 undefined）。
 *    2026-12-13 用户正是这样发现「数据」那三个（记录 / 日志 / 诊断）没图标的。
 *    判据：`grep -h "icon: 'mdi-" pages/<分组>/[tab].vue | sort -u` 的每个名字都要在这张表里。
 *    （⚠️ 别在注释里写通配符 `星号 斜杠` —— 那会提前闭合块注释，编译直接报 "Syntax error"。）
 */
const ICONS: Record<string, IconSvgElement> = {
  'mdi-white-balance-sunny': Sun02Icon,
  'mdi-map-marker-path': Route01Icon,
  'mdi-run': RunningShoesIcon,
  'mdi-vector-polyline': EditRoadIcon,
  'mdi-map-marker-radius-outline': MapPinIcon,
  'mdi-vector-curve': MapsEditingIcon,
  // 数据组（2026-12-13 补）：记录 / 日志 / 诊断
  'mdi-format-list-bulleted': ListViewIcon,
  'mdi-text-box-search-outline': FileSearchIcon,
  'mdi-clipboard-pulse-outline': ClipboardIcon,
}

export type GlassSubtabItem = {
  /** 子页 key（= 路由段），如 `sunrun` */
  value: string
  /** 这个子页的地址（`<a href>` 的值），如 `/runs/ytu` */
  href: string
  label: string
  /** MDI 类名，如 `mdi-run`（Vue 侧原样传来） */
  icon?: string
}

export type GlassSubtabRowProps = {
  items: GlassSubtabItem[]
  /** 当前子页 key；空串表示不在本组任何子页里（不会高亮） */
  active: string
  /** 无障碍名（这一条标签栏叫什么），如「跑步子页」 */
  ariaLabel: string
  onNavigate: (value: string) => void
}

/** 一条玻璃标签栏；选中项由上游的滑动透镜标出 */
export function GlassSubtabRow({ items, active, ariaLabel, onNavigate }: GlassSubtabRowProps) {
  return (
    <GlassTabsLinks
      aria-label={ariaLabel}
      size="md"
      value={active || null}
      onValueChange={onNavigate}
      options={items.map((item) => ({
        value: item.value,
        href: item.href,
        label: item.label,
        icon: item.icon && ICONS[item.icon] ? <HugeiconsIcon icon={ICONS[item.icon]!} /> : undefined,
      }))}
    />
  )
}

/** 挂岛：同一容器只 `createRoot` 一次（见 `glass/mount.tsx` 判据①） */
export function mountSubtabRow(container: HTMLElement, props: GlassSubtabRowProps): Root {
  return mountGlass(container, createElement(GlassSubtabRow, props))
}

/** 重画（当前子页或标签集合变化时用；不重建 root） */
export function paintSubtabRow(root: Root, props: GlassSubtabRowProps): void {
  root.render(createElement(GlassSubtabRow, props))
}
