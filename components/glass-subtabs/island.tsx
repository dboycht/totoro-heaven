/**
 * 子页标签条的玻璃岛（React 侧，2026-12-12）
 *
 * 用途：把「跑步」「我的场地」两组子页标签（原 Vuetify `v-tabs`）在**玻璃档**换成上游 `GlassTabs`，
 * 与顶栏那颗玻璃标签栏同一套控件、同一套观感（整条一块玻璃 + 一枚滑动的透镜）。
 *
 * 边界（与 `components/glass-nav/nav.tsx` 同口径）：
 *   ① 这个文件**只转述**：有哪些标签、亮哪个、写什么字都由 Vue 侧传进来；不读路由、不读主题、不碰数据。
 *   ② 不写任何"像玻璃"的样式（外观全部来自上游组件与引擎）。
 *   ③ 图标用 MDI 字体（`<span class="mdi mdi-…" />`）：这两处标签的图标本来就在 `pages/<分组>/[tab].vue`
 *      的 `GROUP.tabs` 里写成 MDI 名，直接沿用，不为此另造一张映射表（顶栏那张 Hugeicons 表是为另一套图标建的）。
 *      ⚠️ 尺寸用**内联 style** 而不是 Tailwind 类：岛目录不在 `tailwind.config.cjs` 的 `content` 扫描范围里，
 *      新写的 `text-*` / `size-*` 类不会被生成（见 `ERROR.md` E133）。
 *   ④ 选中交回 Vue（`onNavigate`）：上游渲染的是按钮而非链接，路由跳转由壳层执行。
 */
import { createElement } from 'react'
import type { Root } from 'react-dom/client'
import { mountGlass } from '../../glass/mount'
import { GlassTabs } from '../../glass/liquid-glass'

export type GlassSubtabItem = {
  /** 子页 key（= 路由段），如 `sunrun` */
  value: string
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
    <GlassTabs
      aria-label={ariaLabel}
      size="md"
      value={active || null}
      onValueChange={onNavigate}
      options={items.map((item) => ({
        value: item.value,
        label: item.label,
        icon: item.icon ? <span className={`mdi ${item.icon}`} style={{ fontSize: 18, lineHeight: 1 }} aria-hidden /> : undefined,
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
