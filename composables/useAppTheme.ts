/**
 * **主题（浅色 / 深色 / 跟随系统）的状态层**（2026-12-08）
 *
 * 用户口径："添加主题切换的相关控件" —— 要求一个能点的控件，选了要记住，重开还是那个样子。
 *
 * 三件事：
 *   ① `mode`：用户选的模式（`light` / `dark` / `system`），存 `localStorage`（本机偏好，不上服务端）；
 *   ② `resolvedTheme`：真正生效的主题 —— `system` 时看系统 `prefers-color-scheme`，系统改了实时跟随；
 *   ③ 落地：切 Vuetify 主题名 + 写 `<html data-theme>` 与 `class="dark"` + `color-scheme`。
 *
 * ⚠️ 为什么同时写 `data-theme` 和 `class`：Vuetify 只认自己的主题名；而我们自己的 CSS
 *    （`assets/css/main.css`）与将来的玻璃库认 `data-theme`/`dark` class。两边都写才不会一边亮一边暗。
 *
 * ⚠️ 为什么主题名只给 `light`/`dark` 两个：Vuetify 的 `theme.global.name` 必须是**已注册的主题名**，
 *    `system` 只是一个"选法"，不是主题 —— 解析成 light/dark 再写进去。
 */
import type { ThemeInstance } from 'vuetify'
// 🆕 2026-12-09：切到「液态玻璃浅色」时的整页扫过（kit 的 sweepPage 薄封装）
import { sweepToGlassLight } from '~/glass/theme-sweep'

/**
 * 六档全部保留在**类型**里只为兼容旧值（`glass-dark` / `glass-auto` 已从菜单移除，2026-12-09 用户口径：
 * "暗色玻璃与暗色自动切换先不做，把那两个选项删掉"）。菜单只提供 `OFFERED_MODES` 那 4 档。
 */
export type ThemeMode = 'light' | 'dark' | 'system' | 'glass-light' | 'glass-dark' | 'glass-auto'
export type ResolvedTheme = 'light' | 'dark'

/** 本机主题偏好（换机器/清缓存 ⇒ 回到默认深色，符合预期） */
export const THEME_MODE_KEY = 'totoro_theme_mode_v1'

/** 系统深色判据 */
const DARK_MEDIA = '(prefers-color-scheme: dark)'

/** 菜单里真正提供的档位（`cycleThemeMode()` 也按它轮换） */
const OFFERED_MODES: ThemeMode[] = ['light', 'dark', 'system', 'glass-light']

/**
 * 旧档位的迁移（2026-12-09 起菜单只剩液态玻璃浅色）：
 * 磁盘/缓存里残留的 `glass-dark` → `dark`、`glass-auto` → `system`。
 * 为什么不直接当无效值丢掉：用户之前确实选过，静默回落到默认深色会让他以为"设置丢了"；
 * 按"去掉玻璃、保留深浅/跟随"映射，观感最接近他当初选的那一档。
 */
export function normalizeThemeMode(m: ThemeMode): ThemeMode {
  if (m === 'glass-dark') return 'dark'
  if (m === 'glass-auto') return 'system'
  return m
}

export function isThemeMode(v: unknown): v is ThemeMode {
  return typeof v === 'string' && (['light', 'dark', 'system', 'glass-light', 'glass-dark', 'glass-auto'] as string[]).includes(v)
}

/** 液态玻璃皮肤（`glass-*`）。玻璃只是"皮肤"，底层仍是 light / dark 两套主题。 */
export function isGlassMode(m: ThemeMode): boolean {
  return m === 'glass-light' || m === 'glass-dark' || m === 'glass-auto'
}

/**
 * 把 6 种模式归一成"基础主题"：玻璃三档分别对应 浅色 / 深色 / 跟随系统。
 * Vuetify 只认 `light`/`dark` 两个主题名，玻璃是加在 `<html class="glass">` 上的皮肤层。
 */
function baseMode(m: ThemeMode): 'light' | 'dark' | 'system' {
  if (m === 'glass-light') return 'light'
  if (m === 'glass-dark') return 'dark'
  if (m === 'glass-auto') return 'system'
  return m
}

/** 读本机偏好；读不到/被禁（隐私模式）一律当默认值 `dark`（本项目一直是深色皮肤） */
function readMode(): ThemeMode {
  if (typeof window === 'undefined') return 'dark'
  try {
    const v = window.localStorage.getItem(THEME_MODE_KEY)
    // 旧值（glass-dark / glass-auto）在这里就地迁移，见 `normalizeThemeMode`
    return isThemeMode(v) ? normalizeThemeMode(v) : 'dark'
  } catch {
    return 'dark'
  }
}

