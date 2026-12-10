/**
 * 玻璃下拉的 React 侧（2026-12-10 按 `code/web/liquid-glass-demo/SKILL.md` 移植 #8）。
 *
 * 上游：`glass/liquid-glass/glass-select.tsx` —— ⚠️ 它**不在** index 的导出里，必须按路径取。
 * 岛只做两件事：把 props 递上去、把选中交回 Vue；外观（拉伸出浮层那一下）与键盘 / 焦点 / ARIA 全由上游决定
 * （行为归 @ui-sdk/react 的 Select，材质归引擎）。
 *
 * 三条规矩（SKILL §1 / §3 / §10）：
 *   · 上游文件一个字不改 —— 定制只走 props 与 `className`；
 *   · 不包 WebGL / `prefers-reduced-motion` 兜底 —— 没有 WebGL2 时上游自己退回"磨砂素列表"；
 *   · 宽度：上游字段默认 16rem，**但那装不下我们的选项文案**（实测 23 条全超宽，最长
 *     "Windows · Windows PC 微信（9-14 真包口径）" 需 24.7rem）⇒ 16rem 下触发器与列表都折行。
 *     所以给它一个**我们自己的类** `glass-select-field`（规则写在 `assets/css/glass.css`，宽度 25rem），
 *     而不是传 Tailwind 的 `w-*`：① 岛文件不在 Tailwind 的 `content` 扫描范围里，新类不会被生成（E133）；
 *     ② 宽度是可量的事实（25rem = 最长文案 + 控件内边距），写在 CSS 里带得住这句理由。
 *     ⚠️ 别撑满整卡（1136px）：这套玻璃的脖颈/阴影余量是**固定像素**（两边画布都比内容宽 56px），
 *     比例一旦拉大就什么也不剩 —— 脖颈没了、阴影摊成一道黑边、整块读成发白的大板（E133 的现场）。
 */
import { createElement } from 'react'
import type { Root } from 'react-dom/client'
import { mountGlass } from '../../glass/mount'
import { GlassSelect } from '../../glass/liquid-glass/glass-select'

/** 与上游 `GlassSelectOption` 同形（只在 label 上收窄成 string：Vue 侧传过来的就是字符串） */
export type GlassSelectIslandOption = { value: string; label: string; disabled?: boolean }

export type GlassSelectIslandProps = {
  /** 字段名（画出控件上方那行字，也是无障碍名） */
  label: string
  options: GlassSelectIslandOption[]
  /** 受控值；`null` = 未选 */
  value?: string | null
  /** 未选时按钮上的字 */
  placeholder?: string
  disabled?: boolean
  /** 选中回调（上游把 `undefined` 归一成 `null` 后交出来） */
  onValueChange?: (value: string | null) => void
}

export function GlassSelectIsland({ label, options, value, placeholder, disabled, onValueChange }: GlassSelectIslandProps) {
  return (
    <GlassSelect
      label={label}
      options={options}
      value={value}
      placeholder={placeholder}
      disabled={disabled}
      onValueChange={onValueChange}
      className="glass-select-field"
    />
  )
}

/** 挂岛：同一容器只 `createRoot` 一次（见 `glass/mount.tsx` 判据①） */
export function mountSelect(container: HTMLElement, props: GlassSelectIslandProps): Root {
  return mountGlass(container, createElement(GlassSelectIsland, props))
}

/** 重画（选中值 / 选项 / 禁用态变化时用；不重建 root） */
export function paintSelect(root: Root, props: GlassSelectIslandProps): void {
  root.render(createElement(GlassSelectIsland, props))
}
