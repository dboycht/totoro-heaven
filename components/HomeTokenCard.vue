<template>
  <v-card height="100%">
    <v-card-title class="d-flex align-center">
      <v-icon color="primary" class="mr-2">mdi-account-key-outline</v-icon>
      会话与真实 token
    </v-card-title>
    <v-card-subtitle>真实链路只认 token：留空则走演示数据</v-card-subtitle>
    <v-card-text>
      <v-text-field
        :model-value="manualToken"
        label="真实 token（从抓包的 Authorization: Bearer 后面复制）"
        density="comfortable"
        hint="只存在本机；不打印、不入库、不提交"
        persistent-hint
        class="mb-4"
        @update:model-value="emit('update:manualToken', $event)"
      />

      <!--
        2026-12-10（用户口径）：按钮按语义分成两行，不再靠 flex-wrap 自己挤。
        原因：「一键获取 token」按下后标签变「获取中…」、按钮随之变窄；靠 wrap 的排法会在那一刻把第二行的
        按钮吸上来（实测：窗口宽一点时 381+8+220 就塞得进 540 的第一行），界面会跳。
        现在第一行只放"做真事"的两个动作、第二行放"备选与清理"，与按钮宽窄无关。
      -->
      <div class="d-flex align-center flex-wrap ga-2 mb-2">
        <GlassButton
          label="读取真实账号与任务"
          icon="load-real"
          tone="primary"
          :loading="realStatus === 'loading'"
          @click="emit('load-real')"
        />
        <!--
          2026-12-10（用户口径）：换成上游 `GlassActionButton` 并把整屏那一下交出去 ——
          `sweep` 的扩散中心是按钮自己（`from: 'center'`），颜色取这颗按钮的颜色（`tone="success"` 的绿）。
          用法判据见 SKILL §2 选型表："改变整屏的那一步 ⇒ GlassActionButton + sweep"。
          ⚠️ 不要在外面再拼 loading：pending 由 `action` 返回的 promise 决定（见 components/GlassActionButton.vue）。
        -->
        <GlassActionButton
          label="一键获取 token"
          icon="token-scan"
          tone="success"
          :disabled="isMac && !testAllowScan"
          pending-label="获取中…"
          success-label="已获取"
          error-label="获取失败，可重试"
          :reset-after="3000"
          sweep
          :action="tokenScanRun"
        />
        <GlassButton v-if="isLoggedIn" label="清除会话" icon="logout" surface @click="emit('logout')" />
      </div>
      <div class="d-flex align-center flex-wrap ga-2 mb-3">
        <GlassButton label="载入演示数据（试界面）" icon="demo" surface @click="emit('enable-demo')" />
        <!--
          🆕 2026-12-13（用户口径：演示态要有干净的退出方式）：只在演示态出现。
          它只摘演示任务 / 线路 / 记录 / 预设，绝不动真实 token、真实预设与真实记录
          （判据见 `composables/demo/state.ts` 的 `exitDemo()`）。
        -->
        <GlassButton v-if="demoMode" label="退出演示" icon="logout" surface @click="emit('exit-demo')" />
        <GlassButton label="清空本机数据" icon="clear-all" tone="warning" surface @click="emit('clear-all')" />
      </div>
      <!-- 🆕 2026-12-13（用户口径"我得看啊"）：把"演示态会记住"这件事写出来，否则验收时刷新后以为丢了 -->
      <div class="text-caption text-medium-emphasis mb-3">
        演示态会记住：刷新、关掉重开都还在（顶栏常驻一枚「演示数据」chip）；点「退出演示」或读取真实账号即退出
        （「退出演示」只摘演示数据，真实预设/记录/token 一个不动）。
      </div>
      <v-alert v-if="isMac" type="info" variant="tonal" density="compact" class="mt-2">
        Mac 版暂不支持「一键获取 token」（扫描器只支持 Windows 微信客户端）——
        请直接在上面粘贴 token，再点「读取真实账号与任务」。
      </v-alert>
      <!--
        🆕 2026-12-09（用户口径）：Mac 上的测试开关 —— 只为把玻璃按钮的动效（按压 + "获取中…"）
        在 Mac 上看全。打开后按钮不再灰禁，但点击只做本地假 pending（约 1.5 s）：
        不调扫描器、不发任何请求、不碰会话；开关只进内存，刷新即回默认关。
      -->
      <div v-if="isMac" class="mt-1">
        <GlassSwitch
          v-model="testAllowScan"
          label="测试开关（Mac）：允许点「一键获取 token」，只看动画，不真跑扫描器"
        />
      </div>

      <!-- 一键获取 token 的状态（扫描中 / 验活 / 就绪 / 失败）。
           ⚠️ 测试开关打开时，这里同样按三段演一遍（文案带"测试"前缀），但不调扫描器、不发请求。 -->
      <v-alert
        v-if="tokenScanState.phase === 'scanning' || tokenScanState.phase === 'validating' || testScanBusy"
        type="info"
        variant="tonal"
        density="compact"
        class="mt-2 card-pop-in"
      >
        <div class="d-flex align-center ga-2">
          <v-progress-circular indeterminate size="20" />
          <span>{{ testScanBusy ? testPhaseText : tokenScanState.message }}</span>
        </div>
        <div v-if="testScanBusy" class="text-caption mt-1">
          测试开关打开：不调扫描器、不发任何请求、不写会话 —— 只把这套状态与动效演一遍，约 3 s 后自己收掉。
        </div>
        <div v-else class="text-caption mt-1">
          请确认：电脑版微信已打开并登录「龙猫体育锻炼」（扫描器只读它自己的进程内存，不需要管理员）。
        </div>
      </v-alert>
      <v-alert
        v-else-if="(tokenScanState.phase === 'ready' && acquiredThisVisit) || testPhase === 'ready'"
        type="success"
        variant="tonal"
        density="compact"
        class="mt-2 card-pop-in"
      >
        <template v-if="testPhase === 'ready'">
          ✅ 测试：假装已获取 token（WXXCXC…，其实什么都没做）—— 真跑时这里显示掩码 token，并接「正在读取真实数据…」。
        </template>
        <template v-else>✅ 已获取 token：{{ tokenScanState.masked }} —— 会话已写入，正在读取真实数据…</template>
      </v-alert>
      <v-alert v-else-if="tokenScanState.phase === 'error'" type="error" variant="tonal" density="compact" class="mt-2 card-pop-in">
        {{ tokenScanState.message }}
        <div class="text-caption mt-1">
          仍不行就回到「抓包粘贴」路线：Fiddler 抓一条 <code>wxxcx.xtotoro.com</code> 请求，把
          <code>Authorization: Bearer …</code> 粘到上面的输入框。
        </div>
      </v-alert>

      <!-- ⚠️ 2026-09-17 修：这两个徽章原本直接跟在 v-alert 后面（inline 元素紧跟块级提示），
           在"提示文字换行 + 卡片内边距"时会出现<b>徽章压住提示框底边</b>的重叠。
           改成独立一行 flex 容器 + 明确上边距，跟谁都不挤。 -->
      <div v-if="isLoggedIn || realStatus === 'ready'" class="d-flex flex-wrap align-center ga-2 mt-3">
        <v-chip v-if="isLoggedIn" color="success" variant="tonal" size="small">
          <v-icon start size="14">mdi-account-check</v-icon>
          真实会话
        </v-chip>
        <v-chip v-if="realStatus === 'ready'" color="success" variant="tonal" size="small">
          <v-icon start size="14">mdi-database-check-outline</v-icon>
          真实任务已就绪
        </v-chip>
        <!-- 🆕 2026-11-21（用户要求 + 验收口径）：本轮显式获取成功后才给「复制 token」——
             缓存恢复态（重开页面 mp_session 自动恢复）不算"获取到"，不给复制入口；
             🔒 剪贴板是用户自己的传递通道，事件日志只记动作、不含 token 本体，不打印、不落盘的纪律不变 -->
        <v-btn v-if="acquiredThisVisit" size="small" variant="text" prepend-icon="mdi-content-copy" @click="copyToken">
          复制 token
        </v-btn>
      </div>

      <v-alert v-if="realStatus === 'error'" type="error" variant="tonal" density="compact" class="mt-3">
        {{ realError }}
      </v-alert>
      <v-alert v-else-if="manualToken.trim() && !isRealSession" type="info" variant="tonal" density="compact" class="mt-3">
        已填入 token —— 点「读取真实账号与任务」即可校验并拉取真实数据（自动识别学校；非已验证学校会被拒绝）。
      </v-alert>

      <!-- 上次读取的会话：<b>刷新后不自动恢复</b>（默认干净），这里给显式入口。
           📌 2026-09-18 最终语义（用户确认）：**用缓存里的 token 重建会话 → 自动重新读取**
           （账号/任务/线路/开关全部刷新，并沿用上次选中的线路）。token 存在这份缓存里，
           所以即使 `mp_session` 被清（退出登录/清浏览器数据）也能救回来。 -->
      <v-alert v-if="hasCachedTask && !realTask" type="info" variant="tonal" density="compact" class="mt-3">
        <div class="text-body-2">本机存有<b>上次读取的会话</b>：{{ cachedTaskLabel }}</div>
        <div class="text-caption mt-1">
          <template v-if="cacheHasToken">
            已保存 token（<code>{{ cacheTokenMask }}</code>）—— 点下面会用它<b>重建会话并自动重新读取</b>
            （账号 / 任务 / 线路 / 开关全部刷新，并沿用上次选中的线路）。
          </template>
          <template v-else>
            点下面会<b>用本机 token 重新读取一遍</b>（账号 / 任务 / 线路 / 开关全部刷新）。
          </template>
        </div>
        <div v-if="!isRealSession && !cacheHasToken" class="text-caption mt-1 text-warning">
          ⚠️ 本机当前没有可用 token（这份缓存也是旧版本存的、不含 token）——
          <template v-if="isMac">请先粘贴 token 并点「读取真实账号与任务」，之后再点「恢复」</template>
          <template v-else>请先点上方「一键获取 token」，之后再点「恢复」</template>；
          <b>新版本此后会把 token 一起存下来</b>，以后就能一键恢复。
        </div>
        <div class="d-flex flex-wrap ga-2 mt-2">
          <v-btn size="small" variant="tonal" prepend-icon="mdi-history" @click="emit('restore-cached')">
            {{ cacheHasToken ? '恢复（重建会话并读取）' : '恢复（用 token 重新读取）' }}
          </v-btn>
          <!-- ⚠️ 2026-09-19：**删掉这里的第二个「一键获取 token」** ——
               本卡片工具栏里那个是**无条件常显**的（同一个按钮），这里再来一份属**重复元素**（用户指出
               "检查一下别的地方有没有这种重复性元素"）。指引文字保留（把用户指向同一个按钮），
               但不再放第二个按钮。 -->
          <v-btn size="small" variant="text" prepend-icon="mdi-delete-outline" @click="emit('clear-cached')">
            忽略并清除
          </v-btn>
        </div>
      </v-alert>
    </v-card-text>
  </v-card>
