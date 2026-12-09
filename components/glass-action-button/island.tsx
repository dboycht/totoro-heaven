/**
 * 玻璃动作按钮的 React 侧（2026-12-09 按 `code/web/liquid-glass-demo/SKILL.md` 移植）。
 *
 * 上游：`glass/liquid-glass/glass-action-button.tsx`（index 导出）—— **文件一个字不改**，只走 props。
 *
 * 为什么用它（SKILL §2 的选型表："一个动作的异步结果要显示在按钮上 ⇒ GlassActionButton，不用自己拼 loading 态"）：
 * 按下时那枚箭头水滴**融进本体**（上游唯一的 gooey 效果）并保持融合；进行中转圈、成功后画一个勾并鼓一下。
 * **把真实 promise 交给它**，pending 就自动持续到动作落定 —— 不要在外面自己造 loading 状态。
 *
 * ⚠️ **未接入（2026-12-09 撤回）**：上游 `GlassActionButton` 自己设 inline style（`paddingRight: s.merged`，给水滴留位），
 *    **外界再传 `style` 会把整条 style 冲掉** ⇒ 水滴压到文案上（实测现场见 `HANDOVER.md` §2.3 第 4 行）。
 *    所以这个控件的**颜色要走 `className` 或我们 CSS 的 `[data-tone]` 规则，绝不传 `style`**；修好并验收后再接进页面。
 */
import { HugeiconsIcon } from '@hugeicons/react'
import { createElement } from 'react'
import type { Root } from 'react-dom/client'
import { mountGlass } from '../../glass/mount'
import { GlassActionButton as KitActionButton } from '../../glass/liquid-glass'
import { GLASS_ICONS, type GlassIconName } from '../glass-icons/icons'

export type GlassActionIcon = GlassIconName

export type GlassActionButtonIslandProps = {
  /** 空闲文案，也是无障碍名 */
  label: string
  /** 水滴上的图标（不给就用上游默认的箭头） */
  icon?: GlassActionIcon
  size?: 'sm' | 'md' | 'lg'
  /** `clear` = 清透玻璃；`tinted` = 吃 `background` 的着色玻璃 */
  material?: 'clear' | 'tinted'
  background?: string
  color?: string
  borderColor?: string
  disabled?: boolean
  /** 进行中 / 成功 / 失败三档文案；不给就沿用空闲文案 */
  pendingLabel?: string
  successLabel?: string
  errorLabel?: string
  /** 成功后多少 ms 让水滴裂开回到空闲（0/不给 = 保持融合） */
  resetAfter?: number
  /** ⭐ 返回 promise 的动作：pending 一直持续到它落定 */
  action?: () => unknown
  /** 动作抛错时回调（按钮自己回到空闲 + 显示 errorLabel） */
  onActionError?: (error: unknown) => void
}

export function GlassActionButtonIsland({
  label,
  icon,
  size = 'md',
  material = 'clear',
  background,
  color,
  borderColor,
  disabled,
  pendingLabel,
  successLabel,
  errorLabel,
  resetAfter,
  action,
  onActionError,
}: GlassActionButtonIslandProps) {
  return (
    <KitActionButton
      size={size}
      material={material}
      disabled={disabled}
      onAction={() => action?.()}
      onActionError={onActionError}
      pendingLabel={pendingLabel}
      successLabel={successLabel}
      errorLabel={errorLabel}
      resetAfter={resetAfter}
      icon={icon ? createElement(HugeiconsIcon, { icon: GLASS_ICONS[icon] }) : undefined}
      style={{
        ...(material === 'tinted' && background ? { backgroundColor: background } : {}),
        ...(borderColor ? { border: `1px solid ${borderColor}` } : {}),
        ...(color ? { color } : {}),
      }}
    >
      {label}
    </KitActionButton>
  )
}

export function mountActionButton(container: HTMLElement, props: GlassActionButtonIslandProps): Root {
  return mountGlass(container, createElement(GlassActionButtonIsland, props))
}

export function paintActionButton(root: Root, props: GlassActionButtonIslandProps): void {
  root.render(createElement(GlassActionButtonIsland, props))
}
