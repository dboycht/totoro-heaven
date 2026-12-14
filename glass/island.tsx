/**
 * 玻璃岛的 React 侧：**只画面，不放内容**。
 *
 * 真玻璃要靠 canvas 逐帧画（`glass/liquid-glass/engine.ts`），而我们的内容全是 Vue/Vuetify 的 DOM。
 * 两层叠起来最省事：底下 React 画一块绝对定位的玻璃，上面 Vue 用 slot 放文字与控件，两边互不认识。
 *
 * 现在由 `components/glass-card-panel/island.tsx` 使用；外观全部来自上游组件与引擎常数，这里不写任何"像玻璃"的样式。
 */
import { GlassCard } from './liquid-glass'

export type GlassSurfaceProps = {
  /** 清透玻璃的着色覆盖比例；不传用上游默认（深色 0.62）。 */
  tint?: number
  /** 背后有东西在动时逐帧重绘（图表、动画背景才需要开）。 */
  live?: boolean
}

export function GlassSurface({ tint, live }: GlassSurfaceProps) {
  return <GlassCard tint={tint} live={live} className="absolute inset-0 h-full w-full rounded-[inherit]" />
}
