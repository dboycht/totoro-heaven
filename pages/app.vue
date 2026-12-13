<template>
  <div>
    <!-- 🌙 夜间停用（22:30~06:00，用户要求）：最显眼位置提示，只读功能不受影响 -->
    <v-alert
      v-if="gateStatus.blockedBy === 'night'"
      type="warning"
      variant="flat"
      density="comfortable"
      class="mb-4"
    >
      <div class="font-weight-bold">🌙 夜间停用时段（22:30~06:00）</div>
      <div class="text-body-2">
        为避免不必要的麻烦，此时间段<b>已停止「真实提交」</b>；<b>本地模拟与预览照旧可用</b>
        （跑一条看形状、看自检表与报文预览都没问题），读取账号 / 取 token / 看记录与日志也仍然可用。
        要真提交请在每天 <b>06:00 之后</b>。
      </div>
      <div class="text-caption mt-1">{{ gateStatus.reason }}</div>
    </v-alert>

    <!-- 🔔 版本提示 + 立即检测（组件内自带：有新版本→报警；连不上 GitHub→提示；正常→常驻行）-->
    <UpdateNotice />

    <v-alert type="info" variant="flat" class="mb-4" density="comfortable">
      <template #prepend>
        <v-icon>mdi-shield-check-outline</v-icon>
      </template>
      <div class="font-weight-bold">支持范围：共享域 + 无风控校验的学校（运行时自动判定）</div>
      <div class="text-body-2">
        只要同时满足两点即可使用：<br />
        ① 学校与南航<b>共享同一个 API 域</b>（<code>wxxcx.xtotoro.com</code>）——
        独立域/学校专属小程序的学校<b>不支持</b>（那等于另一套后端）；<br />
        ② 该校<b>未开启</b>开场人脸 / 随机抽查 / 摄像头杆校验 ——
        任一开启时门禁会<b>在创建场次前阻止</b>，不会留下无效记录。<br />
        <span class="text-caption">
          当前 {{ verifiedSchoolText }}（我们实测验证过判分口径）；其他学校可以直接用，
          但判分口径未经验证 → 首次提交后请看「记录」页核对是否判为「有效」。
        </span>
      </div>
    </v-alert>

    <v-alert type="info" variant="tonal" class="mb-4" density="compact">
      <template #prepend>
        <v-icon>mdi-rocket-launch-outline</v-icon>
      </template>
      <div class="d-flex flex-wrap align-center ga-2">
        <span class="text-body-2">
          粘贴真实 token → 点「读取真实账号与任务」→ 进「阳光跑」选线路开跑；只想过界面就点「载入演示数据」（不发请求、不提交）。
        </span>
        <v-btn size="small" variant="tonal" prepend-icon="mdi-school-outline" @click="guideOpen = true">
          查看上手教程
        </v-btn>
      </div>
    </v-alert>

    <v-row>
      <v-col cols="12" md="6">
        <GlassCardPanel>
          <HomeTokenCard
            v-model:manual-token="manualToken"
            :is-logged-in="isLoggedIn"
            :demo-mode="demoMode"
            :real-status="realStatus"
            :real-error="realError"
            :is-real-session="isRealSession"
            :token-scan-state="tokenScanState"
            :has-cached-task="hasCachedTask"
            :cached-task-label="cachedTaskLabel"
            :cache-has-token="cacheHasToken"
            :cache-token-mask="cacheTokenMask"
            :acquired-this-visit="tokenAcquiredThisVisit"
            :real-task="realTask"
            :token-scan-action="doTokenScan"
            @load-real="doLoadReal"
            @enable-demo="doEnableDemo"
            @exit-demo="doExitDemo"
            @logout="doLogout"
            @clear-all="confirmClearOpen = true"
            @restore-cached="doRestoreCached"
            @clear-cached="clearCachedTask()"
          />
        </GlassCardPanel>
      </v-col>

      <v-col cols="12" md="6">
        <GlassCardPanel>
          <HomeProfileCard
            :demo-mode="demoMode"
            :real-profile-masked="profileMaskedForCard"
            :real-status="realStatus"
            :real-school-notice="realSchoolNotice"
            :real-switches="realSwitches"
            :camera-flag="cameraFlag"
            :gate-status="gateStatus"
            :camera-flag-error="cameraFlagError"
            @load-real="doLoadReal"
            @retry-camera-flag="retryCameraFlag()"
          />
        </GlassCardPanel>
      </v-col>
    </v-row>

    <!-- 🆕 issue #21：设备画像（UA / phoneInfo / version 三处上报值的唯一来源） -->
    <v-row class="mt-1">
      <v-col cols="12">
        <GlassCardPanel>
          <HomeDeviceProfileCard />
        </GlassCardPanel>
      </v-col>
    </v-row>

    <v-row class="mt-1">
      <v-col cols="12" md="6">
        <GlassCardPanel>
          <HomeTaskLines
            :active-task="activeTask"
            :route-groups="routeGroups"
            :line-names="lineNames"
            :using-real-task="usingRealTask"
          />
        </GlassCardPanel>
      </v-col>

      <v-col cols="12" md="6">
        <GlassCardPanel>
          <v-card height="100%">
            <v-card-title class="text-subtitle-1 d-flex align-center">
              <v-icon color="accent" class="mr-2">mdi-rocket-launch-outline</v-icon>
              下一步
            </v-card-title>
            <v-card-text>
              <ol class="text-body-2 mb-3 pl-4">
                <li>粘真实 token → 点「<b>读取真实账号与任务</b>」（自动校验 token、识别学校）</li>
                <li>进「<b>阳光跑</b>」页（真实数据已就绪后即为真实链路）</li>
                <li>选线路 → 开始跑步（模拟倍速跑完）→ 看自检 → 点「<b>真实提交</b>」</li>
                <li>提交那一刻会<b>真实等待</b>报备时长（保证时间线一致），完成后自动读判定</li>
              </ol>
              <div class="d-flex flex-column ga-2">
                <GlassButton
                  label="进入阳光跑"
                  icon="run"
                  tone="primary"
                  block
                  :disabled="!isLoggedIn && !demoMode"
                  @click="go('/runs/sunrun')"
                />
                <GlassButton label="查看记录" icon="records" surface block @click="go('/data/records')" />
              </div>
              <v-alert v-if="!isLoggedIn && !demoMode" type="info" variant="tonal" density="compact" class="mt-3">
                先填 token 并读取真实数据，或点「载入演示数据」只试界面（不发请求）。
              </v-alert>
            </v-card-text>
          </v-card>
        </GlassCardPanel>
      </v-col>
    </v-row>

    <!-- 清空本机数据 确认框 -->
    <v-dialog v-model="confirmClearOpen" max-width="460">
      <v-card>
        <v-card-title class="d-flex align-center">
          <v-icon color="warning" class="mr-2">mdi-broom</v-icon>
          清空本机数据？
        </v-card-title>
        <v-card-text>
          这会清掉：<b>会话（token）</b>、<b>上次读取的任务缓存</b>、<b>本机成绩记录</b>、演示数据。
          清完后界面回到全新状态，需要重新粘贴 token 再读取。<b>不会</b>影响学校服务端已有的成绩。
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="confirmClearOpen = false">取消</v-btn>
          <v-btn color="warning" variant="flat" prepend-icon="mdi-broom" @click="doClearAll">确认清空</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- 🆕 2026-11-30（用户口径）：没设置过设备画像时，工作台弹一次提示（选一次就不再弹） -->
    <DeviceProfilePrompt />

    <!-- 首次启动教程（用户要求：第一次启动弹教程） -->
    <v-dialog v-model="guideOpen" max-width="640" persistent>
      <v-card>
        <v-card-title class="d-flex align-center">
          <v-icon color="primary" class="mr-2">mdi-school-outline</v-icon>
          三步上手（第一次使用请看这里）
        </v-card-title>
        <v-card-text>
          <ol v-if="isMac" class="text-body-2 pl-4">
            <li class="mb-2">
              用<b>抓包工具</b>（Fiddler / Charles 等）抓一条 <code>wxxcx.xtotoro.com</code> 的请求
              （手机微信里打开小程序即可，Mac 版不需要电脑版微信）。
            </li>
            <li class="mb-2">
              把请求头里 <code>Authorization: Bearer</code> 后面那串<b>粘贴到本页的 token 输入框</b>
              → 点「<b>读取真实账号与任务</b>」（Mac 版暂不支持「一键获取 token」）。
            </li>
            <li class="mb-2">
              进「<b>阳光跑</b>」→ 选线路 → 「开始跑步」（本地生成数据并结算）→ 看自检表 → 点「<b>真实提交</b>」→
              <b>等到倒计时结束</b>（约 20 分钟：别关页面、别刷新、别在别的端登录账号）。
            </li>
          </ol>
          <ol v-else class="text-body-2 pl-4">
            <li class="mb-2">
              <b>打开电脑版微信</b>并登录（本软件只能从<b>电脑版</b>微信里取 token，手机端取不到）。
            </li>
            <li class="mb-2">
              <b>用手机微信打开「龙猫体育锻炼」（龙猫校园）小程序</b>，确认已登录、能看到阳光跑页面。
            </li>
            <li class="mb-2">
              在手机上点右上角「<b>…</b>」→ 选择「<b>在电脑上打开</b>」→ 电脑微信会弹出小程序窗口，<b>保持开着别关</b>。
              <span class="text-medium-emphasis">（若电脑微信里已能直接搜到该小程序，也可直接在电脑上打开。）</span>
            </li>
            <li class="mb-2">
              回到本页，点「<b>一键获取 token</b>」→ 自动登录并读取你的任务与线路（约 5 秒）。
            </li>
            <li class="mb-2">
              进「<b>阳光跑</b>」→ 选线路 → 「开始跑步」（本地生成数据并结算）→ 看自检表 → 点「<b>真实提交</b>」→
              <b>等到倒计时结束</b>（约 20 分钟：别关页面、别刷新、别在别的端登录账号）。
            </li>
          </ol>
          <v-alert type="info" variant="tonal" density="compact" class="mt-2">
            token 只有<b>几天</b>有效期。过期时软件会提示：在小程序里<b>退出登录 → 用学号+姓名重新登录</b>，
            <template v-if="isMac">回到本页重新粘贴 token 并读取即可。</template>
            <template v-else>回到本页再点一次「一键获取 token」即可。</template>
            <br />（等价且更稳的做法：在微信里删除该小程序 → 重新打开 → 登录。两者都会解除微信绑定，请确认记得学号。）
          </v-alert>
          <!-- 版本提醒不在这里再写一遍：工作台顶端常驻的「请始终使用最新版本」卡片一直可见（同一句话不重复两次）。 -->
        </v-card-text>
        <v-card-actions>
          <v-btn v-if="!isMac" variant="text" prepend-icon="mdi-radar" @click="doTokenScanAndCloseGuide">知道了，立即获取 token</v-btn>
          <v-spacer />
          <v-btn color="primary" variant="flat" @click="closeGuide">知道了</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>
  </div>
