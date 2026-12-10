/**
 * 玻璃滑杆的 React 侧（2026-12-10 按 `code/web/liquid-glass-demo/SKILL.md` 移植 #6）。
 *
 * 上游：`glass/liquid-glass/controls/RangeSlider.tsx` —— ⚠️ 它**不在** index 的导出里，必须按路径取。
 * 岛只转发 props：拖动、键盘步进、无障碍手势都归 `@ui-sdk/react` 的 Slider，材质归引擎。
 *
 * 两个已知的点，写在代码里免得下次当 bug 查：
 *   · **上游没有 `disabled` 这口子**（`RangeSliderProps` 里没有，底下的 ui-sdk Slider 有但它没转出来）
 *     ⇒ 这里用 `inert` 真正拦住"指针 / 焦点 / 键盘"，再配一个我们自己的 `.glass-slider--off` 压暗。
 *     不要用 `pointer-events: none` 糊：那样键盘仍然能改值（Tab 进去方向键照样动）。
 *   · 上游自带一行「标签 + 数值」（`label` / `showValue`）；我们这几个滑杆旁边已经有带单位的 chip
 *     （「σ = 0.2 m」「±9%」），所以默认把那一行关掉，避免出现两份读数。
 */
import { createElement } from 'react'
import type { Root } from 'react-dom/client'
import { mountGlass } from '../../glass/mount'
import { RangeSlider } from '../../glass/liquid-glass/controls/RangeSlider'

export type GlassSliderIslandProps = {
  value: number
  min: number
  max: number
  step: number
  /** 已填充那段的颜色（上游只收 hex / rgb() / 颜色名，**不收 CSS 变量**） */
  color?: string
  /** 轨道高度档（上游 sm 8 / md 12 / lg 18 / xl 26 px） */
  size?: 'sm' | 'md' | 'lg' | 'xl'
  /** 上游自带那行「标签 + 数值」；我们界面另有 chip，默认关 */
  showValue?: boolean
  label?: string
  disabled?: boolean
  onChange?: (value: number) => void
}

export function GlassSliderIsland({ value, min, max, step, color, size = 'md', showValue = false, label = '', disabled = false, onChange }: GlassSliderIslandProps) {
  return (
    <div className={disabled ? 'glass-slider glass-slider--off' : 'glass-slider'} inert={disabled || undefined}>
      <RangeSlider value={value} min={min} max={max} step={step} label={label} showValue={showValue} color={color} size={size} onChange={onChange} />
    </div>
  )
}

/** 挂岛：同一容器只 `createRoot` 一次（见 `glass/mount.tsx` 判据①） */
export function mountSlider(container: HTMLElement, props: GlassSliderIslandProps): Root {
  return mountGlass(container, createElement(GlassSliderIsland, props))
}

/** 重画（值 / 范围 / 禁用态变化时用；不重建 root） */
export function paintSlider(root: Root, props: GlassSliderIslandProps): void {
  root.render(createElement(GlassSliderIsland, props))
}
