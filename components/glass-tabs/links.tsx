/**
 * 带**链接语义**的玻璃标签栏（React 侧，2026-12-13）
 *
 * 为什么不是直接用上游 `GlassTabs`：
 *   上游 `glass/liquid-glass/glass-tabs.tsx` 里每个入口都渲染成 `<button role="radio">`，
 *   且**没有** `asChild` / `render` 透传 —— 于是中键新开、右键复制链接、悬停看 URL 全没有（HANDOVER 待办 24）。
 *   而它底下的 `@ui-sdk/react` 的 `SegmentedControlItem` 是支持 `render` 的（可换成任意元素）。
 *   ⇒ 这个文件直接组合 `SegmentedControl` + `SegmentedControlItem render={<a href>}` + 上游 `GlassLens`，
 *   **唯一与上游不同的就是入口元素类型**。
 *
 * ⚠️ 类名是从上游逐字抄来的（`glass-tabs.tsx` 的 `sizes` / root / item / highlight 四段）：
 *   上游那份是**锁定不改**的 vendored 副本，所以不存在"两边一起改"的日常；真要动外观，
 *   先改上游文件、再把这里对齐，判据是两者渲染出的 DOM 类名逐字相等。
 *
 * 边界：本文件只转述（有哪些入口、亮哪个、href 是什么都由 Vue 侧给），不读路由、不读主题、不碰数据。
 */
import { SegmentedControl, SegmentedControlItem } from '@ui-sdk/react/segmented-control'
import type { ReactNode } from 'react'

import { GlassLens } from '../../glass/liquid-glass/glass-lens'

export type GlassTabLinkOption<T extends string> = {
  value: T
  /** 这个入口指向的路由（`<a href>` 的值；玻璃档的跳转靠它，中键/右键也靠它） */
  href: string
  label: ReactNode
  icon?: ReactNode
  'aria-label'?: string
}

export type GlassTabsLinksProps<T extends string> = {
  options: readonly GlassTabLinkOption<T>[]
  value: T | null
  onValueChange: (value: T) => void
  'aria-label': string
  size?: 'sm' | 'md' | 'lg'
  /** 选中（静止）药丸的类名；它的底色就是透镜的颜色 */
  highlightClassName?: string
  className?: string
}

/** 与上游 `glass-tabs.tsx` 的 `sizes` 逐字一致 */
const SIZES = {
  sm: 'h-7 px-3 text-xs gap-1.5 [&_svg]:size-3.5',
  md: 'h-8 px-3.5 text-[13px] gap-1.5 [&_svg]:size-4',
  lg: 'h-10 px-4 text-sm gap-2 [&_svg]:size-4',
} as const

export function GlassTabsLinks<T extends string>({
  options,
  value,
  onValueChange,
  size = 'md',
  highlightClassName = 'bg-white dark:bg-neutral-700',
  className = '',
  ...aria
}: GlassTabsLinksProps<T>) {
  return (
    <SegmentedControl<T>
      aria-label={aria['aria-label']}
      value={value}
      onValueChange={(next) => {
        if (next !== null) onValueChange(next)
      }}
      data-glass-host=""
      className={`relative isolate inline-flex items-center gap-1 rounded-full bg-black/[0.05] p-1 dark:bg-white/[0.08] ${className}`}
    >
      <GlassLens value={value} />
      {options.map((o) => {
        const selected = o.value === value
        return (
          <SegmentedControlItem
            key={o.value}
            value={o.value}
            aria-label={o['aria-label']}
            className={`relative inline-flex cursor-pointer items-center justify-center rounded-full font-semibold whitespace-nowrap transition-colors duration-200 outline-none [[data-glass-moving]_&]:transition-none select-none focus-visible:ring-2 focus-visible:ring-[#3291FF] [&_svg]:shrink-0 ${SIZES[size]} ${
              selected
                ? 'text-neutral-900 dark:text-white [[data-glass-traveling]_&]:text-neutral-500 dark:[[data-glass-traveling]_&]:text-neutral-400'
                : 'text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white'
            }`}
            /*
             * 入口就是真链接：
             *   · 不带修饰键的左键 / Enter ⇒ 拦下浏览器默认，交给 Vue 路由（壳层再 push）；
             *   · ⌘/Ctrl/Shift/Alt + 左键 ⇒ 自己开新标签（此时不拦会被浏览器再打开一次 + 当前页也跳）；
             *   · 中键（auxclick）与右键菜单浏览器本来就认 `<a href>`，不需要我们管。
             */
            render={
              <a
                href={o.href}
                onClick={(event) => {
                  event.preventDefault()
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
                    window.open(o.href, '_blank', 'noopener')
                    return
                  }
                  // 点当前项不重复 push（同路由的 router.push 只会被拒、白记一条警告）
                  if (o.value !== value) onValueChange(o.value)
                }}
              />
            }
          >
            {selected && (
              <span
                aria-hidden
                data-glass-highlight=""
                className={`absolute inset-0 rounded-full [[data-glass-moving]_&]:opacity-0 ${highlightClassName}`}
              />
            )}
            {o.icon && <span className="relative z-20 flex">{o.icon}</span>}
            {o.label !== undefined && o.label !== null && o.label !== '' && <span className="relative z-20">{o.label}</span>}
          </SegmentedControlItem>
        )
      })}
    </SegmentedControl>
  )
}

export default GlassTabsLinks