</template>

<script setup lang="ts">
/**
 * 工作台（2026-10-30：从旧的根路径页面迁到 `/app`）
 *
 * ⚠️ 为什么要有这一页：顶栏「工作台」按钮指向 `/app`，但此前工程里并不存在 `pages/app.vue`，
 *    点过去就是 404（用户 2026-10-30 报障）。现在 `/app` 是工作台的正式地址，
 *    **根路径 `/` 也指向这里**（`pages/index.vue` 只是转一手，保证旧书签 / EXE 默认入口照旧）。
 *
 * 本页内容 = 旧首页原样迁入（逐字节复制后只改了与"停更公告"相关的联动，见下方注释）。
 */
import { VERIFIED_SCHOOLS } from '~/utils/mp/schoolGate'
import { groupRoutesByCampus } from '~/utils/mp/routeGroups'
import { logError, logInfo, logWarn } from '~/composables/useEventLog'
import { newEventId, reportDiagEvent } from '~/composables/useDiagEventReporter'
import { DEMO_SESSION } from '~/src/mp/demo'

const { isLoggedIn, task, session, demoMode, enableDemo, exitDemo } = useMpDemo()
const {
  profileMasked: realProfileMasked,
  task: realTask,
  status: realStatus,
  error: realError,
  switches: realSwitches,
  cameraFlag,
  loadRealData,
  applyToRunner,
  restoreCachedTask,
  hasCachedTask,
  cachedTaskLabel,
  cacheHasToken,
  cacheTokenMask,
  clearCachedTask,
  logoutAndClearSession,
  clearAllLocalData,
  gateStatus,
  schoolNotice: realSchoolNotice,
  cameraFlagError,
  retryCameraFlag,
} = useMpReal()

