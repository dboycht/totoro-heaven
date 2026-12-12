/**
 * 顶栏「主题」菜单的玻璃岛（React 侧，2026-12-12；移植台账 #12 `GlassMenu`）
 *
 * 上游：`glass/liquid-glass/glass-menu.tsx` —— **不在** index 的导出里，必须按路径取。
 * 岛只做三件事：把分组/选中/图标递上去、把选中交回 Vue、给触发器一个无障碍名。
 * 外观（按钮化开成清单、透镜、回缩）与键盘/焦点/ARIA 全由上游决定。
 *
 * 三条规矩（SKILL §1 / §3 / §10）：
 *   · 上游文件一个字不改 —— 定制只走 props 与 `className`；
 *   · 不包 WebGL / `prefers-reduced-motion` 兜底 —— 没有 WebGL2 时上游自己退回素清单；
 *   · 触发器的 `w-12 px-0` 与 demo 逐字一致（上游 `glass-menu.tsx` 自己用到这两个类，
 *     所以在 Tailwind 的 content 扫描里能生成，见 `ERROR.md` E133）。
 *
 * ⚠️ 尺寸/行数用**内联 style**：岛目录不在 `tailwind.config.cjs` 的 `content` 范围里，
 *    新写的 `text-*` / `size-*` / `gap-*` 不会被生成 —— 只有 glass/** 里出现过的类才安全。
 */
import { createElement } from 'react'
import type { Root } from 'react-dom/client'
import { mountGlass } from '../../glass/mount'
import {
  GlassMenu,
  GlassMenuContent,
  GlassMenuGroup,
  GlassMenuLabel,
  GlassMenuRadioGroup,
  GlassMenuRadioItem,
  GlassMenuSeparator,
  GlassMenuTrigger,
} from '../../glass/liquid-glass/glass-menu'

export type ThemeMenuItem = {
  /** 主题模式值（`light` / `dark` / `system` / `glass-light`…） */
  value: string
  title: string
  /** 副标题：菜单里第二行的灰字（"白色底、深色字"这种） */
  hint?: string
  /** MDI 类名（Vue 侧传来，不在这里维护图标表） */
  icon: string
  /** 实验性外观：标题后加「（测试）」 */
  test?: boolean
}

export type ThemeMenuGroup = { title: string; items: ThemeMenuItem[] }

export type GlassThemeMenuProps = {
  groups: ThemeMenuGroup[]
  /** 当前模式（＝单选组的 value） */
  value: string
  /** 触发按钮上的图标（MDI 类名，Vue 侧按当前生效主题算） */
  icon: string
  /** 触发按钮的无障碍名 / 悬停提示，如「主题切换」 */
  label: string
  onPick: (value: string) => void
}

/** 一行：图标 + 两行字（标题 + 副标题）。选中由上游单选组的勾表示 */
function Row({ item }: { item: ThemeMenuItem }) {
  return (
    <>
      <span className={`mdi ${item.icon}`} style={{ fontSize: 18, lineHeight: 1, marginRight: 10 }} aria-hidden />
      <span style={{ display: 'inline-flex', flexDirection: 'column', lineHeight: 1.25, padding: '2px 0' }}>
        <span>
          {item.title}
          {item.test ? <span style={{ opacity: 0.55 }}>（测试）</span> : null}
        </span>
        {item.hint ? <span style={{ fontSize: 12, opacity: 0.6 }}>{item.hint}</span> : null}
      </span>
    </>
  )
}

export function GlassThemeMenu({ groups, value, icon, label, onPick }: GlassThemeMenuProps) {
  return (
    <GlassMenu>
      <GlassMenuTrigger aria-label={label} title={label} className="w-12 px-0">
        <span className={`mdi ${icon}`} style={{ fontSize: 22, lineHeight: 1 }} aria-hidden />
      </GlassMenuTrigger>
      <GlassMenuContent align="end">
        {groups.map((group, gi) => (
          <GlassMenuGroup key={group.title}>
            <GlassMenuLabel>{group.title}</GlassMenuLabel>
            <GlassMenuRadioGroup value={value} onValueChange={onPick}>
              {group.items.map((item) => (
                <GlassMenuRadioItem key={item.value} value={item.value}>
                  <Row item={item} />
                </GlassMenuRadioItem>
              ))}
            </GlassMenuRadioGroup>
            {gi < groups.length - 1 ? <GlassMenuSeparator /> : null}
          </GlassMenuGroup>
        ))}
      </GlassMenuContent>
    </GlassMenu>
  )
}

/** 挂岛：同一容器只 `createRoot` 一次（见 `glass/mount.tsx` 判据①） */
export function mountThemeMenu(container: HTMLElement, props: GlassThemeMenuProps): Root {
  return mountGlass(container, createElement(GlassThemeMenu, props))
}

/** 重画（模式 / 图标 / 分组变化时用；不重建 root） */
export function paintThemeMenu(root: Root, props: GlassThemeMenuProps): void {
  root.render(createElement(GlassThemeMenu, props))
}