</template>

<script setup lang="ts">
import type { MpSunrunTask } from '~/src/mp/types'

/** 工作台「会话与真实 token」卡：token 录入 / 读取真实数据 / 一键获取 token / 演示入口 / 上次任务恢复 */
const props = defineProps<{
  manualToken: string
  isLoggedIn: boolean
  /** 当前是否演示态（决定「退出演示」那颗按钮出不出来） */
  demoMode: boolean
  realStatus: 'idle' | 'loading' | 'ready' | 'error'
  realError: string
  isRealSession: boolean
  tokenScanState: { running: boolean; phase: 'idle' | 'scanning' | 'validating' | 'ready' | 'error'; message: string; masked: string }
  hasCachedTask: boolean
  cachedTaskLabel: string
  /** 缓存里是否存了 token（决定"恢复"能否真正重建会话）+ 它的掩码（仅供显示） */
  cacheHasToken: boolean
  cacheTokenMask: string
  /** 🆕 2026-11-21：本轮（页面加载以来）是否**显式获取成功**过（读取/恢复/一键获取）——
   *  恢复态（重开页面自动恢复的旧会话）不算 ⇒ 「复制 token」与「已获取」横幅都不出现 */
  acquiredThisVisit: boolean
  realTask: MpSunrunTask | null
  /**
   * 「一键获取 token」的动作（2026-12-10 起由玻璃动作按钮调用）。
   * 约定：**返回 promise，`true` = 拿到 token 并已开始读真实数据、`false` = 失败/超时**。
   * 不用 `reject`：这条链路还有别的调用点（教程里那颗按钮），布尔更好收口。
   */
  tokenScanAction: () => Promise<boolean>
}>()

