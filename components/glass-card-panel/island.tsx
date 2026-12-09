/**
 * 玻璃面板的 React 侧（2026-12-09，用户口径："全给我用玻璃"）：面板也用上游 `GlassCard`。
 *
 * 上游：`glass/liquid-glass/glass-card.tsx`（index 导出）＋ `glass/island.tsx` 的 `GlassSurface`
 *（绝对定位铺满容器、圆角继承外壳）—— **文件一个字不改**。
 *
 * ⚠️ 这用法上游没有样例：他们的 demo 里 `GlassCard` 只装素内容，**没有**在玻璃卡里再放玻璃控件。
 *    我们在沙箱里实测过（`pages/glass-sandbox.vue`）确认没有黑块/空洞才铺到真页面。
 */
import { createElement } from 'react'
import type { Root } from 'react-dom/client'
import { mountGlass } from '../../glass/mount'
import { GlassSurface, type GlassSurfaceProps } from '../../glass/island'

export type GlassCardPanelIslandProps = GlassSurfaceProps

export function mountCard(container: HTMLElement, props: GlassCardPanelIslandProps): Root {
  return mountGlass(container, createElement(GlassSurface, props))
}

export function paintCard(root: Root, props: GlassCardPanelIslandProps): void {
  root.render(createElement(GlassSurface, props))
}