/**
 * 玻璃按钮不是 `<a>`（上游渲染的是 `<button>`）⇒ 「下一步」那两颗的路由跳转只能由这里交回 Vue Router。
 * 代价与顶栏玻璃 Tabs 相同：中键新开 / 右键复制链接没了（见 `HANDOVER` 待办 24）。
 */
const go = (path: string) => navigateTo(path)

// 全局提示（唯一契约见 composables/useNotice.ts；渲染在 app.vue —— 普通矩形提示条，点一下关闭）
const showSnackbar = useNotice()

/** 🆕 2026-11-22 Mac 门控：首次教程与 token 相关引导按平台分流（一键获取只支持 Windows，
 *  Mac 走「抓包粘贴」路线，见 composables/useClientPlatform.ts 的口径说明） */
const { isMac } = useClientPlatform()

/**
 * 🆕 2026-11-21（用户验收口径）：「复制 token」按钮与「✅ 已获取 token」横幅只在**本轮显式获取成功**后出现。
 * 为什么不能只看会话里有没有 token：`mp_session` 会从 localStorage 自动恢复 —— 重开页面就算"有会话"，
 * 但那不是本轮获取（用户原话："在没有获取到的时候这个按钮也能按"）。
 * 判据：`realStatus` 变 'ready' 只可能来自三条**显式**路径（手动粘 token 读取 / 点「恢复」重读 /
 * 一键获取成功后的自动读取），挂载时没有任何自动读取 ⇒ watch 一次就够。
 * 不持久化（刷新即归零）；「重开页面续用同一 token」的既有行为不受影响——恢复入口照旧。
 */