const emit = defineEmits<{
  'update:manualToken': [value: string]
  'load-real': []
  'enable-demo': []
  'exit-demo': []
  logout: []
  'clear-all': []
  'restore-cached': []
  'clear-cached': []
}>()

/** 🆕 2026-11-22 Mac 门控：一键获取（内存扫描器）只支持 Windows ⇒ Mac 上按钮灰禁、提示走粘贴路线。
 *  判据来自 UA（SSR 同口径，见 useClientPlatform.ts）——只是 UI 引导，不是安全边界；
 *  服务端 `/api/local/token-scan/start` 另有 `tokenScanSupportedOn(process.platform)` 硬闸。 */
const { isMac } = useClientPlatform()

/**
 * 🆕 2026-12-09（用户口径）：Mac 上的测试开关（只为看动效，不加功能）。
 *
 * 打开后「一键获取 token」不再灰禁；点击走 `runTestScan()`：本地**假跑完整一轮状态**——
 * `scanning`（转圈卡 + 按钮「获取中…」）→ `validating` → `ready`（成功卡），约 3 s 后自己收掉。
 * **不调扫描器、不发任何请求、不写会话**（判据：全程 0 条 `api/local/*` 写请求）；
 * 开关只进内存，刷新即回默认关。
 */
const testAllowScan = ref(false)
/** 测试路径自己的阶段（与真实链路的 `tokenScanState.phase` 并列，互不覆盖） */
const testPhase = ref<'scanning' | 'validating' | 'ready' | null>(null)
let testTimers: Array<ReturnType<typeof setTimeout>> = []
/** 只有 Mac + 开关打开才算测试路径；其余情况一律照旧交给真实链路 */
const testScanMode = computed(() => isMac && testAllowScan.value)
/** 转圈那两段（卡与按钮都据此判断） */
const testScanBusy = computed(() => testPhase.value === 'scanning' || testPhase.value === 'validating')
const testPhaseText = computed(() =>
  testPhase.value === 'validating' ? '测试：正在假跑「验活」这一步…' : '测试：正在假跑「扫描器找 token」这一步…',
)

