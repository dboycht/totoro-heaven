/**
 * 玻璃按钮的 React 侧（2026-12-09 按 `code/web/liquid-glass-demo/SKILL.md` 重做）。
 *
 * 上游：`glass/liquid-glass/glass-button.tsx`（从 index 导出）—— **文件一个字不改**，只走 props。
 * 岛只做两件事：把 props 递上去、把点击交回 Vue；外观、按压动效（PULL）全部由上游与引擎决定。
 *
 * 三条规矩（SKILL §1 / §3 / §10）：
 *   · 清透玻璃要有东西可弯：压在平坦的素面板上会读成"一粒灰药丸" ⇒ 那种场合用 `material="tinted"` + `background`；
 *   · 不包 WebGL / `prefers-reduced-motion` 兜底 —— 上游组件自己会退回纯 CSS 外观；
 *   · 图标按"含义"取名（`load-real` / `token-scan` / …），用哪一枚 Hugeicons 只在这个文件里决定。
 */
import { HugeiconsIcon } from '@hugeicons/react'
import { createElement } from 'react'
import type { Root } from 'react-dom/client'
import { mountGlass } from '../../glass/mount'
import { GlassButton, type GlassButtonSize } from '../../glass/liquid-glass'
import { GLASS_ICONS as ICONS, type GlassIconName } from '../glass-icons/icons'

/** 语义名 → 图标（映射在 `components/glass-icons/icons.tsx`，Vue 侧只传语义名） */
export type GlassButtonIcon = GlassIconName

export type GlassButtonIslandProps = {
  /** 文案，也是无障碍名 */
  label: string
  icon?: GlassButtonIcon
  size?: GlassButtonSize
  /** `clear` = 清透玻璃；`tinted` = 吃 `background` 的着色玻璃 */
  material?: 'clear' | 'tinted'
  /** 仅清透玻璃：着色覆盖比例（上游默认 0.6） */
  tint?: number
  /** `tinted` 的底色；清透时不用 */
  background?: string
  /** 文案色 */
  color?: string
  /** 描边色：给了就画一道 1px 细边（`surface` 时照上游 demo 的 Cancel 画一道） */
  borderColor?: string
  disabled?: boolean
  /** 按住拖动跟手（上游 `pull`，默认开） */
  pull?: boolean
  /** 整行宽（原 `v-btn block`）：上游按钮是 inline-flex，给 `w-full` 就撑满 */
  block?: boolean
  onClick?: () => void
}

export function GlassButtonIsland({
  label,
  icon,
  size = 'md',
  material = 'clear',
  tint,
  background,
  color,
  borderColor,
  disabled,
  pull,
  block,
  onClick,
}: GlassButtonIslandProps) {
  return (
    <GlassButton
      size={size}
      material={material}
      tint={tint}
      pull={pull}
      disabled={disabled}
      className={block ? 'w-full' : undefined}
      onClick={onClick}
      icon={icon ? createElement(HugeiconsIcon, { icon: ICONS[icon] }) : undefined}
      iconPosition="start"
      style={{
        ...(material === 'tinted' && background ? { backgroundColor: background } : {}),
        ...(borderColor ? { border: `1px solid ${borderColor}` } : {}),
        ...(color ? { color } : {}),
      }}
    >
      {label}
    </GlassButton>
  )
}

/** 挂岛：同一容器只 `createRoot` 一次（见 `glass/mount.tsx` 判据①） */
export function mountButton(container: HTMLElement, props: GlassButtonIslandProps): Root {
  return mountGlass(container, createElement(GlassButtonIsland, props))
}

/** 重画（文案 / 禁用 / 主题色变化时用；不重建 root） */
export function paintButton(root: Root, props: GlassButtonIslandProps): void {
  root.render(createElement(GlassButtonIsland, props))
}
