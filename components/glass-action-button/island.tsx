/**
 * 玻璃动作按钮的 React 侧（2026-12-09 建，2026-12-10 按 SKILL 修好并接入）。
 *
 * 上游：`glass/liquid-glass/glass-action-button.tsx`（index 导出）—— **文件一个字不改**，只走 props。
 *
 * 为什么用它（SKILL §2 的选型表："一个动作的异步结果要显示在按钮上 ⇒ GlassActionButton，不用自己拼 loading 态"）：
 * 按下时那枚箭头水滴**融进本体**（上游唯一的 gooey 效果）并保持融合；进行中转圈、成功后画一个勾并鼓一下。
 * **把真实 promise 交给它**，pending 就自动持续到动作落定 —— 不要在外面自己造 loading 状态。
 *
 * ⚠️ 颜色**只能走 `className`**（`.glass-action-button--<tone>`，规则在 `assets/css/glass.css`）：
 *   上游这个控件自己设 inline style（`paddingRight: s.merged`，给水滴留位），外界再传 `style` 会把整条 style 冲掉
 *   ⇒ 水滴压到文案上。2026-12-09 就是因为这个把它撤回了（见 `HANDOVER.md` 台账 #4）。
 *
 * `sweep` 是"改变整屏的那一下"：页面先朝按钮倾过来，成功后一道波从**按钮本身**（`from: 'center'`）扩散出去
 * （SKILL §2 选型表："改变整屏的那一步 ⇒ GlassActionButton + sweep"）。没有 WebGL / 视图过渡 / 开了减少动效时，
 * 它自己退化成普通动作按钮，`change` 照常执行 —— 不在这里包兜底。
 */
import { HugeiconsIcon } from '@hugeicons/react'
import { createElement } from 'react'
import type { Root } from 'react-dom/client'
import { mountGlass } from '../../glass/mount'
import { GlassActionButton as KitActionButton, type GlassActionSweep } from '../../glass/liquid-glass'
import { GLASS_ICONS, type GlassIconName } from '../glass-icons/icons'

export type GlassActionIcon = GlassIconName

/** 身份（与 `GlassButton` 同一套口径）：primary / success = 着色玻璃，warning = 只染字 */
export type GlassActionTone = 'plain' | 'primary' | 'success' | 'warning'

export type GlassActionButtonIslandProps = {
  /** 空闲文案，也是无障碍名 */
  label: string
  /** 水滴上的图标（不给就用上游默认的箭头） */
  icon?: GlassActionIcon
  size?: 'sm' | 'md' | 'lg'
  /** 身份：决定着色玻璃的颜色（走我们的 CSS 类，见文件头） */
  tone?: GlassActionTone
  /** 有实体底（面板色 + 一道细边，见 SKILL §3） */
  surface?: boolean
  disabled?: boolean
  /** 进行中 / 成功 / 失败三档文案；不给就沿用空闲文案 */
  pendingLabel?: string
  successLabel?: string
  errorLabel?: string
  /** 成功后多少 ms 让水滴裂开回到空闲（0/不给 = 保持融合） */
  resetAfter?: number
  /** ⭐ 返回 promise 的动作：pending 一直持续到它落定；reject = 失败态 */
  action?: () => unknown
  /** 动作抛错时回调（按钮自己回到空闲 + 显示 errorLabel） */
  onActionError?: (error: unknown) => void
  /** 整屏那一下；传对象可指定 `from` / `colors`（`from: 'center'` = 从按钮本身扩散） */
  sweep?: boolean | GlassActionSweep
}

export function GlassActionButtonIsland({
  label,
  icon,
  size = 'md',
  tone = 'plain',
  surface = false,
  disabled,
  pendingLabel,
  successLabel,
  errorLabel,
  resetAfter,
  action,
  onActionError,
  sweep,
}: GlassActionButtonIslandProps) {
  /** 实体底或主动作（primary / success）都要 `tinted`；只有"次要 + 无实体底"才用清透玻璃 */
  const tinted = surface || tone === 'primary' || tone === 'success'
  return (
    <KitActionButton
      size={size}
      material={tinted ? 'tinted' : 'clear'}
      disabled={disabled}
      onAction={() => action?.()}
      onActionError={onActionError}
      pendingLabel={pendingLabel}
      successLabel={successLabel}
      errorLabel={errorLabel}
      resetAfter={resetAfter}
      sweep={sweep}
      icon={icon ? createElement(HugeiconsIcon, { icon: GLASS_ICONS[icon] }) : undefined}
      // 颜色只走这条 class（绝不能传 style，见文件头）
      className={`glass-action-button glass-action-button--${tone}${surface ? ' glass-action-button--surface' : ''}`}
    >
      {label}
    </KitActionButton>
  )
}

/** 挂岛：同一容器只 `createRoot` 一次（见 `glass/mount.tsx` 判据①） */
export function mountActionButton(container: HTMLElement, props: GlassActionButtonIslandProps): Root {
  return mountGlass(container, createElement(GlassActionButtonIsland, props))
}

/** 重画（文案 / 禁用 / 主题色变化时用；不重建 root） */
export function paintActionButton(root: Root, props: GlassActionButtonIslandProps): void {
  root.render(createElement(GlassActionButtonIsland, props))
}