/** 系统是否深色；非浏览器环境按深色（与服务端/构建期无关紧要，`ssr:false` 下不会跑到） */
function systemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true
  return window.matchMedia(DARK_MEDIA).matches
}

/** 模式 → 真正生效的基础主题名 */
export function resolveTheme(mode: ThemeMode): ResolvedTheme {
  const base = baseMode(mode)
  if (base === 'system') return systemPrefersDark() ? 'dark' : 'light'
  return base
}

/**
 * 插件建 Vuetify 时要用它当 `defaultTheme`：先读偏好算出生效主题，避免"先深后浅"闪一下。
 */
export function initialThemeName(): ResolvedTheme {
  return resolveTheme(readMode())
}

// —— 模块级单例（整个应用共用一份；`useAppTheme()` 只是读它） ——
const mode = ref<ThemeMode>(readMode())
const resolvedTheme = ref<ResolvedTheme>(resolveTheme(mode.value))

/**
 * 🆕 2026-12-09（用户口径）：**切到「液态玻璃浅色」时，整页从右上角主题按钮中心开环扫过一次**。
 *
 * 实现是 kit 自带的 `sweepPage`（`glass/theme-sweep.ts` 里做了薄封装），本文件只负责
 * "什么时候放"与"换主题的那一步交给它执行"：
 *   · **只做这一档**（用户原话：只做浅色液态玻璃相关的切换，只做这一个）——
 *     切到 `glass-dark` / `glass-auto`、玻璃三档互切、切回原版浅色/深色都**不放**；
 *   · 同一档再点一次（`next === mode`）⇒ 只重画；
 *   · 放不了（无 WebGL2 / 无 View Transitions / 减少动态效果 / 正在放）⇒ `sweepPage` 返回 `false`
 *     且**不会**调用 `change`，这里必须自己把主题切过去（见 `setThemeMode` 的兜底）。
 *
 * ⚠️ `change` 是在浏览器 view transition 的回调里跑的：主题要在这里落，且 Vue 的更新要 flush 完，
 *    否则浏览器拍到的"新页"还是旧样子。所以 `commit` 末尾 `await nextTick()`。
 */

let vuetifyTheme: ThemeInstance | null = null
let mediaList: MediaQueryList | null = null
let installed = false

/** 把当前 `mode` 落到三个地方：Vuetify 主题名、`<html data-theme>`、`<html class="dark">` */
function paint(): void {
  const next = resolveTheme(mode.value)
  resolvedTheme.value = next

  if (vuetifyTheme) {
    // `global.name` 是唯一能即时切换已注册主题的入口（组件上不要再写死 theme="dark"）
    vuetifyTheme.global.name.value = next
  }

  if (typeof document !== 'undefined') {
    const el = document.documentElement
    el.dataset.theme = next
    el.classList.toggle('dark', next === 'dark')
    // 玻璃皮肤：只加一个 class，具体样式在 `assets/css/glass-theme.css`
    el.classList.toggle('glass', isGlassMode(mode.value))
    // 让原生控件（滚动条、输入框、日期选择器）跟着换，不然浅色页面里会冒出深色滚动条
    el.style.colorScheme = next === 'dark' ? 'dark' : 'light'
  }
}

function persist(): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(THEME_MODE_KEY, mode.value)
  } catch {
    /* 隐私模式/配额：内存里已生效，只影响"下次启动还记不记得"，可静默 */
  }
}

/** 系统主题变化时：只有「跟随系统」与「玻璃自动」需要重画（玻璃手动两档是固定配色） */
function onSystemChange(): void {
  // ⚠️ 2026-12-08 实测（Windows 打包件）：原先只判 `mode === 'system'`，
  //   「液态玻璃自动切换」选了之后系统变深/变浅不重画 ⇒ 要刷新页面才跟上。
  //   判据改成"解析出来的基础模式是不是 system"，两档自动都覆盖。
  if (baseMode(mode.value) === 'system') paint()
}

/**
 * 切换模式（`system` 会立刻按当前系统偏好解析）。
 *
 * @param next    目标模式
 * @param control 触发它的元素（顶栏那枚主题按钮）。**只在切到 `glass-light` 时用**：
 *                整页扫过的环从它的中心开出；不传时按 `aria-label="主题切换"` 找那枚按钮。
 */
