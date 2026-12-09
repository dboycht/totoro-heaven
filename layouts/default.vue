<template>
  <v-layout>
    <v-app-bar color="surface" elevation="0" border>
      <v-app-bar-title class="d-flex align-center gap-2">
        <v-icon color="primary">mdi-weather-sunny</v-icon>
        <span class="font-weight-bold">龙猫天堂</span>
        <span class="text-caption text-medium-emphasis">Totoro Heaven · 阳光跑助手</span>
      </v-app-bar-title>

      <!-- 顶栏 7 个入口：外观按主题分岔（2026-12-09 修正）。
             · 液态玻璃三档（`glass-light` / `glass-dark` / `glass-auto`）→ `GlassNavButtons`（上游玻璃 `Tabs`，
               见 `components/glass-nav/nav.tsx`）—— 用户 2026-12-08 说的"按钮排观感不好，改成 tabs"是在玻璃主题下提的；
             · 原版浅色 / 深色 → 原来的 `v-btn` 导航组（逐字恢复 2026-12-08 之前的观感，不含任何玻璃件）。
           ⚠️ 这是修 "玻璃主题的观感改动被做成了全局改动" 那次的越界：顶栏曾无条件挂玻璃岛 ⇒ 原版主题也变了样。
           下面几条"为什么这么分组"的约定与外观无关，两种外观都成立：
             · 跑步：2026-09-20 起把「阳光跑 / 自由跑」并成一个分组，组内小标签各有独立 URL
               （`/runs/sunrun`、`/runs/freerun`）；旧地址 `/run`、`/freerun` 保留为跳转 ⇒ 旧书签不失效。
             · 早操签到：**常驻显示**（用户 2026-09-18 明确要求）—— 页面自身按服务端返回区分
               "需要签到 / 本学校无需签到"，不需要靠隐藏导航项避嫌；常驻让大一同学一眼就看到入口。
             · 我的场地 / 数据：2026-09-20 由 4 个平级入口（跑道编辑 / 签到区域 / 记录 / 日志）收成 2 个分组，
               组内小标签各自有独立 URL（`/field/...`、`/data/...`），旧的 4 个路由仍保留跳转 ⇒ 旧书签不失效。
             · 鸣谢：2026-09-25 接进正式软件（以前只能直连 `/credits`）；页面是整屏"片尾式"名单。 -->
      <GlassNavButtons v-if="glassNav" :items="navItems" :active="activeNav" @go="goNav" />
      <template v-else>
        <v-btn to="/app" variant="text" prepend-icon="mdi-home-outline" class="text-none">工作台</v-btn>
        <v-btn to="/runs" variant="text" prepend-icon="mdi-run-fast" class="text-none">跑步</v-btn>
        <v-btn to="/morning-sign" variant="text" prepend-icon="mdi-clock-check-outline" class="text-none">
          早操签到
        </v-btn>
        <v-btn to="/field" variant="text" prepend-icon="mdi-map-marker-radius" class="text-none">我的场地</v-btn>
        <v-btn to="/data" variant="text" prepend-icon="mdi-database-outline" class="text-none">数据</v-btn>
        <v-btn to="/version-info" variant="text" prepend-icon="mdi-image-multiple-outline" class="text-none">版本</v-btn>
        <v-btn to="/credits" variant="text" prepend-icon="mdi-heart-outline" class="text-none">鸣谢</v-btn>
      </template>
      <v-spacer />

      <!-- 🆕 2026-11-24（演示模式补齐）：演示态常驻标记 —— 之前只有跑步页有一枚 chip，
           切到记录/我的场地/数据页就看不出"现在看的是假数据" -->
      <v-chip v-if="demoMode" color="info" variant="tonal" size="small" class="mr-2">
        <v-icon start size="16">mdi-flask-outline</v-icon>
        演示数据（不发请求）
      </v-chip>
      <v-chip v-else :color="isRealSession ? 'success' : 'default'" variant="tonal" size="small" class="mr-2">
        <v-icon start size="16">{{ isRealSession ? 'mdi-cellphone-link' : 'mdi-information-outline' }}</v-icon>
        {{ isRealSession ? '真实数据' : '未连接' }}
      </v-chip>
      <v-chip v-if="isLoggedIn && isRealSession" color="primary" variant="tonal" size="small" class="mr-2">
        <v-icon start size="16">mdi-cellphone-check</v-icon>
        真实会话已就绪
      </v-chip>
      <v-btn v-if="isLoggedIn && isRealSession" icon="mdi-logout" title="退出登录（并清除本机 token）" @click="doLogout" />

      <!-- 主题切换（2026-12-08）：浅色 / 深色 / 跟随系统，选择记在本机（`composables/useAppTheme.ts`） -->
      <ThemeSwitch />
      <v-btn icon="mdi-information-outline" title="关于" @click="aboutOpen = true" />
      <AboutDialog v-model="aboutOpen" />
      <!-- 🆕 2026-11-28（用户口径）：启动新版本弹一次「更新了什么」；文案由独立编辑器写进
           public/version-notes/<版本>.md，判定与"已读"在 composables/useVersionNotes.ts -->
      <VersionNotesDialog
        v-model="notesOpen"
        :version="notesVersion"
        :notes="notesParsed"
        @seen="markNotesSeen"
      />
    </v-app-bar>

    <v-main>
      <v-container fluid class="py-6" style="max-width: 1200px">
        <slot />
      </v-container>
    </v-main>

    <!-- 🆕 2026-12-09：切到「液态玻璃浅色」时的整页扫过（只这一档；触发点在 `useAppTheme`） -->
    <ThemeSweep />

    <!--
      停更公告已取消（用户 2026-10-30 明确要求）：
      · 原 `SunsetNoticeDialog` 组件已删除（启动弹窗 + 关于页入口一并移除）；
      · 这里不要再把弹窗挂回来 —— 用户的判定是"继续正常使用"，公告与会话/教程之间的联动
        已一并拆掉（`pages/app.vue` 的首次教程改为挂载即判断，不再等公告关闭）。
    -->
  </v-layout>