const runTestScan = () => {
  testTimers.forEach(clearTimeout)
  testPhase.value = 'scanning'
  // 返回 promise：玻璃动作按钮的 pending 就挂在这上面（三段假跑演完才算落定）
  return new Promise<void>((done) => {
    testTimers = [
      setTimeout(() => {
        testPhase.value = 'validating'
      }, 800),
      setTimeout(() => {
        testPhase.value = 'ready'
      }, 1600),
      setTimeout(() => {
        testPhase.value = null
        done()
      }, 3200),
    ]
  })
}

/**
 * 玻璃动作按钮的动作（唯一入口）：Mac 测试开关打开时假跑，其余交给真实链路。
 * 上游约定：**返回 promise，reject = 失败态**；真实链路只回报一个布尔（失败不抛，免得其它调用点要跟着包 catch），
 * 所以在这里把 `false` 翻成 reject。
 */
const tokenScanRun = async () => {
  if (testScanMode.value) return runTestScan()
  const ok = await props.tokenScanAction()
  if (!ok) throw new Error('取 token 未成功')
}

onBeforeUnmount(() => {
  testTimers.forEach(clearTimeout)
  testTimers = []
})

/** 会话 token（与页面同源：useMpSession 是单例状态）——复制动作取值用；显不显示由 acquiredThisVisit 判 */
const { token: sessionToken } = useMpSession()
const showNotice = useNotice()

/** 复制当前会话 token 到剪贴板（用户 2026-11-21 要求；剪贴板属用户自己的传递通道，
 *  🔒 事件日志只记动作、绝不写 token 本体——「不打印、不落盘」纪律不变） */
const copyToken = async () => {
  const t = sessionToken.value?.trim()
  if (!t) return
  try {
    await navigator.clipboard.writeText(t)
    showNotice('token 已复制到剪贴板', 'success')
    logInfo('ui', '复制 token 到剪贴板（内容不入日志）')
  } catch {
    showNotice('复制失败：浏览器没给剪贴板权限（localhost 下通常可用）', 'error')
  }
}
</script>
