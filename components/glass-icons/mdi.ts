/**
 * 语义名 → Vuetify 的 MDI 名（2026-12-09 抽出，供各控件的**非玻璃档回退按钮**共用）。
 *
 * 只在浅色/深色档用到：那两档用 Vuetify 的 `v-btn` / `v-switch`，图标走 MDI；
 * 玻璃档的图标由 `components/glass-icons/icons.tsx` 决定（同一批语义名）。
 * 换图标只改这两处。
 */
import type { GlassIconName } from './icons'

export const GLASS_MDI_ICONS: Record<GlassIconName, string> = {
  'load-real': 'mdi-cloud-download-outline',
  'token-scan': 'mdi-radar',
  demo: 'mdi-flask-outline',
  logout: 'mdi-logout',
  'clear-all': 'mdi-broom',
  copy: 'mdi-content-copy',
  restore: 'mdi-history',
  'drop-cache': 'mdi-delete-outline',
  run: 'mdi-run',
  settle: 'mdi-vector-polyline',
  records: 'mdi-format-list-bulleted',
}
