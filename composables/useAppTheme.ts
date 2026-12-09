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

export type ThemeMode = 'light' | 'dark' | 'system' | 'glass-light' | 'glass-dark' | 'glass-auto'
export type ResolvedTheme = 'light' | 'dark'

/** 本机主题偏好（换机器/清缓存 ⇒ 回到默认深色，符合预期） */
export const THEME_MODE_KEY = 'totoro_theme_mode_v1'

/** 系统深色判据 */
const DARK_MEDIA = '(prefers-color-scheme: dark)'

const MODES: ThemeMode[] = ['light', 'dark', 'system', 'glass-light', 'glass-dark', 'glass-auto']

export function isThemeMode(v: unknown): v is ThemeMode {
  return typeof v === 'string' && (MODES as string[]).includes(v)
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
    return isThemeMode(v) ? v : 'dark'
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
 * 🆕 2026-12-09（用户口径）：**切到「液态玻璃浅色」时，整页从点击处"化开"一次的扫过效果**。
 *
 * ⚠️ **只做这一档**（用户 2026-12-09 原话：只做浅色液态玻璃相关的切换，只做这一个）：
 *   · 切到 `glass-light` ⇒ 发一次；
 *   · 切到 `glass-dark` / `glass-auto`、玻璃三档之间互切、切回原版浅色/深色 ⇒ **都不发**；
 *   · 同一个模式再点一次（`next === mode`）⇒ 只重画，不发。
 *   将来要给别的档加，先把口径问清楚再动（上次"玻璃主题的改动做成全局改动"的教训见 `ERROR.md` E126）。
 * 事件只带坐标（动画与样式全在 `components/ThemeSweep.vue`，本文件不碰 DOM）。
 */
export interface ThemeSweepEvent {
  /** 自增序号：同一个值不重放，变了就重放（连续切换时能重新起动画） */
  seq: number
  /** 从哪儿开始扩散（用户点击处；拿不到时用视口中心） */
  x: number
  y: number
}

const sweep = ref<ThemeSweepEvent | null>(null)
let sweepSeq = 0

/** 最近一次指针位置：主题菜单点在哪，玻璃就从哪化开 */
let lastPointer: { x: number; y: number } | null = null
function rememberPointer(e: PointerEvent): void {
  lastPointer = { x: e.clientX, y: e.clientY }
}

/** 系统"减少动态效果"：这类整页动画必须尊重它（与 `assets/css/main.css` 的页面过渡同一口径） */
function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return true
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function viewportCenter(): { x: number; y: number } {
  if (typeof window === 'undefined') return { x: 0, y: 0 }
  return { x: Math.round(window.innerWidth / 2), y: Math.round(window.innerHeight / 2) }
}

/** 发一次扫过事件（坐标优先用点击处） */
function fireSweep(): void {
  if (prefersReducedMotion()) return
  const origin = lastPointer ?? viewportCenter()
  sweep.value = { seq: ++sweepSeq, x: origin.x, y: origin.y }
}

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

/** 切换模式（`system` 会立刻按当前系统偏好解析） */
export function setThemeMode(next: ThemeMode): void {
  if (!isThemeMode(next) || next === mode.value) {
    // 同值也重画一次：`system` 下系统偏好可能已经变了，而这里没收到事件
    paint()
    return
  }
  mode.value = next
  persist()
  paint()
  /**
   * 🆕 2026-12-09：**只有切到「液态玻璃浅色」**这一种切换做整页扫过（口径见 `ThemeSweepEvent` 的注释）。
   * ⚠️ 判断放在这里而不是 `paint()` 里：`paint()` 也会被系统主题变化等路径调用，那不是"用户切换"。
   */
  if (next === 'glass-light') fireSweep()
}

/**
 * 三种模式依次轮换：浅色 → 深色 → 跟随系统 → 浅色。
 * 图标/菜单的快捷入口用它（比三个按钮省地方）。
 */
export function cycleThemeMode(): void {
  const i = MODES.indexOf(mode.value)
  setThemeMode(MODES[(i + 1) % MODES.length]!)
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
    /**
     * 🆕 2026-12-09：记下**指针落点**，供"切到液态玻璃浅色"的整页扫过从点击处扩散。
     * 用 `pointerdown` 捕获阶段监听一次即可（不拦事件、不 preventDefault）；只记坐标。
     */
    window.addEventListener('pointerdown', rememberPointer, { passive: true, capture: true })
    installed = true
  }
  paint()
}

export interface UseAppThemeReturn {
  /** 用户选的模式（含 `system`） */
  mode: Ref<ThemeMode>
  /** 真正生效的主题（`light` / `dark`） */
  resolvedTheme: Ref<ResolvedTheme>
  /** 指定一个模式 */
  setMode: (next: ThemeMode) => void
  /** 按 浅色 → 深色 → 跟随系统 轮换 */
  cycle: () => void
  /** 🆕 2026-12-09：最近一次"切到液态玻璃浅色"的扫过事件（`null` = 还没发生过；`seq` 变即重放） */
  sweep: Ref<ThemeSweepEvent | null>
}

export function useAppTheme(): UseAppThemeReturn {
  return { mode, resolvedTheme, setMode: setThemeMode, cycle: cycleThemeMode, sweep }
}