const tokenAcquiredThisVisit = ref(false)
watch(realStatus, (v) => {
  if (v === 'ready') tokenAcquiredThisVisit.value = true
})

/** 已验证学校名单（登记表仅用于"判分口径是否实测过"的提示） */
const verifiedSchoolText = computed(() => {
  const list = VERIFIED_SCHOOLS.filter((s) => s.verified).map((s) => `「${s.schoolName}」（${s.schoolCode}）`)
  return list.length ? `已验证判分口径的学校：${list.join('、')}` : '目前还没有实测验证过的学校'
})

const manualToken = ref('')
const confirmClearOpen = ref(false)

// 版本提示只由顶端常驻的 `UpdateNotice` 负责（教程弹窗里那句重复的版本警告已按 2026-11-20 用户口径删掉）

// ---------- 首次启动教程（用户要求：第一次启动弹教程） ----------
// 键版本 v1 → v2（2026-10-31）：教程内容随 1.3.4 大改（小游戏入口、工作台迁 /app、取消停更公告）
// ⇒ 按惯例 bump 键版本让所有用户重看一次；以后教程内容大改也照此 bump，**不要**删键或改判定逻辑。
const GUIDE_KEY = 'totoro_guide_seen_v2'
const guideOpen = ref(false)
const closeGuide = () => {
  guideOpen.value = false
  try {
    localStorage.setItem(GUIDE_KEY, '1')
  } catch {
    /* 忽略隐私模式等写入失败 */
  }
}
/** 教程里的"立即获取 token"：关教程并直接开始一键获取 */
const doTokenScanAndCloseGuide = () => {
  closeGuide()
  void doTokenScan()
}

/**
 * 首次教程：**不再**与停更公告联动（2026-10-30 用户要求取消停更公告）。
 *
 * 历史（2026-10-29）：那时为了让停更公告先弹、教程后弹，教程被"推迟到公告关闭事件之后"；
 * 公告取消后这条联动必须一并去掉 —— 否则那个"已关闭"标志永远不会变成 true，
 * **首次教程就再也不弹了**（静默失效，正是本项目最怕的那类 bug）。
 */
const isRealSession = computed(() => Boolean(session.value?.token) && !session.value?.token?.startsWith('demo-'))
/** 跑步页当前用的是真实任务还是演示任务 */
/**
 * 🆕 2026-11-24（演示模式补齐）：演示态给「真实账号」卡一张**编好的档案**（学号带 `DEMO` 前缀）。
 *
 * ⚠️ 刻意**不写 `session`**：演示 token 若进了会话，别的链路（签到、提交、诊断）就会把它当登录态，
 *    "演示不影响真实链路"这条纪律就破了。这里只是给卡片一个 prop —— 传值，不落盘、不进报文。
 */