export function setThemeMode(next: ThemeMode, control?: Element | null): void {
  if (!isThemeMode(next) || next === mode.value) {
    // 同值也重画一次：`system` 下系统偏好可能已经变了，而这里没收到事件
    paint()
    return
  }

  /**
   * 真正换主题的那一步：改模式 → 落盘 → 落地（Vuetify 主题名 / `<html>` 的 class 与 data-theme），
   * 然后 `nextTick()` 让 Vue 把新的 DOM 刷完 —— 扫过的 `change` 在 view transition 里跑，
   * 浏览器要拍到"新页"，早一步都会拍到旧样子。
   */
  const commit = (): Promise<unknown> => {
    mode.value = next
    persist()
    paint()
    return nextTick()
  }

  /**
   * 🆕 2026-12-09：**只有切到「液态玻璃浅色」**这一种切换放整页扫过（用户口径：只做这一个）。
   * `sweepPage()` 放不了时会返回 `false` **且不调用 `change`** ⇒ 这里必须兜底切过去。
   */
  if (next === 'glass-light' && import.meta.client) {
    const el = control ?? document.querySelector('[aria-label="主题切换"]')
    if (el && sweepToGlassLight(el, commit)) return
  }

  void commit()
}

/**
 * 🆕 2026-12-09（win 报的**冷启动首屏不套玻璃**）：**重新从 localStorage 读一次偏好并上色**。
 *
 * 解决的首屏竞态：`mode` 的初值在**模块求值期**读出，而磁盘真源（`data/store.json`）是由
 * `plugins/local-store.client.ts` 用同步 XHR **在其后**灌进 localStorage 的 ——
 * 新 profile / 换端口 / 清站点数据时，模块求值那一刻 localStorage 还是空的
 * ⇒ 首屏按默认深色画（`nuxt.config.ts` head 里那段首帧内联脚本同样只读一次，也拿不到磁盘值）。
 * 灌入完成后由那个插件调用本函数，首帧就能与偏好一致。
 *
 * ⚠️ 三条纪律：
 *   · **不走 `setThemeMode()`** —— 那会触发"切到玻璃浅色"的整页扫过；冷启动不该放动画；
 *   · 值没变就什么都不做（`return false`），避免多一次无谓的 Vuetify 主题切换；
 *   · **不写回** localStorage/磁盘（值本来就来自它们）。
 */
export function repaintThemeFromStorage(): boolean {
  const next = readMode()
  if (next === mode.value) return false
  mode.value = next
  paint()
  return true
}

/**
 * 三种模式依次轮换：浅色 → 深色 → 跟随系统 → 浅色。
 * 图标/菜单的快捷入口用它（比三个按钮省地方）。
 */
export function cycleThemeMode(): void {
  const i = OFFERED_MODES.indexOf(mode.value)
  setThemeMode(OFFERED_MODES[(i + 1) % OFFERED_MODES.length]!)
}

/**
 * 装好 Vuetify 主题实例（由 `plugins/vuetify.ts` 调一次）：
 * 绑定实例 + 只听一次系统变化 + 立刻落地。
 *
 * ⚠️ 用 `installed` 兜住 HMR/重复调用：重复 addEventListener 会在每次热更新后多叠一个监听。
 */
export function installAppTheme(theme: ThemeInstance): void {
  vuetifyTheme = theme
  if (!installed && typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    mediaList = window.matchMedia(DARK_MEDIA)
    if (typeof mediaList.addEventListener === 'function') {
      mediaList.addEventListener('change', onSystemChange)
    } else {
      // 老 Safari（< 14）只有 addListener
      mediaList.addListener(onSystemChange)
    }
    installed = true
  }
  paint()
}

export interface UseAppThemeReturn {
  /** 用户选的模式（含 `system`） */
  mode: Ref<ThemeMode>
  /** 真正生效的主题（`light` / `dark`） */
  resolvedTheme: Ref<ResolvedTheme>
  /** 指定一个模式（第二个参数只在切到 `glass-light` 时用于定位扫过的圆心） */
  setMode: (next: ThemeMode, control?: Element | null) => void
  /** 按 浅色 → 深色 → 跟随系统 轮换 */
  cycle: () => void
}

export function useAppTheme(): UseAppThemeReturn {
  return { mode, resolvedTheme, setMode: setThemeMode, cycle: cycleThemeMode }
}