</template>

<script setup lang="ts">
import { useMpSession } from '~/composables/useMpSession'
import type { GlassNavItem } from '~/components/glass-nav/nav'
import { isGlassMode, useAppTheme } from '~/composables/useAppTheme'

// 1.1.x 起唯一后端为微信小程序（wxxcx.xtotoro.com），会话由 mp_session 承载
const { isLoggedIn, session } = useMpSession()
/** 🆕 2026-11-24：演示态（顶栏常驻标记用；与跑步页那枚 chip 同一个开关 `useMpDemo().demoMode`） */
const { demoMode } = useMpDemo()
const { logoutAndClearSession } = useMpReal()
const showSnackbar = useNotice()

/**
 * 顶栏导航（条目定义在这里；**外观按主题分岔**，2026-12-09 修正）。
 *
 * 玻璃三档（`glass-light` / `glass-dark` / `glass-auto`）才挂 React 玻璃岛（上游 `Tabs`）：
 * 用户 2026-12-08 说的"按钮排观感不好，改成 tabs"是在**液态玻璃主题**下提的，不是要改原版主题。
 * 原版浅色 / 深色继续用 `v-btn` 导航组 —— 外观与 2026-12-08 之前一致。
 *
 * 条目只在这一处定义：玻璃岛只负责画玻璃与回报点击（见 `components/glass-nav/nav.tsx`）。
 * `active` 用**最长前缀命中**判定 —— 分组页（`/runs/...`、`/data/...`）下小标签切换时，
 * 顶栏仍应停在所属分组上（与 `v-btn to=` 的 active 观感一致）。
 */
const { mode: themeMode } = useAppTheme()
const glassNav = computed(() => isGlassMode(themeMode.value))
const router = useRouter()
const route = useRoute()
const navItems: GlassNavItem[] = [
  { to: '/app', label: '工作台', icon: 'home' },
  { to: '/runs', label: '跑步', icon: 'run' },
  { to: '/morning-sign', label: '早操签到', icon: 'morning' },
  { to: '/field', label: '我的场地', icon: 'field' },
  { to: '/data', label: '数据', icon: 'data' },
  { to: '/version-info', label: '版本', icon: 'version' },
  { to: '/credits', label: '鸣谢', icon: 'credits' },
]
const activeNav = computed(() => {
  const path = route.path
  let hit = ''
  for (const item of navItems) {
    if ((path === item.to || path.startsWith(`${item.to}/`)) && item.to.length > hit.length) hit = item.to
  }
  return hit
})
function goNav(to: string): void {
  void router.push(to)
}

/**
 * 早操签到导航项已改为**常驻显示**（用户 2026-09-18 要求）⇒ 这里**不再做自动探测**。
 *
 * 为什么不留探测：它原先唯一的用途就是"读过一次后决定导航项是否出现"；导航项常驻后，
 * 这个探测只会让**每次打开应用都白打一次接口**（需要签到的同学进那个页还会再读一次）。
 * 现在改为**按需读取**：进「早操签到」页或点页内「重新读取」时才发请求（只读，无写操作）。
 */

/** 真实会话 = 存了非 demo 前缀的 token（演示会话 token 以 `demo-` 开头） */
const isRealSession = computed(() => Boolean(session.value?.token) && !session.value?.token?.startsWith('demo-'))

/**
 * 顶栏「退出登录」——⚠️ 必须走**彻底**清除（2026-09-18 发布前审计 S1）：
 * 此前这里直接绑 `clearSession`，只删 `localStorage['mp_session']`，
 * 而缓存里那份**完整 token 还在** ⇒ 点「恢复」就能一键登回去（"退出登录"形同虚设）。
 * 现在与工作台的「清除会话」统一走 `logoutAndClearSession()`（会话 + 缓存 token 一起清 + 复位界面）。
 */
const doLogout = () => {
  logoutAndClearSession()
  showSnackbar('已退出登录（本机 token 与缓存已一并清除）', 'info')
}

const aboutOpen = ref(false)

/**
 * 🆕 2026-11-28（用户口径"启动新版本的时候弹窗说明本次更新了什么"）：
 * 弹窗状态全在 composable 里（读文案 / 判断该不该弹 / 记住已读过哪一版）。
 * ⚠️ 它自己会在 `/play`、`/blank` 上避开（那两页有各自的开场流程）。
 */
const { version: notesVersion, open: notesOpen, notes: notesParsed, markSeen: markNotesSeen } = useVersionNotes()

/**
 * 停更公告（2026-10-29 新增）已于 **2026-10-30 按用户要求取消**：
 * 启动弹窗、关于页入口、以及"公告关闭后才弹首次教程"的握手（window 标记 + 自定义事件）全部移除。
 * ⚠️ 留下的教训：这类"跨布局与页面的一次性握手"一旦上游取消，下游那个"等它"的开关就永远不会被打开，
 * 表现为**静默失效**（教程再也不弹）—— 所以拆弹窗时必须同时拆握手，不能只删弹窗组件。
 */
</script>