const profileMaskedForCard = computed(() => {
  if (!demoMode.value) return realProfileMasked.value
  const u = DEMO_SESSION.userInfo
  return {
    snCode: u.snCode,
    studentName: u.studentName,
    schoolName: u.schoolName,
    campusId: u.schoolCampusCode,
    className: '—',
  }
})

const usingRealTask = computed(() => Boolean(realTask.value))
const activeTask = computed(() => realTask.value ?? task.value)
const lineNames = computed(() => (activeTask.value?.runPointList ?? []).map((line) => line.pointName).join('、') || '—')

/** 线路按校区分组（与跑步页同一套纯函数；用本人校区名识别本校区簇） */
const routeGroups = computed(() =>
  groupRoutesByCampus(activeTask.value?.runPointList ?? [], realProfileMasked.value?.campusName),
)

/** 按既有规则决定是否弹教程（"每个浏览器只弹一次"的语义不变） */
const showGuideIfNeverSeen = () => {
  try {
    if (!localStorage.getItem(GUIDE_KEY)) guideOpen.value = true
  } catch {
    /* 忽略隐私模式等读取失败 */
  }
}

/** 挂载后稍等再判断是否弹教程（等首屏渲染完，避免遮罩闪烁） */
onMounted(() => {
  window.setTimeout(showGuideIfNeverSeen, 300)
  // 版本检测由 <UpdateNotice> 组件在挂载时发起（含「立即检测」）
})

/** 载入演示数据（按需功能：只在"没有真实数据、只想看界面"时用） */
const doEnableDemo = () => {
  enableDemo()
  showSnackbar('已载入演示数据（假数据，不发请求）。读取真实数据时会自动退出演示。', 'info')
}

/**
 * 🆕 2026-12-13（用户口径：演示态要有干净的退出方式）：
 * 只摘演示任务 / 线路 / 记录 / 预设，**真实 token、真实预设与真实记录一个不动**
 * （判据见 `composables/demo/state.ts` 的 `exitDemo()`）。
 */
const doExitDemo = () => {
  exitDemo()
  showSnackbar('已退出演示：演示任务、线路、记录与预设都摘掉了；你的真实数据没有被改动。', 'info')
}

/** 真实链路：用 token 建会话 → 读账号 + 任务 + 线路 + 开关（成功后自动退出演示） */
const doLoadReal = async () => {
  const token = manualToken.value.trim()
  if (token) {
    session.value = {
      token,
      baseUrl: session.value?.baseUrl ?? DEMO_SESSION.baseUrl,
      userInfo: session.value?.userInfo,
    }
  }
  const ok = await loadRealData()
  if (ok) {
    // loadRealData() 内部已 applyToRunner()（定选线 + 退出演示 + 触发摄像头杆开关读取），此处不再重复注入
    const t = realTask.value!
    showSnackbar(`真实数据已读取：${t.paperName}（${t.runPointList?.length ?? 0} 条线路）`, 'success')
  } else {
    showSnackbar(realError.value || '读取失败', 'error')
  }
}

const doLogout = () => {
  // ⚠️ 2026-09-18 审计 S1：改用 `logoutAndClearSession()` —— 之前只 `logout()`（清会话），
  //    缓存里那份完整 token 还留在本机，点「恢复」就能一键登回去。
  logoutAndClearSession()
  tokenAcquiredThisVisit.value = false
  showSnackbar('已退出登录（本机 token 与缓存已一并清除）', 'info')
}

/** 恢复"上次读取的任务"（刷新后默认不自动恢复，这是显式入口） */
const doRestoreCached = () => {
  // 从本机缓存恢复任务也属于「读取数据」⇒ 云式提示（1.1.9 需求①）
  // 2026-09-18：恢复 = **拿本机 token 重新读取一遍**（账号/任务/线路/开关全部刷新，并沿用上次选线）
  if (restoreCachedTask()) showSnackbar('正在用本机 token 重新读取…', 'info')
  else showSnackbar(realError.value || '本机没有可用 token：请先点「一键获取 token」', 'warning')
}

/** 一键清空本机数据（会话 + 任务缓存 + 记录） */
const doClearAll = () => {
  clearAllLocalData()
  manualToken.value = ''
  tokenAcquiredThisVisit.value = false
  confirmClearOpen.value = false
  showSnackbar('已清空本机数据：会话 / 任务缓存 / 本机记录（服务端成绩不受影响）', 'info')
}

