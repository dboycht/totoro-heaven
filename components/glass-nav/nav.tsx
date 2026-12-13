/**
 * 顶栏导航的玻璃按钮岛（React 侧，2026-12-08）
 *
 * 为什么要有这个文件：顶栏 7 个入口要用上游液态玻璃的 `Tabs`（`glass/liquid-glass/glass-tabs.tsx`），
 * 它是 React 组件、玻璃面由 WebGL 逐帧画在 canvas 里 —— Vue 里挂不了，只能按 `glass/README.md` 的
 * 第二步留一个容器、挂一个 React 岛。这里就是岛的**内容**：一条玻璃标签栏。
 *
 * 为什么是 Tabs 而不是一排 Button（用户 2026-12-08：「这个观感不好，改成 tabs」）：
 * 7 个独立药丸各画一块玻璃，看上去是一堆浮起的小块；Tabs 是**一整块玻璃 + 一枚滑动的透镜**，
 * 选中项像透镜一样滑过去、途经的标签被放大 —— 这正是顶栏"一组平级入口"该有的样子，
 * 而且整条只画一块玻璃（canvas 从 7 块降到 1 块）。
 *
 * 边界（判据）：
 *   ① 这个文件**只转述**：点哪个、亮哪个、写什么字都由 Vue 通过 props 传进来；
 *      岛里不读路由、不读主题、不碰用户数据。
 *   ② React 只画面，这里不写任何"像玻璃"的样式（外观全部来自上游组件与引擎）。
 *   ③ 导航用回调交回 Vue（`onNavigate`）做路由跳转；但**入口本身是真 `<a href>`**
 *      （走 `components/glass-tabs/links.tsx`，上游 `GlassTabs` 没有 `asChild`/`render` 透传，
 *      只能在我们这层组合）⇒ 中键新开、右键复制链接、悬停看 URL 都回来了（HANDOVER 待办 24）。
 */
import { HugeiconsIcon, type IconSvgElement } from '@hugeicons/react'
import {
  AlarmClockCheckIcon,
  Database01Icon,
  FavouriteIcon,
  Home01Icon,
  Image01Icon,
  MapPinIcon,
  WorkoutRunIcon,
} from '@hugeicons/core-free-icons'
import { createElement } from 'react'
import type { Root } from 'react-dom/client'
import { mountGlass } from '../../glass/mount'
import { GlassTabsLinks } from '../glass-tabs/links'

/** 图标只按"含义"取名；具体用哪一枚 Hugeicons 由这里一处决定（Vue 侧不关心图标库） */
export type GlassNavIcon = 'home' | 'run' | 'morning' | 'field' | 'data' | 'version' | 'credits'

const ICONS: Record<GlassNavIcon, IconSvgElement> = {
  home: Home01Icon,
  run: WorkoutRunIcon,
  morning: AlarmClockCheckIcon,
  field: MapPinIcon,
  data: Database01Icon,
  version: Image01Icon,
  credits: FavouriteIcon,
}

export type GlassNavItem = {
  /** 目标路由（Vue 侧给；点击后原样交回） */
  to: string
  label: string
  icon: GlassNavIcon
}

export type GlassNavRowProps = {
  items: GlassNavItem[]
  /** 当前所在分组的目标路由；等于某项的 `to` 时该项用着色玻璃（"当前在这"） */
  active: string
  onNavigate: (to: string) => void
}

/** 一条玻璃标签栏；选中项由上游的滑动透镜标出（透镜颜色取 `highlightClassName` 的底色） */
export function GlassNavRow({ items, active, onNavigate }: GlassNavRowProps) {
  return (
    <GlassTabsLinks
      aria-label="主导航"
      size="md"
      value={active || null}
      onValueChange={onNavigate}
      options={items.map((item) => ({
        value: item.to,
        href: item.to,
        label: item.label,
        icon: <HugeiconsIcon icon={ICONS[item.icon]} />,
      }))}
    />
  )
}

/** 挂岛：同一容器只会 `createRoot` 一次（重复挂会白屏，见 `glass/mount.tsx` 判据①） */
export function mountNav(container: HTMLElement, props: GlassNavRowProps): Root {
  return mountGlass(container, createElement(GlassNavRow, props))
}

/** 重画（路由或条目变化时用；不重建 root） */
export function paintNav(root: Root, props: GlassNavRowProps): void {
  root.render(createElement(GlassNavRow, props))
}
