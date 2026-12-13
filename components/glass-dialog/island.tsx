/**
 * 玻璃档对话框的 React 侧（2026-12-13，移植台账 #11 `GlassDialog`）
 *
 * 上游：`glass/liquid-glass/glass-dialog.tsx` —— **不在** index 的导出里，必须按路径取。
 *
 * 分工（这是本组件唯一的要点）：
 *   · **外壳归 React**：玻璃面板、遮罩、上浮/下沉动画、焦点陷阱、Esc、ARIA 全由上游决定；
 *   · **内容归 Vue**：上游不给"把 Vue 子树塞进去"的口子，所以这里只留一个挂载点
 *     （`onContentHost` 把 DOM 交回 Vue，Vue 用 `<Teleport>` 把内容投进来）。
 *     那个挂载点就是上游文档里的滚动容器：`min-h-0 overflow-y-auto` —— 面板本身不是滚动盒
 *     （玻璃画得比边框大一圈，自己滚会把玻璃切掉）。
 *
 * 按钮也由上游渲染：`GlassDialogClose` 自带"关掉 + 还原焦点"，文案与点击回调从 Vue 传进来。
 * 这样玻璃档里的按钮自然是 Apple 告警那种胶囊布局，不用我们再排。
 */
import { createElement } from 'react'
import type { Root } from 'react-dom/client'
import { mountGlass } from '../../glass/mount'
import {
  GlassDialog,
  GlassDialogClose,
  GlassDialogContent,
  GlassDialogDescription,
  GlassDialogFooter,
  GlassDialogTitle,
} from '../../glass/liquid-glass/glass-dialog'

export type GlassDialogIslandProps = {
  /** 是否打开（受控：Vue 的 `v-model` 是唯一真源） */
  open: boolean
  /** 面板标题（上游必填：没有它会读成一串无名的内容） */
  title: string
  /** 标题下一句（可选）：只写标题说不清的东西 */
  description?: string
  /** 主按钮文案（关闭类的动作用它，上游画成实心蓝） */
  primaryLabel: string
  /** 主按钮是否禁用（例如"正在提交"期间不许再点） */
  primaryDisabled?: boolean
  /** 次按钮文案（可选，例如「看完整版本说明」） */
  secondaryLabel?: string
  onOpenChange: (open: boolean) => void
  onPrimary?: () => void
  onSecondary?: () => void
  /** 把内容挂载点交回 Vue（Teleport 的目标）；卸载时为 null */
  onContentHost: (el: HTMLElement | null) => void
  /**
   * 面板额外的类名（默认空）。用来放宽上游固定的 28rem 宽度 ——
   * 例：真实路径调试那种"地图 + 表格"的大面板要 `glass-dialog-pane--wide`（规则在 `assets/css/glass.css`）。
   * ⚠️ 不要在这里传 Tailwind 的任意值类：岛目录不在 `tailwind.config.cjs` 的 content 扫描范围里，新类不会被生成（见 `ERROR.md` E133）。
   */
  paneClass?: string
}

export function GlassDialogIsland({
  open,
  title,
  description,
  primaryLabel,
  primaryDisabled,
  secondaryLabel,
  onOpenChange,
  onPrimary,
  onSecondary,
  onContentHost,
  paneClass,
}: GlassDialogIslandProps) {
  return (
    <GlassDialog open={open} onOpenChange={onOpenChange}>
      <GlassDialogContent className={paneClass}>
        <GlassDialogTitle>{title}</GlassDialogTitle>
        {description ? <GlassDialogDescription>{description}</GlassDialogDescription> : null}
        <div ref={onContentHost} className="min-h-0 overflow-y-auto" />
        <GlassDialogFooter>
          {secondaryLabel ? <GlassDialogClose onClick={onSecondary}>{secondaryLabel}</GlassDialogClose> : null}
          <GlassDialogClose variant="solid" disabled={primaryDisabled} onClick={onPrimary}>
            {primaryLabel}
          </GlassDialogClose>
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  )
}

/** 挂岛：同一容器只 `createRoot` 一次（见 `glass/mount.tsx` 判据①） */
export function mountDialog(container: HTMLElement, props: GlassDialogIslandProps): Root {
  return mountGlass(container, createElement(GlassDialogIsland, props))
}

/** 重画（开关 / 文案变化时用；不重建 root） */
export function paintDialog(root: Root, props: GlassDialogIslandProps): void {
  root.render(createElement(GlassDialogIsland, props))
}