// ---------- 一键获取 token（扫 PC 微信小程序进程内存 → 服务端验活 → 自动写入会话） ----------
const tokenScanState = reactive({ running: false, phase: 'idle' as 'idle' | 'scanning' | 'validating' | 'ready' | 'error', message: '', masked: '' })
let scanTimer: ReturnType<typeof setInterval> | null = null
/**
 * ⚠️ 2026-09-20 审计修复：
 *  · `scanDisposed`：`clearInterval` 只挡"还没跑的那几轮"，**挡不住已经进入 await 的那一次回调** ——
 *    原先用户点完「一键获取 token」就切页离开时，在途回调仍会写组件状态，**还会 `await doLoadReal()`
 *    替他建会话并读取真实数据**（若此时正在真实提交，还会并发）。
 *  · `scanFailures`：轮询里原先是**完全空的 catch**（项目 R8 纪律要求 catch 必须留痕，但那条规则只扫 `.ts`、`.vue` 漏网）
 *    ⇒ 本地端点持续失败时界面永远停在"正在扫描…"，只能干等 70 秒超时。
 */
let scanDisposed = false
let scanFailures = 0
const stopScanPolling = () => {
  if (scanTimer !== null) {
    clearInterval(scanTimer)
    scanTimer = null
  }
}
onUnmounted(() => {
  scanDisposed = true
  stopScanPolling()
})

/** 本次扫描的落定句柄（`doTokenScan` 用；见它的返回值说明） */
let finishScan: ((ok: boolean) => void) | null = null

/** 叫一次落定并清掉句柄（幂等：只有第一次生效，之后重复调用都忽略） */
const settleTokenScan = (ok: boolean) => {
  const done = finishScan
  finishScan = null
  done?.(ok)
}

/**
 * 「一键获取 token」的真实链路。
 *
 * 返回值（2026-12-10 起）：**`Promise<boolean>`** —— `true` = 拿到 token 并已写入会话，`false` = 失败 / 超时 / 启动异常。
 * 为什么要能"等"：玻璃动作按钮（`GlassActionButton`）的 pending 挂在它返回的 promise 上，整屏那道 sweep 也要在这之后才播。
 * 为什么不 reject：本函数还有别的调用点（教程里那颗按钮），布尔更好收口；需要"失败即拒绝"的地方由 UI 层翻（见 `HomeTokenCard`）。
 */
