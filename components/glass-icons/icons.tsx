/**
 * 玻璃控件的图标映射（2026-12-09 抽出，供各控件岛共用）。
 *
 * 规矩（与 SKILL 的"定制只走 props"一致）：**Vue 侧只传语义名**（`load-real` / `token-scan` / …），
 * 具体用哪一枚 Hugeicons **只在这一个文件里决定** —— 换图标、换图标库都只改这里。
 *
 * ⚠️ 这个目录名必须落在 `components/glass-<名字>/` 前缀内：`nuxt.config.ts` 的 React `.tsx`
 * 编译白名单按该前缀收（见 `ERROR.md` E128）。
 */
import {
  BrushCleaningIcon,
  CloudDownloadIcon,
  Copy01Icon,
  Delete02Icon,
  FlaskConicalIcon,
  HistoryIcon,
  Logout01Icon,
  Radar01Icon,
  Route02Icon,
  TaskDaily01Icon,
  WorkoutRunIcon,
} from '@hugeicons/core-free-icons'
import type { IconSvgElement } from '@hugeicons/react'

/** 语义名（Vue 侧传这个，不认图标库） */
export type GlassIconName =
  | 'load-real'
  | 'token-scan'
  | 'demo'
  | 'logout'
  | 'clear-all'
  | 'copy'
  | 'restore'
  | 'drop-cache'
  | 'run'
  | 'records'
  | 'settle'

export const GLASS_ICONS: Record<GlassIconName, IconSvgElement> = {
  'load-real': CloudDownloadIcon,
  'token-scan': Radar01Icon,
  demo: FlaskConicalIcon,
  logout: Logout01Icon,
  'clear-all': BrushCleaningIcon,
  copy: Copy01Icon,
  restore: HistoryIcon,
  'drop-cache': Delete02Icon,
  run: WorkoutRunIcon,
  records: TaskDaily01Icon,
  settle: Route02Icon,
}
