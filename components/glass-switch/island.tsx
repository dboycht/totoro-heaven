/**
 * 玻璃开关的 React 侧（2026-12-09 按 `code/web/liquid-glass-demo/SKILL.md` 重做）。
 *
 * 上游：`glass/liquid-glass/controls/Switch.tsx` —— ⚠️ 它**不在** index 的导出里，必须按路径取。
 * 岛只转发 props：受控（`checked` 进、`onChange` 出），外观与拨动动效全由上游决定。
 *
 * 两个已知道的点，写在代码里免得下次又当 bug 查：
 *   · 上游 `label` 不传时默认是 `"Notifications"` ⇒ 这里一律显式传（空串 = 只画开关、不画字）；
 *   · 按下时那枚清透透镜会涨到轨道之外，那块引擎用 **`--glass-surface`（"控件脚下的面"）** 补色。
 *     我们这边曾把这个变量写成深色值（`#121212`）⇒ 浅色档下补出来就是**黑月牙**（见 `ERROR.md` E130）。
 *     现在它按主题给对（`assets/css/glass.css`），观感与上游站点一致（一枚很淡的残月）。
 */
import { createElement } from 'react'
import type { Root } from 'react-dom/client'
import { mountGlass } from '../../glass/mount'
import { Switch } from '../../glass/liquid-glass/controls/Switch'

export type GlassSwitchIslandProps = {
  checked: boolean
  label?: string
  description?: string
  size?: 'sm' | 'md' | 'lg'
  disabled?: boolean
  /** 打开时轨道颜色（上游只收 hex / rgb() / 颜色名，**不收 CSS 变量**） */
  color?: string
  onChange: (checked: boolean) => void
}

export function GlassSwitchIsland({ checked, label, description, size = 'md', disabled = false, color, onChange }: GlassSwitchIslandProps) {
  return (
    <Switch
      checked={checked}
      onChange={onChange}
      label={label ?? ''}
      description={description}
      size={size}
      disabled={disabled}
      color={color}
    />
  )
}

/** 挂岛：同一容器只 `createRoot` 一次（见 `glass/mount.tsx` 判据①） */
export function mountSwitch(container: HTMLElement, props: GlassSwitchIslandProps): Root {
  return mountGlass(container, createElement(GlassSwitchIsland, props))
}

/** 重画（勾选态 / 文案 / 主题色变化时用；不重建 root） */
export function paintSwitch(root: Root, props: GlassSwitchIslandProps): void {
  root.render(createElement(GlassSwitchIsland, props))
}