const doTokenScan = async (): Promise<boolean> => {
  if (tokenScanState.running) return false
  tokenScanState.running = true
  tokenScanState.phase = 'scanning'
  tokenScanState.message = '正在启动扫描器…'
  /** 本次扫描的落定句柄：每个终态分支（ready / error / 超时 / 连续失败 / 启动异常）都要叫一次 */
  const settled = new Promise<boolean>((resolve) => {
    finishScan = resolve
  })
  // 云式顶部提示：这是"读取数据"的入口，用户 2026-09-17 要求用云提示（点一下可关）
  showSnackbar('正在从微信小程序进程读取登录凭据…', 'info')
  logInfo('token', '点击「一键获取 token」')
  try {
    const started = await $fetch<{ ok: boolean; nonce?: string; message?: string }>('/api/local/token-scan/start', {
      method: 'POST',
    })
    if (!started?.ok || !started.nonce) throw new Error(started?.message || '启动扫描失败')
    const nonce = started.nonce
    tokenScanState.message = started.message || '正在扫描微信小程序进程内存…'
    const startedAt = Date.now()

    /**
     * 🆕 2026-10-14（`ERROR.md` E80）：**把"取 token 失败"记进诊断时间线**。
     *
     * 为什么还要在客户端记一条：失败原因**本来**会落进服务端日志（`logs/`），但维护者第一眼看的是
     * **时间线**（`snapshot.json` 的 `timeline`）—— 26H2 那次报障里，"扫描器未回传结果"在时间线上
     * 完全没有痕迹，于是只能靠猜。这里补上一条 `cat:'token-scan'`，与日志里的那条互为印证。
     * ⚠️ 只上报**摘要文本**（走 `checkDiagEvent` 的 600 字符上限），完整原文在
     * 服务端日志与 `scanner/last-scan.log` 里，不往时间线里塞大段文本。
     */
    const reportScanFailure = (text: string, extra: Record<string, string | number | boolean> = {}) => {
      reportDiagEvent({
        id: newEventId(),
        at: new Date().toISOString(),
        level: 'error',
        cat: 'token-scan',
        text: `一键获取 token 失败：${text}`,
        data: { kind: 'token-scan', ...extra },
      })
    }

    stopScanPolling()
    scanFailures = 0
    scanTimer = setInterval(() => {
      void (async () => {
        // 卸载后立刻退出：不写组件状态、更不去建会话/读真实数据
        if (scanDisposed) return
        try {
          const st = await $fetch<{
            phase: 'idle' | 'scanning' | 'validating' | 'ready' | 'error'
            message?: string
            token?: string
            masked?: string
            fingerprint?: string
            candidates?: number
          }>(`/api/local/token-scan/status?nonce=${encodeURIComponent(nonce)}`)

          tokenScanState.phase = st.phase
          tokenScanState.message = st.message || ''

          if (st.phase === 'ready' && st.token) {
            stopScanPolling()
            tokenScanState.masked = st.masked || ''
            // 写入会话（只存本机 localStorage）；随后自动读取真实数据
            session.value = { token: st.token, baseUrl: session.value?.baseUrl ?? DEMO_SESSION.baseUrl, userInfo: session.value?.userInfo }
            tokenScanState.running = false
            settleTokenScan(true)
            logInfo('token', 'token 就绪，已写入会话', {
              masked: st.masked,
              fingerprint: st.fingerprint,
              candidates: st.candidates,
            })
            showSnackbar(`已获取 token（${st.masked}），正在读取真实数据…`, 'success')
            // 卸载后不再"替用户"建会话并读取真实数据（2026-09-20 审计修复）
            if (scanDisposed) return
            await doLoadReal()
          } else if (st.phase === 'error' || st.phase === 'idle') {
            stopScanPolling()
            tokenScanState.running = false
            settleTokenScan(false)
            logWarn('token', `取 token 失败：${st.message ?? ''}`, { phase: st.phase })
            /** 🆕 同时记进诊断时间线（见 `reportScanFailure` 的说明） */
            reportScanFailure(st.message || '（没有原因文本）', { phase: st.phase, where: 'status' })
            showSnackbar(st.message || '取 token 失败：请确认电脑版微信已登录小程序后重试', 'error')
          } else if (Date.now() - startedAt > 70_000) {
            stopScanPolling()
            tokenScanState.phase = 'error'
            tokenScanState.message = '扫描超时：请确认电脑版微信已打开并登录小程序，然后重试'
            tokenScanState.running = false
            settleTokenScan(false)
            logWarn('token', '取 token 超时（70 秒）')
            /** 🆕 超时也记进时间线（它同样是"一次没成功的复现"） */
            reportScanFailure(tokenScanState.message, { phase: 'error', where: 'timeout' })
            showSnackbar(tokenScanState.message, 'error')
          }
        } catch (err) {
          /**
           * ⚠️ 2026-09-20 审计修复：原先这里是**完全空的 catch**（吞掉端点失败）⇒ 界面永远停在"正在扫描…"。
           * 现在：① 留痕（日志）；② 连续失败 5 次就停下并给用户可操作提示（而不是干等 70 秒超时）。
           */
          scanFailures += 1
          logWarn('token', '轮询扫描状态失败（本机端点）', {
            failures: scanFailures,
            message: err instanceof Error ? err.message : String(err),
          })
          if (scanFailures >= 5) {
            stopScanPolling()
            tokenScanState.phase = 'error'
            tokenScanState.message = '读取扫描状态失败（本机端点连续 5 次无响应）——请重试，或改用「抓包粘贴 token」路线'
            tokenScanState.running = false
            settleTokenScan(false)
            showSnackbar(tokenScanState.message, 'error')
          }
        }
      })()
    }, 1200)
  } catch (err) {
    tokenScanState.phase = 'error'
    tokenScanState.message = err instanceof Error ? err.message : '启动扫描失败'
    tokenScanState.running = false
    settleTokenScan(false)
    logError('token', '启动扫描失败', { message: tokenScanState.message })
    showSnackbar(`取 token 失败：${tokenScanState.message}`, 'error')
  }
  return settled
}
</script>
