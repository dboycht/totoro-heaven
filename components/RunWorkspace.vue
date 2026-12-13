<template>
  <div>
    <RunGateNotice :gate-status="gateStatus" :is-logged-in="isLoggedIn" />

    <!--
      🆕 2026-09-29（用户口径第 1 条："启动时进行识别并提示"）：
      认出来了这是「服务端未下发线路」的任务（研究生院「研途健行」就是这一类）⇒ 主动提示一句该用哪个页。
      ⚠️ 两条纪律：
       ① 通用判据（`routeRequirementOf(task).kind === 'free'`），不是白名单 —— 任何学校只要任务没下发线路
          都走这一套；文案里报的是实际读到的任务名/学校，不写死"研途健行"三个字。
       ② 只在"站错页"时提示：人已经在 `/runs/ytu` 上就不必再说"去 /runs/ytu"（那是噪音）；
          在阳光跑页提示时顺便给一键切过去的入口（点它即可，不用自己找小标签）。
    -->
    <v-alert v-if="routeIsFree && activeTask && !isYtuTab" type="info" variant="tonal" density="comfortable" class="mb-3">
      <div class="font-weight-bold">
        <v-icon class="mr-1" size="18">mdi-run-fast</v-icon>认出来了：这是「未下发线路」的任务（{{ ytuTaskLabel }}）—— 建议用「研途健行」页
      </div>
      <div class="text-body-2 mt-1">
        本任务「服务端未下发线路」（任务的线路列表为空）⇒ 没有服务端线路可选，轨迹用<b>你自己画的路径</b>生成。
        「跑步 → <b>研途健行</b>」那一页就是为此准备的：<b>跑多长 / 绕几圈 / 什么配速</b>在那里统一设置与规定。
        本页（阳光跑）也能跑，但设置项不在这一页。
      </div>
      <div class="mt-2">
        <v-btn size="small" color="primary" variant="flat" prepend-icon="mdi-run-fast" to="/runs/ytu">
          切到「研途健行」页
        </v-btn>
      </div>
    </v-alert>
    <!-- 已经在正确的页上：确认一句"识别到了"，并说明这一页与阳光跑的关系（用户要求"识别并提示"） -->
    <v-alert v-else-if="routeIsFree && activeTask && isYtuTab" type="success" variant="tonal" density="compact" class="mb-3">
      <div class="font-weight-bold">
        <v-icon class="mr-1" size="18">mdi-check-circle-outline</v-icon>已识别为「研途健行」类任务（{{ ytuTaskLabel }}）
      </div>
      <div class="text-body-2 mt-1">
        本任务服务端未下发线路 ⇒ 这里用<b>你画的路径</b>生成轨迹；提交口径与阳光跑<b>完全相同</b>
        （带任务号、不带线路标识）。设置项在右侧「路径与配速设置」。
      </div>
    </v-alert>
    <!-- 走到"研途健行"页、但当前任务其实有官方线路 ⇒ 如实说明这一页不适用（不骗人、也不硬拦） -->
    <v-alert v-if="isYtuTab && activeTask && !routeIsFree" type="warning" variant="tonal" density="compact" class="mb-3">
      当前任务<b>下发了官方线路</b>（{{ routeReq.lineCount }} 条）—— 「研途健行」页是给「未下发线路」的任务用的。
      这个任务请回「<b>阳光跑</b>」页，按你在「跑道编辑」里描好的跑道跑。
    </v-alert>

    <!--
      🆕 2026-09-22（真实用户实测）：**任务是从本机缓存恢复来的** ⇒ 顶部如实说明 + 一键「重新读取」。
      为什么必须说清：用户刷完页面看到"请先读取真实账号和任务"会以为程序坏了（他反复撞上）；
      而"恢复"只能拿到缓存里的东西 —— **开跑开关与摄像头杆不在缓存里**，所以真实提交前必须再读一次
      （本地模拟不受影响，现在就能点「开始跑步」）。
    -->
    <v-alert v-if="restoredAt" type="info" variant="tonal" density="comfortable" class="mb-3">
      <div class="font-weight-bold">
        <v-icon class="mr-1" size="18">mdi-history</v-icon>{{ restoredNotice }}
      </div>
      <div class="text-body-2 mt-1">
        刷新后内存里没有任务，已用<b>本机缓存</b>自动恢复（含上次选中的线路），<b>没有联网</b>。
        ⚠️ <b>开跑开关（人脸 / 随机抽查）与摄像头杆不在缓存里</b>—— 要<b>真实提交</b>请先点「重新读取」把它们读回来；
        只做<b>本地模拟</b>（开始跑步 → 看自检表与报文预览）现在就能用。
      </div>
      <div class="d-flex flex-wrap ga-2 mt-2">
        <v-btn size="small" color="primary" variant="flat" prepend-icon="mdi-refresh" :disabled="submitInFlight" @click="doRestoreCached">
          {{ cacheHasToken ? '重新读取（刷新开跑开关）' : '重新读取（需先在「工作台」取 token）' }}
        </v-btn>
        <span v-if="cacheTokenMask" class="text-caption align-self-center">
          已保存 token <code>{{ cacheTokenMask }}</code>
        </span>
      </div>
    </v-alert>

    <!--
      🆕 2026-10-08（用户要求，防 kill 的第二个边界）：本次提交的状态区（常驻在页面顶部）。

      ⚠️ 为什么放在这里而不是结算卡里（本轮浏览器探针抓到的真缺口）：
      结算卡那一整块是 `v-if="run.status !== 'idle'"` —— 而续跑时用户并没有在本次会话里跑过模拟
      （run.status 是 idle）⇒ 放在那里的「停止本次提交」与结论永远渲染不出来：
      用户点了「继续这笔提交」之后既看不到能不能停、跑完了也看不到结论。
      所以这一块必须与跑步状态无关，只跟着"提交在途 / 刚出结论"走。

      条件读法：① 提交在途（submitInFlight）；或 ② 刚出结论且本次会话没有结算卡可承接
      （run.status !== 'finished'）—— 正常流程走 ② 时结算卡已经把结论显示出来了，这里就不重复。
    -->
    <v-alert
      v-if="submitInFlight || ((phase === 'done' || phase === 'error') && run.status !== 'finished')"
      :type="submitInFlight ? 'info' : phase === 'done' ? 'success' : 'error'"
      variant="tonal"
      density="comfortable"
      class="mb-3"
    >
      <div class="font-weight-bold">
        <v-icon class="mr-1" size="18">{{ submitInFlight ? 'mdi-cloud-upload-outline' : phase === 'done' ? 'mdi-check-circle-outline' : 'mdi-alert-circle-outline' }}</v-icon>
        本次提交{{ submitInFlight ? '正在进行' : '已结束' }}（服务端作业）
      </div>
      <div class="text-body-2 mt-1">{{ phaseMessage }}</div>
      <div v-if="submitInFlight" class="text-caption text-warning mt-1">
        进度同时打在<b>服务端终端</b>上。建议<b>让本页保持在前台</b>（不要另开新标签页覆盖它）；
        即使本页被关掉，等待与提交也仍由服务端继续。
      </div>
      <!--
        🆕 2026-10-08（用户要求）：中途叫停。
        此前只能靠「清空本机数据」，而那只停界面展示、作业仍在服务端跑（会照样提交）。
        ⚠️ 服务端只在"还没发出任何写请求"的阶段允许叫停（waiting / suspended）；
        一旦进入提交阶段会明确拒绝并说明原因 —— 那时打断只会留下"成绩在、轨迹没发"的半成品（E71）。
      -->
      <v-btn
        v-if="submitInFlight"
        size="small"
        color="warning"
        variant="flat"
        class="mt-2"
        prepend-icon="mdi-stop-circle-outline"
        :loading="abortLoading"
        :disabled="abortLoading"
        @click="onAbortSubmit"
      >
        停止本次提交（还没发出成绩时有效）
      </v-btn>
    </v-alert>

    <!--
      🆕 2026-10-08（用户要求，"防 kill"的第二个边界）：上次有一笔提交没跑完。
      背景：防 kill 重构把"真实等待 + 两次写"搬到了服务端（浏览器关掉不影响），
      但关掉整个 EXE 进程作业照样会死 —— 那笔就白等了。现在在途作业会以非敏感元数据落盘，
      重启后由服务端读回来、进入 suspended，由用户点「继续这笔提交」才发（绝不自动发写请求）。
      🔒 落盘不含 token / 轨迹点 / 学号；那三样由浏览器在恢复时补交（见 utils/mp/runResume.ts）。
      ⚠️ 恢复得太晚会作废而不是硬发（判据在服务端 decideResume()：超出任务允许的时长区间就不提交）。
    -->
    <v-alert v-if="suspendedJob" type="info" variant="tonal" density="comfortable" class="mb-3">
      <div class="font-weight-bold">
        <v-icon class="mr-1" size="18">mdi-progress-clock</v-icon>上次有一笔提交没跑完（被关掉了）
      </div>
      <div class="text-body-2 mt-1">{{ suspendedJob.summary }}</div>
      <div class="d-flex flex-wrap ga-2 mt-2 align-center">
        <v-btn
          size="small"
          color="primary"
          variant="flat"
          prepend-icon="mdi-play-circle-outline"
          :loading="resumeLoading"
          :disabled="resumeLoading || abortLoading || submitInFlight"
          @click="onResumeSubmit"
        >
          继续这笔提交
        </v-btn>
        <v-btn
          size="small"
          color="grey-darken-2"
          variant="text"
          prepend-icon="mdi-cancel"
          :loading="abortLoading"
          :disabled="resumeLoading || abortLoading || submitInFlight"
          @click="onDiscardSubmit"
        >
          作废这笔
        </v-btn>
        <span class="text-caption align-self-center">
          只在你点的时候发一次（不自动重试）；点「作废」则不会向服务端发送任何成绩
        </span>
      </div>
    </v-alert>

    <!--
      🆕 2026-10-07（实测事故；用户问"能不能补发"）：有一笔成绩的轨迹没交上。
      现场：sunRunExercises 提交成功（耗时 13.8 s），紧随其后的 sunRunExercisesDetail
      一个请求都没发 —— 切标签页后 Edge 冻结/丢弃了页面，成绩响应刚回来、还没走到"发明细"，
      JS 上下文就没了 ⇒ 云端成绩有效、却没有轨迹（与 E33 同族）。
      欠账在"成绩成功"那一刻就已落盘（含轨迹点本体 ⇒ 能逐点重现），所以这里能补交。
      ⚠️ 纪律：用户点一次发一次 —— 不自动重试、不设定时器、不批量。
    -->
    <v-alert v-if="pendingDetail" type="warning" variant="tonal" density="comfortable" class="mb-3">
      <div class="font-weight-bold">
        <v-icon class="mr-1" size="18">mdi-map-marker-question-outline</v-icon>有一笔成绩的轨迹还没交上
      </div>
      <div class="text-body-2 mt-1">{{ pendingDetailText }}</div>
      <div class="d-flex flex-wrap ga-2 mt-2 align-center">
        <v-btn
          size="small"
          color="warning"
          variant="flat"
          prepend-icon="mdi-cloud-upload-outline"
          :loading="resendLoading"
          :disabled="resendLoading || submitInFlight"
          @click="onResendDetail"
        >
          补交轨迹
        </v-btn>
        <span class="text-caption align-self-center">点一次发一次（不自动重试）；交上后这条提示会自己消失</span>
      </div>
    </v-alert>

    <!--
      🆕 2026-09-24（pre3 连带修复）："重新读取该线路的开关"入口放在最上面（常驻）——
      原先它在"已阻止真实提交"那张卡里，而 pre3 放宽后 `allow` 恒为 true ⇒ 那张卡不再出现，
      用户就没有任何入口重查摄像头杆了（他现场正是"开关读不到又没法重试"）；
      而且那张卡在结果卡里（结算过才渲染）⇒ 还没跑过时也看不到它。
      现在：只要这次判定命中了 `camera_unknown`（未读 / 换线路后没重查），这个入口就在最显眼处。
    -->
    <div v-if="cameraFlagNeedsRetry" class="mb-3 d-flex align-center flex-wrap ga-2">
      <v-btn size="small" variant="tonal" prepend-icon="mdi-refresh" @click="retryCameraFlag()">
        重新读取该线路的开关
      </v-btn>
      <span class="text-caption text-warning">当前线路的「摄像头杆」开关还没读到 —— 点左边重查（只读，不写数据）</span>
      <span v-if="cameraFlagError" class="text-caption text-warning">{{ cameraFlagError }}</span>
    </div>

    <GlassCardPanel>
    <v-card class="mb-4" variant="tonal">
      <v-card-text class="d-flex align-center flex-wrap ga-3 py-2">
        <v-chip :color="realReady ? 'success' : demoMode ? 'accent' : 'warning'" size="small" variant="tonal">
          <v-icon start size="14">{{ realReady ? 'mdi-database-check-outline' : 'mdi-alert-outline' }}</v-icon>
          {{ realReady ? `真实任务：${activeTask?.paperName ?? ''}` : '未读取真实数据' }}
        </v-chip>
        <v-chip v-if="demoMode" color="accent" size="small" variant="tonal">
          <v-icon start size="14">mdi-flask-outline</v-icon>
          演示数据（不发任何请求）
        </v-chip>
        <v-spacer />
        <!-- 演示是「按需功能」：只在没有真实任务时提供一个入口，不再作为顶层模式 -->
        <v-btn v-if="!realReady" size="small" variant="text" prepend-icon="mdi-flask-outline" @click="doEnableDemo">
          载入演示数据
        </v-btn>
        <span v-if="realReady" class="text-caption text-medium-emphasis">
          学校：{{ realProfile?.schoolName ?? '—' }}（{{ realProfile?.schoolCode ?? '—' }}）
        </span>
      </v-card-text>
    </v-card>
    </GlassCardPanel>

    <!--
      ═══════════════════════════════════════════════════════════════════════════
      🧱 第一块：开跑前（左右两栏，保持 8:4 的原比例）
         · 左栏（上→下）＝ ① 跑步信息（RunMetricsCard）② 跑圈设置（每轮换圈，二态开关）③ 跑步 GPS 抖动
         · 右栏 ＝ 开跑设置（线路 / 预设 / 模拟倍速 / 配速策略 / 开始（或真实路径"结算"）+ 原有提示卡）
      布局调整见 2026-11-03 用户要求："三大块上下块状结构；第一块分左右两侧，左侧三区域，右侧保持原版"。
      🆕 2026-11-04 流程口径（用户）：普通预设「选择预设 → 调配参数 → 模拟 → 检验 → 真实提交」；
      真实路径（历史备注里写过「真实路径【测试】」，2026-11-20 用户要求删掉该标注）「选择路径 → 检验 → 提交」
      （不模拟：轨迹原样、里程原样、配速/用时取归档真实记录，读不出才按配速重算）。
      ═══════════════════════════════════════════════════════════════════════════
    -->
    <v-row>
      <v-col cols="12" md="8">
        <GlassCardPanel :fill="false">
        <RunMetricsCard
          :active-task="activeTask"
          :run="run"
          :status-text="statusText"
          :status-color="statusColor"
          :pace-text="paceText"
          :fit-class="fitClass"
          :progress="progress"
        />
        </GlassCardPanel>

        <!--
          ② 跑圈设置（每轮换圈）：二态开关决定是否开启。
          · 关（默认）＝ 旧口径：第 1 圈贴预设车道线，第 2 圈起整圈恒定在预设道次 + 每圈小幅随机漂移；
          · 开 ＝ 生成一张"圈数（时间）× 道次"的换圈图，可拖动控制点；改完图重跑「开始跑步」。
          ⚠️ 开关状态就是 `lanePlan !== null`（没有新造一份状态，避免两处口径分叉）。
          ⚠️ 只有"内外双圈"的预设才有这一块；真实路径 / 折线路径没有"道"，显示"不适用"。
        -->
        <GlassCardPanel :fill="false">
        <v-card v-if="lanePlanSupports" class="mt-3">
          <v-card-title class="text-subtitle-1 d-flex flex-wrap align-center ga-2">
            <v-icon color="primary">mdi-layers-triple-outline</v-icon>
            跑圈设置（每轮换圈）
            <v-chip size="x-small" variant="tonal" color="primary">原胚跑道 → 模拟跑道 → 最终路径</v-chip>
            <v-chip v-if="lanePlan" size="x-small" variant="tonal" color="success">
              {{ lanePlanLaps }} 圈 · 起始第 {{ lanePlanBaseLane }} 道
            </v-chip>
            <v-spacer />
            <!--
              二态滑块（用户要求的"开关"）：开 ⇒ 生成初始换圈图；关 ⇒ 回到旧口径。
              🆕 2026-12-13（用户指着这颗问"这个上面还有个开关"）：玻璃档要走上游 `GlassSwitch`；
              `inset` 只透给非玻璃档的 `v-switch`，浅色/深色观感与改造前一致。
            -->
            <GlassSwitch
              v-model="lanePlanEnabled"
              label="开启换圈"
              :disabled="isBusy || !lanePlanLapM"
              inset
              class="flex-grow-0"
            />
          </v-card-title>
          <v-card-text>
            <v-alert type="warning" variant="tonal" density="compact" class="mb-2">
              换道轨迹尚未经真实账号提交验证：正式跑之前请先在本地模拟里确认轨迹正常（服务端是否认可由服务端判定）。
            </v-alert>
            <v-alert v-if="!lanePlanLapM" type="info" variant="tonal" density="compact" class="mb-2">
              这条预设还量不出一圈多长（几何不完整）⇒ 换圈设置暂时用不了。先去「跑道编辑」把内外圈描好并保存。
            </v-alert>

            <!-- 关：说明现在按什么跑（不制造"我开了但没生效"的错觉） -->
            <template v-if="!lanePlanEnabled">
              <div class="text-body-2 mb-1">
                这次按 <b>{{ lanePlanLaps }}</b> 圈跑（{{ lanePlanTargetKm.toFixed(2) }} km ÷ 一圈约
                <b>{{ Math.round(lanePlanLapM) }} m</b>，向上取整）· 一圈约
                <b>{{ Math.round(lanePlanLapSeconds) }} 秒</b>（按当前配速）。
              </div>
              <div class="text-caption text-medium-emphasis">
                换圈<b>未开启</b>：跑图沿用旧口径（<b>整圈恒定在第 {{ lanePlanBaseLane || '—' }} 道</b> + 每圈小幅随机漂移）。
                打开右上角的开关会以预设道次为起点生成一张换圈图 —— 之后你可以拖动圆点改成自己想跑的走法。
              </div>
            </template>

            <!-- 开：换圈图 + 校验 + 重新模拟 -->
            <template v-else>
              <div class="d-flex flex-wrap align-center ga-2 mb-2">
                <v-btn size="small" variant="tonal" prepend-icon="mdi-shuffle-variant" :disabled="isBusy" @click="generateLanePlan">
                  重新生成初始版本
                </v-btn>
                <span class="text-caption text-medium-emphasis">
                  这次按 <b>{{ lanePlanLaps }}</b> 圈 · 一圈约 <b>{{ Math.round(lanePlanLapSeconds) }} 秒</b> · 起始第
                  {{ lanePlanBaseLane }} 道
                </span>
              </div>
              <LaneProfileChart
                :points="lanePlanPoints"
                :laps="lanePlanLaps"
                :lane-count="lanePlanLaneCount"
                :lap-seconds="lanePlanLapSeconds"
                :disabled="isBusy"
                @update:points="onLanePlanUpdate"
              />
              <div class="text-body-2 mt-1">这次每圈：<b>{{ lanePlanText || '（还没设）' }}</b></div>
              <div class="text-caption text-medium-emphasis mt-1">
                换道平滑：剖面里的斜变会摊到约 <b>18 m</b> 的距离上（不会瞬移）；开启换圈即<b>取代</b>旧的"每圈随机漂移"。
                改完图后重跑「{{ isRealPathRun ? '结算（真实路径）' : '开始跑步' }}」即按新图生成。
              </div>
              <v-alert v-if="!lanePlanCheck.ok" type="warning" variant="tonal" density="compact" class="mt-2">
                <div v-for="(p, i) in lanePlanCheck.problems" :key="`lp-${i}`">{{ p }}</div>
              </v-alert>
            </template>
          </v-card-text>
        </v-card>
        <!-- 真实路径 / 折线路径：没有"道"可言 ⇒ 如实说明这一块为什么不出现 -->
        <v-card v-else class="mt-3">
          <v-card-title class="text-subtitle-1 d-flex align-center ga-2">
            <v-icon color="medium-emphasis">mdi-layers-off-outline</v-icon>
            跑圈设置（每轮换圈）
            <v-chip size="x-small" variant="tonal">不适用</v-chip>
          </v-card-title>
          <v-card-text class="text-caption text-medium-emphasis">
            <template v-if="isRealPathRun">
              真实路径流程：<b>选择路径 → 尾部修剪 → 重采样 → 检验 → 提交</b>
              <v-icon size="14" class="ml-1">mdi-information-outline</v-icon>
              <v-tooltip activator="parent" location="top" max-width="460">
                尾部修剪：裁掉末尾一段（余量里随机裁 10%~95%，裁完仍 ≥ 要求 × (1 + 0.3%~4%)，起点保留）。<br>
                重采样：按约 3.4 m 一点重新取点（逐段 ±30%、偶发 0~2 处断点），新点落在原来那条线上。<br>
                两步每次载入重抽；里程与配速都按重采样后的点列算。
              </v-tooltip>
            </template>
            <template v-else>
              这次选的预设没有"内外双圈"（折线路径等）⇒ 没有道次可换，<b>不参与换圈</b>。
              轨迹直接按这条几何生成（对应流程里的"最终路径"）。
            </template>
          </v-card-text>
        </v-card>
        </GlassCardPanel>

        <!--
          ③ 跑步 GPS 抖动：与换圈互相独立（无论开不开换圈都要用到），所以单独成块。
          🆕 2026-11-04：真实路径不重新生成轨迹 ⇒ 抖动度对它不适用（如实说明，不显示滑杆）。
        -->
        <GlassCardPanel :fill="false">
        <v-card class="mt-3">
          <v-card-title class="text-subtitle-1 d-flex align-center ga-2">
            <v-icon color="secondary">mdi-signal-variant</v-icon>
            跑步 GPS 抖动
            <v-chip v-if="isRealPathRun" size="x-small" variant="tonal">不适用</v-chip>
            <v-spacer />
            <v-btn v-if="!isRealPathRun" size="x-small" variant="text" :disabled="isBusy" @click="jitterModel = clampJitterSigmaM(DEFAULT_JITTER_SIGMA_M)">恢复默认 {{ DEFAULT_JITTER_SIGMA_M.toFixed(1) }}</v-btn>
          </v-card-title>
          <v-card-text>
            <div v-if="isRealPathRun" class="text-caption text-medium-emphasis">
              真实路径不重新生成轨迹 ⇒ 抖动度不适用（原始数据自带真实 GPS 的样子）。
            </div>
            <template v-else>
              <div class="d-flex align-center flex-wrap ga-3">
                <span class="text-body-2">抖动度</span>
                <GlassSlider
                  v-model="jitterModel"
                  :min="JITTER_SIGMA_MIN_M"
                  :max="JITTER_SIGMA_MAX_M"
                  :step="JITTER_SIGMA_STEP_M"
                  :disabled="isBusy"
                />
                <v-chip size="small" variant="tonal" color="secondary">σ = {{ jitterModel.toFixed(1) }} m</v-chip>
              </div>
              <div class="text-caption text-medium-emphasis mt-1">
                0 = 完全平滑（不像真机）；0.2 = 默认（更贴线）；0.6 = 旧版默认；2.0 = 明显漂。它只改<b>逐点高频噪声</b>，不改车道与里程算法。
              </div>
            </template>
          </v-card-text>
        </v-card>
        </GlassCardPanel>

        <!--
          🆕 2026-11-30（用户口径「配速曲线」）：全程速度轮廓（低频）与随机抖动（高频）。
          两者都只改「点怎么分布」：总里程、平均配速、时长、拟合度一个字都不变。
        -->
        <GlassCardPanel :fill="false">
        <v-card class="mt-3">
          <v-card-title class="text-subtitle-1 d-flex align-center ga-2">
            <v-icon color="secondary">mdi-chart-timeline-variant</v-icon>
            配速曲线
            <v-chip v-if="isRealPathRun" size="x-small" variant="tonal">不适用</v-chip>
            <v-spacer />
            <v-btn
              v-if="!isRealPathRun"
              size="x-small"
              variant="text"
              :disabled="isBusy"
              @click="restorePaceCurveDefaults"
            >
              恢复默认
            </v-btn>
          </v-card-title>
          <v-card-text>
            <!--
              2026-12-10（用户口径）：形状选择改用玻璃下拉（`GlassSelect`，台账 #8）。
              ⚠️ 上游这个控件没有 `append-item` 插槽 ⇒ 原来塞在列表底部的那句说明，改到控件下方常显
              （反而更好：不用展开就能读到当前形状的含义）。
            -->
            <GlassSelect
              :model-value="paceCurveModel"
              :items="paceCurveItems"
              label="全程形状"
              density="comfortable"
              :disabled="isBusy"
              class="mb-1"
              @update:model-value="onPickPaceCurve"
            />
            <div v-if="paceCurveNote" class="text-caption text-medium-emphasis mb-1">{{ paceCurveNote }}</div>
            <div class="text-caption text-medium-emphasis mb-3">
              匀速 / 慢启动 / 休闲典型（慢启动 + 末段微降）/ 负分割（后程快）/ 正分割（后程掉速）/ 中段加速，
              全是平滑过渡（不在某一点突然切换）。曲线<b>归一化到均值为 1</b>，只改中途快慢，不改总时长与平均配速。
            </div>

            <!-- 🆕 2026-11-30（用户口径「配速曲线可视化」）：图形只画、不算（数据在 utils/mp/paceCurveChart.ts） -->
            <PaceCurveChart
              v-if="!isRealPathRun"
              :base-sec-per-km="Number(run.paceSecPerKm) || 0"
              :curve="paceCurve"
              :depth="paceCurveDepth"
              :jitter="speedJitter"
              :rho="speedRho"
              class="mb-3"
            />

            <div class="d-flex align-center flex-wrap ga-3 mb-1">
              <span class="text-body-2">曲线幅度</span>
              <GlassSlider
                v-model="paceCurveDepthModel"
                :min="PACE_CURVE_DEPTH_MIN"
                :max="PACE_CURVE_DEPTH_MAX"
                :step="PACE_CURVE_DEPTH_STEP"
                :disabled="isBusy || paceCurve === 'flat'"
              />
              <v-chip size="small" variant="tonal" color="secondary">±{{ Math.round(paceCurveDepthModel * 100) }}%</v-chip>
            </div>
            <div class="text-caption text-medium-emphasis mb-3">
              形状最多偏离平均配速多少（0.15 = ±15%，默认 {{ Math.round(PACE_CURVE_DEPTH_DEFAULT * 100) }}%）。
              <span v-if="paceCurve === 'flat'">选了「匀速」⇒ 形状恒为 1，这个滑杆不生效。</span>
            </div>

            <div class="d-flex align-center flex-wrap ga-3 mb-1">
              <span class="text-body-2">随机抖动</span>
              <GlassSlider
                v-model="speedJitterModel"
                :min="SPEED_JITTER_MIN"
                :max="SPEED_JITTER_MAX"
                :step="SPEED_JITTER_STEP"
                :disabled="isBusy"
              />
              <v-chip size="small" variant="tonal" color="secondary">σ = {{ Math.round(speedJitterModel * 100) }}%</v-chip>
            </div>
            <div class="d-flex align-center flex-wrap ga-3 mb-1">
              <span class="text-body-2">慢漂程度</span>
              <GlassSlider
                v-model="speedRhoModel"
                :min="SPEED_RHO_MIN"
                :max="SPEED_RHO_MAX"
                :step="SPEED_RHO_STEP"
                :disabled="isBusy || speedJitter === 0"
              />
              <v-chip size="small" variant="tonal" color="secondary">ρ = {{ speedRhoModel.toFixed(2) }}</v-chip>
            </div>
            <div class="text-caption text-medium-emphasis">
              抖动 = 每一秒快慢之间的随机起伏（默认 {{ Math.round(SPEED_JITTER_DEFAULT * 100) }}%）；慢漂越大，
              起伏越像"一段时间慢慢快起来再慢慢慢下去"（默认 ρ={{ SPEED_RHO_DEFAULT.toFixed(2) }}）。两者都不改总里程与平均配速。
            </div>
            <!-- ⚠️ σ 太小时逐点速度会过于恒定（真机 GPS 不会这样）—— 只提示，不拦 -->
            <v-alert v-if="speedJitter < 0.03" type="warning" variant="tonal" density="compact" class="mt-2">
              随机抖动只有 {{ Math.round(speedJitter * 100) }}%：本地生成的<b>逐点</b>速度会过于恒定，不像真机 GPS。
              图上因为做了平滑，看起来差别不大 —— 想更接近真机就把「随机抖动」调回 6%~10%。
            </v-alert>

            <v-alert v-if="isRealPathRun" type="info" variant="tonal" density="compact" class="mt-3">
              真实路径不重新生成轨迹、也不做进度模拟（选定即按归档点列结算）⇒
              曲线与抖动对这次提交<b>没有任何影响</b>：轨迹点、里程、时长都来自归档（时长可被滑杆上拖的值覆盖）。
            </v-alert>
          </v-card-text>
        </v-card>
        </GlassCardPanel>

        <!--
          🆕 2026-11-20（用户口径：页面上别堆注解，用户是用控件的）：
          原先这两段"讲道理"的卡挂在右栏按钮下面 —— 右栏被撑长、左栏空出一大块。
          现在收进左栏这张折叠面板（默认收起）：要读口径的人点开就有，不读的人眼前只有控件。
        -->
        <v-expansion-panels class="mt-3" variant="accordion">
          <v-expansion-panel title="这些数值是怎么来的（口径说明）">
            <v-expansion-panel-text>
              <div class="text-body-2 mb-3">
                位置推进用「模拟倍速」代替真实 GPS；轨迹、拟合度、里程/配速都是<b>真实算法</b>算出来的
                （{{ demoMode ? '演示 20m/点' : '真实 3m/点 ≈1Hz' }}）；
                里程会<b>略超</b>任务要求、配速<b>非整分钟</b>，拟合度含"GPS 精度下降期" → 数值不是整数（避免一眼假）。
              </div>
              <div class="text-body-2">
                <b>「模拟倍速 / 配速滑杆」不是最终结果</b> —— 它们只决定<b>本地如何生成这次的轨迹数据</b>
                （里程/时长/配速/拟合度都按任务约束算出来）。
                正确顺序是：<b>先点上面的按钮（「开始跑步」模拟 / 真实路径则「结算」）出数据</b> → 看下方自检表 → 再点「<b>真实提交</b>」。
                提交的数值就是自检表里那一组（提交前还会再按报备时长真实等待）。
              </div>
            </v-expansion-panel-text>
          </v-expansion-panel>
        </v-expansion-panels>
      </v-col>

      <v-col cols="12" md="4">
        <GlassCardPanel>
        <v-card height="100%">
          <v-card-title class="text-subtitle-1">开跑设置</v-card-title>
          <v-card-text>
            <!-- 当前跑法由 URL（分组内的小标签）决定：只做**说明**，切换用上方标签或顶部导航 -->
            <div class="d-flex align-center flex-wrap ga-2 mb-2">
              <v-icon size="small" color="primary">{{ runModeIcon }}</v-icon>
              <!-- ⚠️ 用 `text-no-wrap`：此前"当前模式：自由跑"在窄列里被拆成两行（"自由/跑"），很难看 -->
              <span class="text-body-2 font-weight-bold text-no-wrap">当前模式：{{ runModeLabel }}</span>
              <span class="text-caption text-medium-emphasis">（切换用上方标签）</span>
            </div>
            <!--
              🆕 2026-09-29（用户反馈："研途健行在右侧的设置界面还是阳光跑"）：
              「研途健行」页虽然跑法与阳光跑同一套（`runType=0`），但对用户来说是另一个模式，
              不能再把它显示成"阳光跑"。所以本页给一句它自己的说明（口径与阳光跑一致，不制造两套规则）。
              ⚠️ 这段注释与下面那条 v-alert 里都不许写 markdown 星号（会被复制进真实文案；守卫会拦）。
            -->
            <v-alert v-if="isYtuTab && routeIsFree" type="info" variant="tonal" density="compact" class="mb-2">
              本页是<b>阳光跑同一套跑法</b>（带任务号提交、计入成绩），只是<b>任务未下发线路</b> ⇒
              轨迹用你自己画的路径生成。下面「路径与配速设置」里的几项决定这一趟怎么跑。
            </v-alert>

            <!-- ⚠️ 自由跑的**提交口径**（2026-09-18 按厂商源码落地，**不能改**）：
                 厂商在自由跑时 `0==runType && (取线路)` 根本不执行 ⇒ paperId/lineId 都是空串、
                 不带任务号、也不需要打卡/自查那三项开关校验。
                 ⚠️ 但**本机生成轨迹仍要一条几何**（且只允许用你自己描的跑道，见 runner.start 的注释），
                 所以 2026-09-20 起自由跑**也能选线路** —— 选的只是"本地用哪条几何"，
                 **提交报文里依旧不带 lineId/paperId**（`buildScoreRequest` 的 freeRun 分支强制为空，
                 与此处的选择无关；有单测钉住这一点）。 -->
            <v-alert v-if="isFreeRun" type="info" variant="tonal" density="compact" class="mb-2">
              自由跑<b>不带任务号、不校验打卡开关、不计入阳光跑成绩</b>（与小程序一致）。
              下面选的线路<b>只决定本机用哪条几何生成轨迹</b>（仍然只允许用你自己描过的跑道），
              <b>不会</b>被写进提交报文 —— 提交时线路标识一律为空。
              跑到<b>你设的目标距离</b>或你点「结束并结算」即止。
            </v-alert>
            <!--
              🆕 2026-09-29（用户反馈"研途健行页还是阳光跑"的连带优化）：
              「研途健行」页里这个服务端线路下拉是多余的 —— 这类任务 `runPointList` 为空，
              这个下拉必然是"停用 + 没有任何可选项"，摆在最上面只会让人以为设置错了
              （用户实际看到的正是"右侧还是阳光跑那套"）。
              ⇒ 该页不渲染它，只保留下面那条"服务端未下发线路"的说明与「本机路径」下拉。
              ⚠️ 官方线路任务（`routeIsFree === false`）与自由跑页逐字不变。
            -->
            <!-- 2026-12-10（用户口径）：右栏这几个下拉换成玻璃下拉（`GlassSelect`，台账 #8）。
                 玻璃下拉没有"分组标题"，所以把 `toSelectItems` 里的分组项当作禁用项传下去（灰条，选不动）。 -->
            <GlassSelect
              v-if="!isYtuTab"
              :model-value="run.lineId"
              :items="lineSelectItems"
              :label="routeIsFree ? '线路（服务端未下发线路 —— 本任务不指定路线）' : isFreeRun ? '线路（只影响本地轨迹几何）' : '线路（按校区自动分组，本校区优先）'"
              density="comfortable"
              :disabled="isBusy || routeIsFree"
              class="mb-2"
              @update:model-value="onPickLine"
            />
            <!-- 🆕 2026-09-22（issue #12）：服务端**未下发线路**时把线路下拉停用，并改用下面的「本机路径」——
                 措辞只用客观事实（"未下发"），不写成"服务端不判路线"（我们无法证明服务端判定时怎么做）。 -->
            <div v-if="routeIsFree" class="text-caption text-medium-emphasis mb-2">
              本任务<b>服务端未下发线路</b>（不指定路线）⇒ <b>请选择你要用的本机路径</b>（下面的「本机路径」）；提交报文仍<b>不含线路信息</b>。
            </div>
            <!--
              🆕 2026-11-03（1.3.6）：「这个地点的预设」第二级下拉（用户原话："一个地点的预设只能创建一个…
              相关预设应该一个点位可以创建多个，然后在跑步选择路径的时候可以进行选择"）。
              · 选项 = 这个地点（`run.lineId`）下的全部预设，标题带形状读数（与「跑道编辑」/预览同源）；
              · 选中项按地点持久化（键 `mp_preset_choice_v1`）⇒ 刷新/重开程序都记得；
              · 判据本体是算法层的 `resolvePresetForLine()`，跑步引擎调的是同一个函数。
              🔴 它只决定本机几何：提交报文一个字都不变（`lineId` 仍是地点的厂商线路 id）。
            -->
            <GlassSelect
              v-if="!isYtuTab && presetItems.length"
              :model-value="presetPick"
              :items="presetSelectItems"
              label="预设（这个地点可以存多条）"
              density="comfortable"
              :disabled="isBusy"
              class="mb-1"
              @update:model-value="onPickPreset"
            />
            <div
              v-if="!isYtuTab && presetItems.length"
              class="text-caption text-medium-emphasis mb-2 d-flex flex-wrap align-center ga-2"
            >
              <span>
                这个地点有 <b>{{ presetItems.length }}</b> 条预设（新建 / 改名 / 删除在「跑道编辑」）。
              </span>
              <!-- 🆕 2026-11-21（用户要求）：真实路径池 ≥2 条时给「随机选一条」——省去在长列表里挑 -->
              <v-btn
                v-if="realPathPresetCount >= 2"
                size="x-small"
                variant="tonal"
                prepend-icon="mdi-shuffle-variant"
                class="flex-shrink-0"
                :disabled="isBusy"
                @click="pickRandomRealPathPreset"
              >
                随机选一条
                <!-- 🆕 2026-11-24（用户口径"按钮字太多，其备注使用悬停注释来展示"）：括号里的说明改成悬停注释 -->
                <v-tooltip activator="parent" location="top" max-width="360">
                  当前地点有 ≥2 条「真实路径」预设时才出现；从这些真实路径里均匀随机抽一条
                  （与手动选走下同一条持久化路径，刷新后仍是它）。
                </v-tooltip>
              </v-btn>
            </div>
            <div v-if="!isYtuTab && presetItems.length && presetPreferredUnavailable" class="text-caption text-warning mb-2">
              ⚠️ 你上次选的预设已不可用（可能被删除或几何不完整），已改用这个地点里另一条可用的预设。
            </div>
            <!--
              🆕 2026-09-22（用户批准）：「本机路径」下拉 —— 只在"服务端未下发线路"的任务里出现。
              选项 = 本机路线库里几何可用的条目；选择按任务记住（键 mp_free_route_choice_v1），刷新后还在。
              🆕 2026-09-23（pre3）：**一条可用几何都没有时也显示这个下拉**，里面放一条**可点占位项**
              「（还没有本机路径 · 点我去画一条）」⇒ 点了等价于下面那个「一键去画一条本机路径」按钮
              （用户原话："必定能选非法路径" ⇒ 我们要做到"**一定能选到东西**"）。
              🔴 它只影响本机几何：提交报文一个字都不变（lineId 仍空串、paperId 仍 taskId、路径点列仍按现口径）。
            -->
            <GlassSelect
              v-if="routeIsFree"
              :model-value="freeRoutePick"
              :items="freeRouteOptions"
              label="本机路径（本任务不指定路线）"
              density="comfortable"
              :disabled="isBusy"
              class="mb-1"
              @update:model-value="onPickFreeRoute"
            />
            <!-- ⚠️ 这里的说明只在"回退 / 上次那条已不可用"时出现（正常命中时上面那条警示里已经有"依据"那句了，别重复两遍） -->
            <div v-if="routeIsFree && freeRouteHasUsable && (freeRouteIsFallback || freeRouteChoice.preferredUnavailable)" class="mb-2">
              <span class="text-caption text-warning">⚠️ {{ freeRouteReason }}</span>
            </div>
            <!--
              🆕 2026-09-29（用户口径"老版本路径文件提示需要更新"）：本次实际要用的这条本机几何是老版本的
              ⇒ 如实提示 + 一键去重画（不自动迁移、不删任何数据；旧几何照样能用，照旧开跑）。
              ⚠️ 判据与「研途健行路径编辑器」同一个纯函数（`legacyFreePathUpdate`）。
            -->
            <v-alert v-if="routeIsFree && freeRouteLegacy.legacy" type="info" variant="tonal" density="compact" class="mb-2">
              <div class="font-weight-bold">老版本路径：建议重画一条（{{ freeRouteLegacy.detail }}）</div>
              <div class="text-body-2 mt-1">
                这条几何仍然能用（本次就照它生成轨迹），但它是旧版本保存的格式，拿不到新口径
                （起跑点是你标的第 1 个点、跑多长/绕几圈在下面统一设）。我们不会替你自动迁移，也不会删掉旧数据。
              </div>
              <v-btn size="x-small" variant="flat" color="primary" class="mt-2" prepend-icon="mdi-vector-curve" :to="freeRouteLegacyDrawHref">
                去「研途健行路径编辑器」重画
              </v-btn>
            </v-alert>
            <!--
              🆕 2026-09-23（pre3，用户要求"弄一个一键跳转按钮"）：
              · 本机没有可用几何 ⇒ 这是主按钮（最显眼）：一键跳到「研途健行路径编辑器」并自动进入"圈型"绘制模式；
              · 已经有可用几何 ⇒ 降级为次级入口（下拉默认已经选中一条可用的，不需要用户再点）。
            -->
            <div v-if="routeIsFree" class="mb-2">
              <v-btn
                :size="freeRouteHasUsable ? 'x-small' : 'small'"
                :color="freeRouteHasUsable ? undefined : 'primary'"
                :variant="freeRouteHasUsable ? 'text' : 'flat'"
                prepend-icon="mdi-vector-curve"
                :to="freePathDrawHref"
              >
                {{ freeRouteHasUsable ? '去「研途健行路径编辑器」画/改' : '一键去画一条本机路径' }}
              </v-btn>
            </div>
            <!-- 跨校区提示：选了别的校区的线路（按坐标判定，不看名称） -->
            <v-alert v-if="crossCampusWarning" type="warning" variant="tonal" density="compact" class="mb-2">
              {{ crossCampusWarning }}
            </v-alert>
            <div v-if="routeGroups.clusters.length > 1" class="text-caption text-medium-emphasis mb-2">
              {{ routeGroups.note }}
            </div>

            <!-- 🆕 自由跑目标距离（1.1.12 需求①）：阳光跑不显示这一块（里程由任务决定） -->
            <div v-if="isFreeRun" class="mb-3">
              <v-alert v-if="freeRunBlocked" type="warning" variant="tonal" density="compact" class="mb-2">
                <div class="font-weight-bold">
                  <v-icon class="mr-1" size="18">mdi-alert-circle-outline</v-icon>本机记录：你所在学校未开通「自由跑任务」
                </div>
                <div class="text-body-2 mt-1">
                  自由跑的真实提交会被服务端拒绝（原话「暂无自由跑任务,请选择阳光跑!」），所以这里已把「真实提交」标灰。
                  自由跑仍可用于<b>本地模拟与预览</b>；阳光跑不受影响。
                </div>
                <v-btn size="x-small" variant="text" class="mt-1" @click="clearFreeRunUnsupported()">
                  仍要试一次（清除此标记）
                </v-btn>
              </v-alert>
              <!-- ⚠️ 2026-09-21 实测提示（用户要求"把提示提前"）：自由跑的真实提交由**服务端**按学校/账号判定，
                   实测厂商回 `暂无自由跑任务,请选择阳光跑!`（已核对厂商源码：自由跑就是 runType=1 + 空线路标识，
                   并不去取什么"自由跑任务"，所以补不了 paperId）⇒ **开跑前就说清**，别让人以为是自己操作错了。 -->
              <v-alert v-else type="info" variant="tonal" density="compact" class="mb-2">
                自由跑的真实提交需要<b>学校开通「自由跑任务」</b>（由服务端判定）。若你所在学校未开通，
                开跑时服务端会回「暂无自由跑任务,请选择阳光跑!」——此时自由跑仍可用于<b>本地模拟与预览</b>，阳光跑不受影响。
              </v-alert>
              <v-text-field
                v-model="freeKmText"
                type="number"
                :min="FREE_RUN_KM_MIN"
                :max="FREE_RUN_KM_MAX"
                :step="FREE_RUN_KM_STEP"
                suffix="km"
                label="目标距离（自由跑）"
                density="comfortable"
                :disabled="isBusy"
                hide-details="auto"
                @change="applyFreeKm(freeKmText)"
              />
              <div class="d-flex flex-wrap ga-1 mt-2">
                <v-btn
                  v-for="preset in FREE_RUN_KM_PRESETS"
                  :key="`free-km-${preset}`"
                  size="x-small"
                  variant="tonal"
                  :disabled="isBusy"
                  @click="applyFreeKm(preset)"
                >
                  {{ preset }} km
                </v-btn>
              </div>
              <div class="text-caption text-medium-emphasis mt-1">
                可设 {{ FREE_RUN_KM_MIN }} ~ {{ FREE_RUN_KM_MAX }} km（一位小数），会自动记住上次的值。
                <template v-if="freeRunLaps !== null">
                  按你选的这条跑道，这次约 <b>{{ freeRunLaps }}</b> 圈<template v-if="freeRunSeconds !== null">、约 {{ formatDuration(freeRunSeconds) }}</template>。
                </template>
                <template v-else> 描好跑道后，这里会算出"约几圈"。</template>
              </div>
            </div>

            <GlassSelect
              :model-value="String(run.speed)"
              :items="speedSelectItems"
              label="模拟倍速（演示用）"
              density="comfortable"
              :disabled="run.status === 'running'"
              class="mb-2"
              @update:model-value="onPickSpeed"
            />
            <!--
              🆕 2026-09-29（GitHub issue #13，用户口径）：服务端未下发线路的任务（研究生院「研途健行」）
              ⇒ 这里给出「路径与配速设置」：跑多长 / 绕几圈 / 什么配速，都在跑步页右侧定
              （路径编辑器只管"指定路径"，不再设长度）。

              ⚠️ 三个数字必须与跑步引擎同源：本块只用纯函数（`clampYtuTargetKm` / `runPaceWindow` /
              `ytuRunPreview`），引擎那边用的是同一批函数 + 同一个 `ytuTargetKm` 状态。
              ⚠️ 它只决定本地生成多长的轨迹：提交报文口径一个字都没变（`lineId` 仍空串、`paperId` 仍任务号）。
            -->
            <div v-if="isSunRun && routeIsFree" class="mb-3">
              <v-divider class="mb-3" />
              <div class="text-subtitle-2 mb-2 d-flex align-center flex-wrap ga-2">
                <v-icon size="18" color="primary">mdi-map-marker-path</v-icon>
                路径与配速设置
                <v-chip v-if="isYtuTab" size="x-small" variant="tonal" color="primary">研途健行</v-chip>
              </div>
              <v-alert type="info" variant="tonal" density="compact" class="mb-2">
                本任务「服务端未下发线路」⇒ 轨迹用你在「<b>研途健行路径编辑器</b>」画的路径生成。
                下面几项决定<b>本次跑多长 / 绕几圈 / 用什么配速</b>；<b>起跑点固定是你标的第 1 个点</b>。
              </v-alert>
              <v-text-field
                v-model="ytuKmText"
                type="number"
                :min="YTU_TARGET_KM_MIN"
                :max="YTU_TARGET_KM_MAX"
                :step="YTU_TARGET_KM_STEP"
                suffix="km"
                label="目标里程（本次要跑多远）"
                density="comfortable"
                :disabled="isBusy"
                hide-details="auto"
                @change="applyYtuKm(ytuKmText)"
              />
              <div class="text-caption text-medium-emphasis mt-1 mb-2">
                任务下发的里程是 <b>{{ taskMileageKm > 0 ? formatYtuTargetKm(taskMileageKm) + ' km' : '（任务没给）' }}</b>
                <template v-if="ytuKmOverridden">
                  　·　<b class="text-warning">你改过（与任务不同）</b>
                  <v-btn size="x-small" variant="text" class="ml-1" prepend-icon="mdi-undo" @click="useTaskMileage">用任务里程</v-btn>
                </template>
                <template v-else>　·　与任务一致</template>
              </div>
              <v-text-field
                v-model="ytuLapsText"
                type="number"
                min="1"
                step="1"
                :placeholder="ytuLapEstimate === null ? '先画一条路径' : String(ytuLapEstimate)"
                label="圈数 / 趟数（留空＝按目标里程自动算）"
                density="comfortable"
                :disabled="isBusy"
                hide-details="auto"
                @change="applyYtuLaps(ytuLapsText)"
              />
              <div class="text-caption text-medium-emphasis mt-1 mb-2">
                <template v-if="selectedLaneLengthM > 0">
                  你画的这条路径（{{ freeModeLabelForPath }}）一圈约 <b>{{ Math.round(selectedLaneLengthM) }} m</b>
                  <template v-if="ytuLapEstimate !== null">　·　按目标里程约 <b>{{ ytuLapEstimate }}</b> 圈/趟</template>
                  · 改圈数会<b>同时改上面的目标里程</b>（口径：里程 = 圈数 × 一圈）
                </template>
                <template v-else>
                  ⚠️ 这条几何还没有可用的"一圈长度"（先去「研途健行路径编辑器」画一条路径再回来）
                </template>
                <v-btn v-if="ytuLaps !== null" size="x-small" variant="text" class="ml-1" prepend-icon="mdi-undo" @click="clearYtuLaps">
                  恢复自动
                </v-btn>
              </div>
              <PaceSlider
                :model-value="paceSliderValue"
                :min="paceBounds.min"
                :max="paceBounds.max"
                :bounded="paceBounds.bounded"
                :disabled="isBusy"
                :note="pacePickNote"
                class="mb-1"
                @update:model-value="onPaceSlide"
                @drag-end="onPaceSlideEnd"
                @reroll="rerollPace"
              />
              <div class="text-caption text-medium-emphasis mb-2">{{ ytuWindowText }}</div>
              <v-alert type="success" variant="tonal" density="compact" class="mb-2">
                <div class="font-weight-bold">本次将生成</div>
                <div class="text-body-2 mt-1">
                  配速 <b>{{ ytuPreview.paceText }} /km</b>　·　时长 <b>{{ formatDuration(ytuPreview.durationSeconds) }}</b>　·　
                  速度 <b>{{ ytuPreview.speedKmh.toFixed(1) }} km/h</b>　·　里程 <b>{{ formatYtuTargetKm(ytuPreview.km) }} km</b>
                </div>
                <div class="text-caption mt-1">
                  开跑时按<b>滑杆上的这个值</b>生成（不会重新采样；想换一个就点「换一个」）。
                </div>
              </v-alert>
            </div>

            <!-- 其余（非"未下发线路"的）任务：配速只有一个滑杆（2026-12-06 前是"三档下拉"） -->
            <div v-if="!routeIsFree" class="mb-3">
              <PaceSlider
                :model-value="paceSliderValue"
                :min="paceBounds.min"
                :max="paceBounds.max"
                :bounded="paceBounds.bounded"
                :disabled="isBusy"
                :note="pacePickNote"
                class="mb-1"
                @update:model-value="onPaceSlide"
                @drag-end="onPaceSlideEnd"
                @reroll="rerollPace"
              >
                <template #prefix>本次计划里程 <b>{{ pacePlanKmForUi }} km</b> ⇒ </template>
              </PaceSlider>
              <div v-if="paceWindowNote" class="text-caption text-warning mt-1">{{ paceWindowNote }}</div>
            </div>

            <!-- 🆕 2026-11-18（用户口径）：真实路径的配速来源。
                 2026-12-06 起：拖了滑杆 ⇒ 用拖的值；没拖 ⇒ 归档用时优先。 -->
            <div v-if="isRealPathRun" class="mb-3">
              <div class="text-caption text-medium-emphasis mb-1">
                配速来源：<b>{{ realPathPaceSourceText }}</b>
              </div>
              <!-- 🆕 2026-11-27 / 11-28：重采样 + 尾部修剪的「短行」，完整原因收进悬停（用户口径"别铺满界面"） -->
              <div v-if="realPathTrimNote" class="text-caption text-medium-emphasis mb-1">
                {{ realPathTrimNote }}
                <v-icon size="14" class="ml-1">mdi-information-outline</v-icon>
                <v-tooltip activator="parent" location="top" max-width="420">{{ realPathTrimDetail }}</v-tooltip>
              </div>
              <!-- 🆕 2026-11-28（用户要求"看一下截断对不对"）：调试面板 —— 三条线 + 逐条自检 -->
              <div v-if="isRealPathRun && run.realPathPlan" class="mb-2">
                <v-btn size="small" variant="text" prepend-icon="mdi-bug-outline" @click="planDebugOpen = true">
                  调试：看截断对不对
                </v-btn>
              </div>
            </div>

            <div class="d-flex flex-column ga-2">
              <!-- 🆕 2026-11-04（真实路径流程 = 选择路径 → 检验 → 提交）：
                   真实路径预设不模拟 —— 按钮换成"原样载入并结算"（轨迹=导出的原始点列，
                   里程原样，配速/用时取归档里的真实记录，读不出才按当前配速重算）；普通预设仍是「开始跑步」模拟。
                   ⚠️ 故意拆成两个按钮（不是一个按钮换文案）：R9 守卫与注入自测按「开始跑步」字面量定位。 -->
              <!-- 🆕 2026-12-12（用户口径"这个结算按钮也换一下，并加 sweep"）：
                   玻璃档换成上游 `GlassActionButton` —— 它是"一个动作的异步结果要显示在按钮上"那一档（SKILL §2），
                   `sweep` 让整屏从这颗按钮扩散一道波（`from: 'center'`，颜色由按钮自身的绿摊出来）。
                   非玻璃档仍是原来那颗实心 `v-btn`（观感逐字不变）。 -->
              <GlassActionButton
                v-if="(run.status === 'idle' || run.status === 'finished') && isRealPathRun"
                label="结算（真实路径）"
                icon="settle"
                tone="primary"
                pending-label="结算中…"
                success-label="已结算"
                :reset-after="1500"
                :disabled="!canStart"
                sweep
                :action="settleAction"
              />
              <!--
                🆕 2026-12-13（用户口径"这个右边的开始跑步也改为 sweep 的那种"）：
                与「结算（真实路径）」同一档 —— `GlassActionButton` + `sweep`，波从这颗按钮起、颜色取它自己的绿。
                `block` 只给非玻璃档的回退 `v-btn`（原来那颗就是撑满一行）。
                ⚠️ 这一下是同步动作（`doStart` 立刻把状态推到 running），所以按钮马上被「暂停/结束」换掉，
                  不会闪 success 文案。
              -->
              <GlassActionButton
                v-else-if="run.status === 'idle' || run.status === 'finished'"
                label="开始跑步"
                icon="run"
                tone="primary"
                :disabled="!canStart"
                sweep
                block
                :action="startRunAction"
              />
              <v-btn v-if="run.status === 'running'" color="warning" block prepend-icon="mdi-pause" @click="pause">暂停</v-btn>
              <v-btn v-if="run.status === 'paused'" color="primary" block prepend-icon="mdi-play" @click="resume">继续</v-btn>
              <v-btn
                v-if="run.status === 'running' || run.status === 'paused'"
                color="error"
                block
                variant="tonal"
                prepend-icon="mdi-flag-checkered"
                @click="finish"
              >
                结束并结算
              </v-btn>
              <!-- ⚠️ 提交进行中（等报备时长/正在提交）时**禁止重置**：否则会把自己正在等待的
                   那笔提交从界面上抹掉（审计 #2），用户就看不到进度与结果了。 -->
              <v-btn
                v-if="run.status !== 'idle'"
                variant="text"
                block
                prepend-icon="mdi-refresh"
                :disabled="submitInFlight"
                @click="doReset"
              >
                重置
              </v-btn>
              <div v-if="submitInFlight" class="text-caption text-warning">
                ⚠️ 真实提交正在进行（{{ phaseMessage }}）——<b>请勿关闭程序或离开本页</b>，等待结束会自动提交。
              </div>
            </div>

            <v-alert v-if="run.error" type="error" variant="tonal" density="compact" class="mt-3">{{ run.error }}</v-alert>
      <!-- 路线来源（2026-09-18 收紧）：**只列你描好的路线**，并以它的几何为基准生成轨迹 -->
      <!-- 🆕 2026-09-22（issue #12）：**先分"任务有没有下发线路"，再说"本机描没描"** ——
           原先只有"本机"一条判据，于是"服务端未下发线路"必然被归因成"你还没描跑道"。 -->
      <v-alert
        v-if="routeIsFree"
        :type="freeRouteIsFallback ? 'warning' : libTotal > 0 ? 'info' : 'warning'"
        variant="tonal"
        density="compact"
        class="mt-3"
      >
        <div class="font-weight-bold">本任务服务端未下发线路（不指定路线）。</div>
        <div class="text-body-2 mt-1">
          任务的线路列表为空 ⇒ <b>没有服务端线路可选</b>，线路下拉已停用。
          <template v-if="libTotal > 0">
            轨迹将用你<b>本机已有的跑道几何</b>生成；提交时<b>只带任务号、不带线路标识</b>。
          </template>
          <template v-else>
            本机<b>一条都没画过</b> —— 我们总得有个几何才能生成轨迹：请先去「<b>我的场地 → 研途健行路径编辑器</b>」
            画一条（圈型 / 折线型都行）并保存到本机，回到本页即可开跑。
          </template>
        </div>
        <!--
          🆕 2026-09-22（用户反馈："画完回跑步页看不到自己被没被用上"）：
          **把"用哪一条"说清楚** —— 名称 + 形状与一圈长度（`localEntryGeometryText`，与跑步引擎同源读数）
          ＋ 判据自己给出的那句依据（`freeRouteGeometryChoice().reason`：优先本机路径编辑器里保存的那条，
          没有它才退回"最近保存的那条"，此时 `freeRouteIsFallback` 为真 ⇒ 用警告色把话说透）。
        -->
        <div v-if="freeRouteEntry" class="text-body-2 mt-1">
          <v-icon size="16" class="mr-1">{{ freeRouteIsFallback ? 'mdi-alert-outline' : 'mdi-map-marker-path' }}</v-icon>
          <b>将使用本机几何：{{ freeRouteEntryName }}</b> —— {{ freeRouteEntryText }}
        </div>
        <div v-if="freeRouteEntry" class="text-caption mt-1" :class="freeRouteIsFallback ? 'text-warning' : 'text-medium-emphasis'">
          <b>选它的依据</b>：{{ freeRouteReason }}
          <template v-if="!freeRouteIsFallback">
            （想换一条：去「我的场地 → 研途健行路径编辑器」重新保存即可）
          </template>
        </div>
        <div v-if="libTotal === 0" class="mt-2 d-flex flex-wrap ga-2">
          <v-btn size="small" color="primary" variant="flat" prepend-icon="mdi-vector-curve" to="/field/free-path">
            去「研途健行路径编辑器」画一条
          </v-btn>
          <v-btn size="small" variant="tonal" prepend-icon="mdi-vector-polyline" to="/field/track-editor">
            或去「跑道编辑」描内外圈
          </v-btn>
        </div>
      </v-alert>
      <v-alert v-else-if="hasConfigured" type="success" variant="tonal" density="compact" class="mt-3">
        只列出你在「跑道编辑」里配置好的 <b>{{ configuredForTask }}</b> 条路线 —— 轨迹以它为准，官方模板只作对照（拟合度按官方模板算）。
      </v-alert>
      <v-alert v-else-if="libEntriesNotForTask" type="warning" variant="tonal" density="compact" class="mt-3">
        <div class="font-weight-bold">本机有 {{ libTotal }} 条跑道，但都不属于当前任务的线路。</div>
        <div class="text-body-2 mt-1">
          本版<b>只会用你自己描的跑道</b>生成轨迹，而路线库是<b>按线路</b>存的 —— 当前任务的线路你还没描过。
          去「<b>跑道编辑</b>」把线路切到这条任务的线路 → 「快速定位」→ 沿卫星图描外圈 → 「按外圈自动生成内圈」→ 保存（本机）。
        </div>
        <div class="mt-2">
          <!-- 🆕 2026-09-22（真实用户实测）：带上 `?line=` **预选本任务的线路**（原来跳过去还得自己在下拉里找），
               并统一到分组后的真实路径（旧路径 `/track-editor` 会 redirect，**查询串会被丢掉**）。 -->
          <v-btn size="small" color="primary" variant="flat" prepend-icon="mdi-vector-polyline" :to="trackEditorHref">
            去「跑道编辑」描一条
          </v-btn>
        </div>
      </v-alert>
      <v-alert v-else-if="activeLinesRaw.length" type="warning" variant="tonal" density="compact" class="mt-3">
        <div class="font-weight-bold">还没有可用的跑道：请先描一条。</div>
        <div class="text-body-2 mt-1">
          本版<b>只会用你自己描的跑道</b>生成轨迹（官方模板偏差十几米，不再作为生成基准）——
          <b>阳光跑与自由跑都是这个口径</b>。
          去「<b>我的场地 → 跑道编辑</b>」选一条线路 → 「快速定位」→ 沿卫星图描外圈 → 「按外圈自动生成内圈」→ 保存（本机）。
          保存后回到本页，这条线路就会出现在下面的下拉框里。
        </div>
        <div class="mt-2">
          <v-btn size="small" color="primary" variant="flat" prepend-icon="mdi-vector-polyline" :to="trackEditorHref">
            去「跑道编辑」描一条
          </v-btn>
        </div>
      </v-alert>

      <v-alert v-if="!realReady && !demoMode" type="warning" variant="tonal" density="compact" class="mt-3">
        <!--
          🆕 2026-09-23（pre3 放宽，用户要求）：**"未读到任务"也只警告不阻断** ——
          用户原话"你相关东西要做的不是没读取到就直接终止"。所以这里如实说明，而不是把他挡在门外。
        -->
        <div v-if="relaxGateForCapture" class="font-weight-bold">
          ⚠️ pre3 采数据模式：<b>没读到任务也允许提交</b>（报文可能缺任务号，是否有效由服务端决定）
        </div>
        <div>
          还没读到任务：回<NuxtLink to="/app">工作台</NuxtLink>粘贴 token → 点「读取真实账号与任务」；
          或点上方「载入演示数据」只试界面与报文（不发请求）。
        </div>
        <!-- 🆕 2026-09-22：挂载时已先试过 `autoRestoreFromCache()`（不联网）。走到这条说明
             **本机缓存里也没有可用任务**（或缓存坏了）⇒ 仍给显式入口作为兜底：
             缓存里有 token 时它能"重建会话 + 联网读取"，没有 token 时会提示去取 token。 -->
        <div v-if="hasCachedTask" class="d-flex flex-wrap ga-2 mt-2">
          <v-btn size="small" variant="tonal" prepend-icon="mdi-history" @click="doRestoreCached">
            {{ cacheHasToken ? '恢复上次会话（重建会话并读取）' : '恢复上次会话（用 token 读取）' }}
          </v-btn>
          <span v-if="cacheTokenMask" class="text-caption align-self-center">
            已保存 token <code>{{ cacheTokenMask }}</code>
          </span>
        </div>
      </v-alert>

      <!--
        🆕 2026-09-23（pre3，用户要求）：门禁从"拦住"改成"只警告"以后，**这些理由必须照样看得见** ——
        用户要知道自己在做什么。这里把 `gateStatus.warnings` 逐条列出来（严格模式下 allow=false 时由上一条错误卡负责）。
      -->
      <!--
        🔴 2026-09-25 修（关闸后才暴露的产品文案 bug）：这张卡是「放宽期专用」的 —— 它的文案写的是
        "只警告、不阻断 / 当前是测试期放宽模式（RELAX_GATE_FOR_CAPTURE = true）"。
        以前 `v-if` 只看 `gateWarnings.length`，于是严格模式下一旦门禁拦住（命中项非空）它照样弹出来，
        说的是假话（那几条其实是"真的拦住了"）。现在：严格模式走下面那张"已阻止真实提交"的红卡
        （并在那里把全部命中项列出来），这张只在放宽期出现。
      -->
      <v-alert v-if="relaxGateForCapture && gateWarnings.length" type="warning" variant="tonal" density="comfortable" class="mt-3">
        <div class="font-weight-bold">
          ⚠️ pre3 采数据模式：下面 {{ gateWarnings.length }} 条本该拦住这次提交，现在<b>只警告、不阻断</b>
        </div>
        <ol class="text-body-2 pl-4 mt-1 mb-0">
          <li v-for="(w, i) in gateWarnings" :key="`gate-warn-${i}`">{{ w }}</li>
        </ol>
        <div class="text-caption mt-1">
          这些理由已经连同"仍允许提交"一起上报到诊断（导出包里能看到这笔提交是在放宽状态下发生的）。
          ⚠️ 当前是「测试期放宽模式」（源码常量 RELAX_GATE_FOR_CAPTURE = true）：日常与发版应为 false，即恢复严格拦截。
        </div>
      </v-alert>
          </v-card-text>
        </v-card>
        </GlassCardPanel>
      </v-col>
    </v-row>


    <!-- ═══════════════════════════════════════════════════════════════════════
         🧱 第二块：模拟查看效果 —— 跑出来的轨迹 / 本机跑道 / 官方路线 / 逐圈着色（矢量、离线）
         ═══════════════════════════════════════════════════════════════════════ -->

    <!-- 轨迹预览（矢量、离线）：看"有没有贴着官方路线走 / 有没有跑在自己描的跑道两圈之间"
         —— 1.1.9 起把**本机路线库的内外圈 + 所选车道线**一起画出来（几何与真实提交同源）
         —— 并按"一圈多长"把轨迹**拆成每圈一色**（多圈同色会糊成一条粗带，用户反馈过）
         ⚠️ `:lapLengthM` **必须用 camelCase 绑定**（不要写 :lap-length）：
            Vue 解析 prop 时走 `camelize(属性名)`，而 `camelize('lap-length')` = `lapLength`
            ≠ 组件声明的 `lapLengthM`（**末尾那个大写 M 丢失**）⇒ 该 prop 被**静默丢弃**（=undefined）；
            **dev 与生产都会丢**（dev 只是额外给一条 warning）。详见 ERROR.md E48。 -->
    <RunTrajectoryPreview
      :points="run.points"
      :route="selectedLine?.pointList ?? []"
      :track-entries="libEntries"
      :line-id="run.lineId"
      :preset-id="presetEntry?.id ?? ''"
      :lapLengthM="run.lapLengthM"
      :lapDriftM="run.lapDriftM"
      :loopStartIndex="run.loopStartIndex"
    />

    <!-- ═══════════════════════════════════════════════════════════════════════
         🧱 第三块：提交判定区域 —— 结算（本地预判）／自检表／本地拟合度闸／真实提交／报文预览
         ═══════════════════════════════════════════════════════════════════════ -->

    <GlassCardPanel>
    <RunSelfCheckCard :run="run">
      <!-- ⚠️ 本段是<b>插槽内容</b>：它必须与自检表处在<b>同一张卡</b>里 ——
           拆分前「结算表 + 真实提交」就是一张卡、一个 v-card-text；
           先前拆成两张卡会多出一层边框与间距（已由结构对照脚本抓出并修正）。 -->
      <!-- ===== 真实提交 ===== -->
      <v-divider class="my-3" />
      <!-- 🆕 2026-10-07（用户要求）：服务端说"今日该任务次数已达上限"时，就地（就在按钮上方）说清原因，含服务端原话。
           起因：用户当天第二次提交被拒，旧界面只显示一句"开跑失败：该任务次数今日已达上限!"，
           看起来像本程序的错 —— 实际是每日次数配额（当天再试仍会被拒，明天再试即可）。 -->
      <v-alert v-if="dailyQuotaBlocked" type="warning" variant="tonal" density="compact" class="mb-2">
        <div class="font-weight-bold">
          <v-icon class="mr-1" size="18">mdi-calendar-remove-outline</v-icon>今日该任务的次数已用完
        </div>
        <div class="text-body-2 mt-1">{{ dailyQuotaNoticeText }}</div>
      </v-alert>
      <!--
        🆕 2026-10-08（用户明确要求）：「真实提交」按钮上方的「前台提醒」。
        口径（用户原话）：本轮的健壮性重构"只是优化一下原来的代码"，并不等于"点完就能随便切走"——
        用户仍然需要挂在浏览器前台。所以按钮上方必须有一句提醒。
        🔧 2026-12-07（HANDOVER §2.2 #11）：建场次也搬进服务端作业了，本页要做的只剩
          ① 两个只读请求（学期/月份，算判定入参）；② POST /api/local/run/submit/start
          （服务端在同一次调用里建场次 → 落盘 → 进入等待，并把场次号回传给本页）。
        所以"必须在前台"的窗口从"几百毫秒~几秒"缩到"这一次提交请求"：
        在那之前被冻结/关掉，可能服务端已经建了场次而本页没拿到应答（本机续跑载荷也就没写成）。
        一旦提示「已交给服务端执行」出现，等待与两次写都归服务端，本页关掉也不影响。
        ⚠️ 文案里不许出现"防 kill"这类内部说法（用户 2026-10-08 确认页面上不该有）。
      -->
      <!--
        ═══════════════════════════════════════════════════════════════════════
        🆕 2026-11-03（用户要求"真实提交按钮单独占一行 + 调整 UI 与文字注解，防止混乱歧义"）
        这一块的排布现在是"一行一件事"，从上到下：
          ① 提示行：点提交后请让本页保持在前台（原先就有，位置不动）
          ② 【真实提交】按钮独占一行
          ③ 次要动作（查询判定 / 重发轨迹明细 / 提交进度）另起一行
          ④ 「为什么现在不能提交」—— 按原因分块、一块只说一件事，每块自带小标签：
             · 质量闸（本地拟合度）—— 我们自己对自己轨迹的要求
             · 提交门禁（开跑开关 / 摄像头杆 / 夜间）—— 服务端链路是否就绪
             · 自由跑未开通 / 今日次数上限 —— 服务端明确拒绝过的两种情况
          ⚠️ 三块各自独立：不能把它们挤在同一行（原先本地闸的卡片被 flex 行挤到按钮右边，
             和"已阻止真实提交"那张红卡连在一起，看起来像同一条错误说了两遍）。
        ═══════════════════════════════════════════════════════════════════════
      -->
      <div class="text-caption text-medium-emphasis mb-2 d-flex align-start">
        <v-icon size="16" class="mr-1 mt-1">mdi-tab-unselected</v-icon>
        <span>
          点「真实提交」后请<b>让本页保持在前台，直到出现「已交给服务端执行」</b>：
          这一下会在这页发出建场次请求，之后才进入等待、提交。
          <b>不要另开新的标签页覆盖该标签页</b>，也不要马上刷新或关掉；
          进入等待后，进度会同时打在服务端终端上，本页关掉也不影响。
        </span>
      </div>

      <!-- ② 真实提交：独占一行 -->
      <div class="d-flex align-center flex-wrap ga-2 mb-2">
        <v-btn
          color="error"
          variant="flat"
          prepend-icon="mdi-cloud-upload-outline"
          :disabled="
            !demoSubmitDemo &&
            ((!realReady && !relaxGateForCapture) ||
              run.status !== 'finished' ||
              submitInFlight ||
              alreadySubmitted ||
              staleSettlement ||
              freeRunBlocked ||
              dailyQuotaBlocked ||
              localFitBlocked ||
              !gateStatus.allow)
          "
          @click="openRealSubmit"
        >
          真实提交
        </v-btn>
        <v-chip v-if="phase !== 'idle'" size="small" variant="tonal" :color="phaseColor">{{ phaseMessage }}</v-chip>
        <!-- 按钮为什么是灰的：这里只说"看下面哪一块"，具体原因由下面三块各自讲清（不再挤在这一行） -->
        <span v-if="submitBlockedNote" class="text-caption text-medium-emphasis">{{ submitBlockedNote }}</span>
      </div>

      <!--
        2026-12-10（用户要求）：演示态下真实提交永远是灰的，那道过场动画就看不到 ⇒ 给一个只演动画的开关。
        打开后「真实提交」不再灰禁，但点「确认提交」只播过场、不发任何请求、不改任何状态。
        只在演示态出现（有真实任务时不需要它，也不让它误导人）。
      -->
      <div v-if="demoMode" class="mt-1 mb-2">
        <GlassSwitch
          v-model="demoSubmitDemo"
          label="测试开关（演示）：允许点「确认提交」，只演过场动画，不发任何请求"
        />
      </div>

      <!-- ③ 次要动作：另起一行（与主按钮分开，避免"一排按钮不知道先点哪个"） -->
      <div v-if="result?.scantronId || canResendRunDetail" class="d-flex align-center flex-wrap ga-2 mb-2">
        <v-btn
          v-if="result?.scantronId"
          size="small"
          variant="tonal"
          color="primary"
          prepend-icon="mdi-clipboard-check-outline"
          :loading="verdictLoading"
          :disabled="verdictLoading || submitInFlight"
          @click="onFetchVerdict"
        >
          查询判定
        </v-btn>
        <v-btn
          v-if="canResendRunDetail"
          size="small"
          variant="tonal"
          color="warning"
          prepend-icon="mdi-cloud-upload-outline"
          :loading="resendRunLoading"
          :disabled="resendRunLoading || submitInFlight"
          @click="onResendRunDetail"
        >
          重发轨迹明细
        </v-btn>
        <span class="text-caption text-medium-emphasis">以上是"提交之后的补救动作"，不影响下面各条判定的结论。</span>
      </div>

      <!--
        ④-a 质量闸（本地拟合度）：**只有它提到我们自己的轨迹质量**
        ⚠️ 文案取自纯函数：`headline` 当标题、`message` 当正文（两者不重复同一句话）
      -->
      <v-alert v-if="localFitBlocked" type="error" variant="tonal" density="comfortable" class="mb-2">
        <div class="d-flex flex-wrap align-center ga-2 mb-1">
          <v-chip size="x-small" color="error" variant="flat">质量闸</v-chip>
          <span class="font-weight-bold">{{ localFitGate.headline }}</span>
        </div>
        <div class="text-body-2">{{ localFitGate.message }}</div>
        <div class="text-caption mt-1">{{ localFitServerNote() }}</div>
        <div class="d-flex flex-wrap align-center ga-2 mt-2">
          <v-btn size="small" color="primary" variant="flat" prepend-icon="mdi-replay" :disabled="isBusy || submitInFlight" @click="regenerateRun">
            重新生成一条
          </v-btn>
          <span class="text-caption">按<b>第一块</b>里当前的设置（预设 / 换圈图 / GPS 抖动度）重跑一条；也可以先改那里的设置再点。</span>
        </div>
      </v-alert>

      <!-- ④-b 提交门禁：开跑开关 / 摄像头杆 / 夜间 —— 与"轨迹好不好"无关 -->
      <v-alert v-if="freeRunBlocked" type="warning" variant="tonal" density="compact" class="mb-2">
        <div class="d-flex flex-wrap align-center ga-2 mb-1">
          <v-chip size="x-small" color="warning" variant="flat">门禁</v-chip>
          <span class="font-weight-bold">自由跑被本机标记为"学校未开通"</span>
        </div>
        <div class="text-body-2">本机记录显示你所在学校未开通「自由跑任务」，服务端会拒绝真实提交。</div>
        <v-btn size="x-small" variant="text" class="mt-1 px-0" @click="clearFreeRunUnsupported()">仍要试一次</v-btn>
      </v-alert>

      <v-alert v-if="dailyQuotaBlocked" type="warning" variant="tonal" density="compact" class="mb-2">
        <div class="d-flex flex-wrap align-center ga-2 mb-1">
          <v-chip size="x-small" color="warning" variant="flat">门禁</v-chip>
          <span class="font-weight-bold">今天这个任务的次数已经用完</span>
        </div>
        <div class="text-body-2">服务端原话「该任务次数今日已达上限!」—— 当天再提交仍会被拒。</div>
        <v-btn size="x-small" variant="text" class="mt-1 px-0" @click="clearDailyQuotaMark()">清除标记，仍要试一次</v-btn>
      </v-alert>

      <!-- 未读到真实任务时的提示（演示模式不算——它本来就不是真实数据） -->
      <v-alert v-if="!realReady && !demoMode" type="info" variant="tonal" density="compact">
        尚未读取真实数据：先在<NuxtLink to="/app">工作台</NuxtLink>粘贴 token 并点「读取真实账号与任务」。
        演示数据只能用于试界面与报文预览，<b>不会</b>真实提交。
      </v-alert>
      <!-- ⛔ 开跑前门禁：三个否决项任一开启（或状态未知）→ 从源头阻止创建场次 -->
      <v-alert
        v-else-if="!gateStatus.allow"
        type="error"
        variant="tonal"
        density="compact"
        class="mt-2"
      >
        <div class="font-weight-bold">已阻止真实提交（不会创建场次）</div>
        <div class="text-body-2">{{ gateStatus.reason }}</div>
        <!-- 🆕 2026-09-25：严格模式把「全部」命中项都列出来（上面那句 `reason` 只是「第一条」）。
             此前"完整 warnings"只在放宽期那张卡里显示 —— 关闸后那张卡不再出现，信息不能因此变少。 -->
        <ol v-if="gateWarnings.length > 1" class="text-body-2 pl-4 mt-1 mb-0">
          <li v-for="(w, i) in gateWarnings.slice(1)" :key="`gate-block-${i}`">{{ w }}</li>
        </ol>
        <div v-if="cameraFlagError" class="text-caption mt-1">读取异常：{{ cameraFlagError }}</div>
      </v-alert>

      <!--
        🆕 2026-09-24（pre3 连带修复）："重新读取该线路的开关"入口已搬到页面最上面常驻（见文件开头）——
        原先放在这里时有两个坑：① pre3 放宽后 `allow` 恒 true ⇒ 上面那张"已阻止真实提交"的卡不出现 ⇒ 入口消失；
        ② 它在**结果卡**里（结算过才渲染）⇒ 还没跑过时也点不到。改常驻后这两条都不再成立。
      -->

      <v-alert v-if="phase === 'waiting'" type="info" variant="tonal" class="mt-2">
        <div class="d-flex align-center ga-3">
          <v-progress-circular indeterminate size="22" />
          <div>
            <div class="font-weight-bold">正在真实等待：还剩 {{ formatDuration(remainingSeconds) }}</div>
            <div class="text-caption">
              为保证 <code>endTime - startTime</code> 与服务器观测一致（避免"秒级完成长距离"的破绽），
              提交前必须真等够报备时长。可以切到别的页面，倒计时会继续。
            </div>
            <!-- 用户要求：等待期间明确提醒三条 -->
            <div class="text-body-2 mt-2 font-weight-bold">
              ⛔ 等待期间请勿在<b>任意端</b>登录「龙猫」相关账号；🚫 请勿关闭此网页/程序；⏳ 请等到倒计时结束。
            </div>
          </div>
        </div>
      </v-alert>

      <v-alert
        v-if="result"
        :type="result.scoreOk ? 'success' : result.scoreOutcome === 'timeout-unknown' ? 'warning' : 'error'"
        variant="tonal"
        class="mt-2"
      >
        <div class="font-weight-bold">提交结果：{{ result.scoreMessage }}</div>
        <div class="text-caption">
          scantronId={{ result.scantronId }} ·
          <!-- ⚠️ 2026-09-21（冗余加固，审计 B3）：「结果未知」不能再写成"成绩未成功"（自相矛盾） -->
          轨迹：{{
            result.detailOk === undefined
              ? result.scoreOutcome === 'timeout-unknown'
                ? '未提交（结果未知，稍后可点「查询判定」核实；核实到已入库时会自动补交）'
                : '未提交（成绩未成功，按源码不发）'
              : result.detailOk
                ? '已提交'
                : '失败：' + result.detailMessage
          }}
        </div>
        <div v-if="result.verdictText" class="text-body-2 mt-1">★ 判定：{{ result.verdictText }}</div>
        <!-- ⚠️ 2026-09-21 审计修复（B3）：提交成功后按钮会被禁用，这里说明**为什么**，并给出正确出路 -->
        <div v-if="alreadySubmitted" class="text-caption mt-1">
          本次结算已经提交过，不能再重复提交（服务端会多录一条成绩）。如需再跑一次，请先点「重置」再重新开跑。
        </div>
        <!-- ⚠️ 2026-09-21（冗余加固，审计 B4）：结算早于当前任务 ⇒ 已禁止提交，并说明怎么办 -->
        <div v-if="staleSettlement" class="text-caption mt-1">
          ⚠️ 这笔结算是<b>上一个任务/演示数据</b>留下的（早于当前任务读取时刻）——已禁止提交，避免把旧轨迹配到当前任务上。
          请点「重置」后重新开跑，再提交。
        </div>
      </v-alert>

      <!-- 提交过程清单（2026-09-21 用户要求："要能看到现在在传什么"）
           六步逐条打点：① 门禁 → ② 建场次 → ③ 真实等待 → ④ 成绩（含线路点列）→ ⑤ 轨迹（GPS 点列）→ ⑥ 判定。
           ⚠️ 超时那条也会显示在这里（"结果未知 → 正在核实 → 已入库/无法确认"），
           让用户明白"超时 ≠ 失败"，也避免他以为没交上去而重复提交。 -->
      <v-card v-if="submitProgress.length" variant="outlined" class="mt-3">
        <v-card-title class="text-body-2 font-weight-bold py-2 d-flex align-center">
          <v-icon size="18" class="mr-1">mdi-progress-upload</v-icon>提交过程
          <v-spacer />
          <span class="text-caption text-medium-emphasis">共 {{ submitProgress.length }} 步记录</span>
        </v-card-title>
        <v-divider />
        <v-card-text class="py-2">
          <div v-for="(line, i) in submitProgress" :key="i" class="d-flex align-start ga-2 mb-1">
            <v-icon
              size="16"
              :color="line.kind === 'ok' ? 'success' : line.kind === 'error' ? 'error' : line.kind === 'warn' ? 'warning' : 'info'"
              class="mt-1"
            >
              {{
                line.kind === 'ok'
                  ? 'mdi-check-circle-outline'
                  : line.kind === 'error'
                    ? 'mdi-close-circle-outline'
                    : line.kind === 'warn'
                      ? 'mdi-alert-circle-outline'
                      : 'mdi-circle-small'
              }}
            </v-icon>
            <div class="text-body-2">
              <span class="text-medium-emphasis text-caption mr-1">{{ formatClock(line.at) }}</span>{{ line.text }}
            </div>
          </div>
        </v-card-text>
      </v-card>

      <RunPayloadPreview :run="run" />
    </RunSelfCheckCard>
    </GlassCardPanel>

    <!--
      🆕 2026-09-22（用户批准）：里程没跑够时的二次确认（不硬拦）。
      用户原话："系统没有指定路线，只要跑 2.4km 即可" —— 中途手动结束时实际里程会短于任务要求，
      这时必须把数字说清再让他决定；但不许替服务端下结论
      （只写"可能判定无效，是否有效由服务端决定"）。
    -->
    <v-dialog v-model="shortKmOpen" max-width="560">
      <v-card>
        <v-card-title class="d-flex align-center">
          <v-icon color="warning" class="mr-2">mdi-map-marker-distance</v-icon>
          里程没到位，仍要提交吗？
        </v-card-title>
        <v-card-text>
          <div class="text-body-2">
            本次累计 <b>{{ settledKm.toFixed(2) }} km</b>，任务要求 <b>{{ requiredKm.toFixed(2) }} km</b>，
            <b class="text-warning">还差 {{ shortKm.toFixed(2) }} km</b> —— 服务端<b>可能</b>判定无效
            （是否有效由服务端决定）。
          </div>
          <div class="text-caption text-medium-emphasis mt-2">
            想补齐里程：可以点「重置」后重跑一次；点「继续提交」则按现在这组数据上报。
          </div>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <v-btn variant="text" @click="shortKmOpen = false">先不提交</v-btn>
          <v-btn color="warning" variant="flat" @click="continueAfterShortKm">继续提交</v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- 真实提交确认框 -->
    <v-dialog v-model="confirmOpen" max-width="620">
      <v-card>
        <v-card-title class="d-flex align-center">
          <v-icon color="error" class="mr-2">mdi-alert-outline</v-icon>
          确认真实提交？
        </v-card-title>
        <v-card-text>
          <!-- 🔴 用户要求（2026-09-15）：提交时明确弹出三条警告 -->
          <v-alert type="error" variant="flat" density="comfortable" class="mb-3">
            <div class="font-weight-bold">提交前请务必确认以下三条</div>
            <ol class="text-body-2 pl-4 mt-1 mb-0">
              <li><b>请勿在任意端登录「龙猫」相关账号</b>（手机 / 电脑 / 其他浏览器都别登）——避免会话被顶掉或触发风控；</li>
              <li><b>请勿关闭此网页或本程序</b>——提交与真实等待都发生在这里，关掉就中断了；</li>
              <li><b>请等待倒计时结束</b>（约 20 分钟），期间<b>不要刷新页面</b>。</li>
            </ol>
          </v-alert>
          <v-alert type="warning" variant="tonal" density="compact" class="mb-3">
            这会在你的账号上<b>真实生成一条成绩</b>（会计入本学期的跑步次数）。请确认下列数值无误。
          </v-alert>
          <!--
            2026-12-05（用户要求）：点确认后 getRunBegin 先建场次，记录先出现但还没有轨迹点；
            轨迹要等倒计时结束、sunRunExercises 成功后才由 sunRunExercisesDetail 发送。
            写在确认框里，避免有人看到空记录以为没提交、重复点。
          -->
          <v-alert type="info" variant="tonal" density="compact" class="mb-3">
            <div class="font-weight-bold">点「确认提交」后，账号里会先出现一条<b>没有轨迹数据点</b>的新记录</div>
            <div class="text-body-2 mt-1">
              这是正常的：确认时先创建场次，<b>轨迹要等倒计时结束、成绩上传成功之后才发送</b>。
              等候期间看到「没有数据点」<b>不要重复提交</b>；若全部结束后仍没有轨迹，可用页面上的
              「重发轨迹明细」补交。
            </div>
            <div class="text-body-2 mt-1">
              <b>确认提交后无法撤回</b>：场次与成绩一旦发出，不能取消或删除，请确认数值无误再点。
            </div>
          </v-alert>
          <!--
            🆕 2026-09-23（pre3，用户要求）：确认时**把"本该拦住、现在只警告"的理由一并显示** ——
            用户要在按下确认前就知道这笔提交是在什么状态下发生的（同时这些理由已上报诊断）。
          -->
          <!-- 🔴 2026-09-25：同上 —— 这张也是放宽期专用（严格模式下能走到确认框就说明门禁已放行，不会有 warnings） -->
          <v-alert v-if="relaxGateForCapture && gateWarnings.length" type="warning" variant="flat" density="comfortable" class="mb-3">
            <div class="font-weight-bold">
              ⚠️ pre3 放宽：以下 {{ gateWarnings.length }} 条本该拦住这次提交（现在只警告、仍会提交）
            </div>
            <ol class="text-body-2 pl-4 mt-1 mb-0">
              <li v-for="(w, i) in gateWarnings" :key="`dlg-gate-warn-${i}`">{{ w }}</li>
            </ol>
          </v-alert>
          <v-list density="compact">
            <v-list-item title="线路" :subtitle="routeIsFree ? '本任务未下发线路（不指定路线）' : selectedLineName" prepend-icon="mdi-map-marker-path" />
            <v-list-item title="里程" :subtitle="`${run.result?.km.toFixed(2)} km（任务要求 ${activeTask?.mileage ?? '—'} km）`" prepend-icon="mdi-map-marker-distance" />
            <!--
              ⚠️ 2026-09-29（issue #13 的第二个抱怨："右下角的配速无效"）：这一行原来拿
              `时长 ÷ 里程` **现算**一个配速 —— 那个数与"本次实际用的配速"不是同一个来源，
              小数与四舍五入都会差一点点，用户看着就像"配速不对"。
              现在改成**与本次实际配速同源**：`run.result.plan.paceSecPerKm`（引擎结算时写进去的那个值），
              只有它缺失（老记录/异常）时才退回按 时长 ÷ 里程 反算。
            -->
            <v-list-item
              title="时长 / 配速"
              :subtitle="`${formatDuration(run.result?.durationSeconds ?? 0)} · ${formatPace(settledPaceSecPerKm)}/km`"
              prepend-icon="mdi-timer-outline"
            />
            <!-- 🆕 2026-09-22（issue #12）：阈值口径取自纯函数 `fitRequirementOf()` ——
                 服务端未下发阈值时如实写"未下发"（客观事实），不再拿历史兜底 0.6 冒充"要求"。 -->
            <v-list-item title="拟合度" :subtitle="`${run.result?.fitDegree.toFixed(2)}（${fitRequirementText}）`" prepend-icon="mdi-chart-bell-curve" />
            <v-list-item title="自检" :subtitle="run.result?.check.pass ? '硬性项全部通过' : '存在不通过项，建议先修正'" prepend-icon="mdi-clipboard-check-outline" />
            <v-list-item
              title="开跑前门禁（人脸 / 抽查 / 摄像头杆）"
              :subtitle="gateStatus.blockedBy === 'night' ? '夜间停用：只能模拟与预览，不能真实提交' : gateStatus.allow ? '三项均关闭或无阻碍，可开跑' : gateStatus.reason"
              prepend-icon="mdi-shield-check-outline"
            />
            <v-list-item
              title="提交前需真实等待"
              :subtitle="`${formatDuration(run.result?.durationSeconds ?? 0)}（保证时间线一致）`"
              prepend-icon="mdi-timer-sand"
            />
          </v-list>
        </v-card-text>
        <v-card-actions>
          <v-spacer />
          <!-- ⚠️ 2026-09-19 审计 S2：确认按钮原先**没有 disabled/loading** ⇒ 双击会发两次
               `getRunBegin`（服务端开两个场次），而 `submitRealRun()` 内部的 `waitTimer` 是闭包单变量，
               第二次调用会把第一次的计时器清掉 ⇒ 第一次的 Promise 永不 resolve。
               这里加锁只是第一层，真正兜底在 `submitRealRun()` 的入口互斥（见 real/submit.ts）。 -->
          <v-btn variant="text" :disabled="submitInFlight" @click="confirmOpen = false">取消</v-btn>
          <v-btn
            color="error"
            variant="flat"
            prepend-icon="mdi-cloud-upload-outline"
            :disabled="submitInFlight"
            :loading="submitInFlight"
            @click="onConfirmSubmit"
          >
            确认提交
          </v-btn>
        </v-card-actions>
      </v-card>
    </v-dialog>

    <!-- 🆕 2026-11-28（用户要求"看一下截断对不对"）：截断/重采样调试面板 -->
    <RealPathPlanDebugDialog
      v-model="planDebugOpen"
      :plan="run.realPathPlan ?? null"
      :required-km="realPathRequiredKm"
      :raw-points="realPathRawPoints"
      :entry-name="lanePlanEntry?.customName ?? ''"
    />
  </div>
</template>

<script setup lang="ts">
import { formatClock, formatDuration, formatPace, parseDuration } from '~/utils/mp/runData'
// 冗余加固（2026-09-21）：判定"这笔结算是不是上一笔/演示数据留下的"（纯函数，有单测）
import { isStaleSettlement } from '~/utils/mp/writeOutcome'
import { useMpDemo } from '~/composables/useMpDemo'
// 🆕 2026-09-22：那条几何的**判据与读数**都在算法层（纯函数、有单测）—— 与跑步引擎**同一个函数**，界面不许另写一套
import {
  entryGeometryUsable,
  freeRouteGeometryChoice,
  isRealPathEntry,
  legacyFreePathUpdate,
  localEntryGeometryText,
  localEntryShapeText,
  resolveEntryName,
  splitRealPathEntries,
} from '~/utils/mp/trackLibrary'
// 🆕 2026-09-23（pre3）：一键跳转去画本机路径（`?draw=curve` ⇒ 落地页自动进圈型绘制模式）
import { freePathDrawLink } from '~/utils/mp/routeGroups'
// 🆕 2026-09-23（pre3）：门禁放宽开关（**只影响"拦不拦"**；界面据此把"本该拦住的理由"如实列出来）
import { RELAX_GATE_FOR_CAPTURE } from '~/utils/mp/schoolGate'
import { useMpReal } from '~/composables/useMpReal'
import { useTheme } from 'vuetify'
import { sweepFrom, sweepPage } from '~/glass/liquid-glass/glass-sweep'
import { sweepShades } from '~/utils/glass/sweepShades'
import { logError, logInfo, logWarn } from '~/composables/useEventLog'
// 🆕 2026-09-23（用户要求 2️⃣）：「点了真实提交但被本地判定拦下」要**显式上报**（诊断包里明写的事实）
import { reportBlocked } from '~/composables/useDiagEventReporter'
import { groupRoutesByCampus, toSelectItems, trackEditorLink, warnForSelection } from '~/utils/mp/routeGroups'
// 🆕 2026-09-22（issue #12）：判"任务到底有没有下发线路"（纯函数，与门禁/自检/诊断同源）
import { fitRequirementOf, routeRequirementOf, taskPaperIdOf } from '~/utils/mp/taskShape'
import { laneLoop, laneRatioFor, ringLengthM } from '~/utils/mp/trackEditor'
// 🆕 2026-09-22（审计 B2）：非官方路径的"一圈" = 画的圈（与跑步页 lapLengthM 同一基准）
import { freePathLapLengthM } from '~/utils/mp/freePathGeometry'
/** 🆕 2026-11-24：真实路径的里程按点列实测（`pathLengthMeters`，与跑步引擎同一个函数） */
import { pathLengthMeters } from '~/utils/mp/routeSimilarity'
/** 🆕 2026-11-27（用户口径）：真实路径的**尾部修剪**（判据/随机/文案都在纯模块里，界面只负责"什么时候抽"；2026-11-28 起只裁末尾） */
import { planRealPathGeometry, realPathPlanShortText, realPathPlanText } from '~/utils/mp/realPath'
import {
  FREE_RUN_KM_MAX,
  FREE_RUN_KM_MIN,
  FREE_RUN_KM_PRESETS,
  FREE_RUN_KM_STEP,
  estimateFreeRunSeconds,
  estimateLaps,
  formatFreeRunKm,
} from '~/utils/mp/freeRun'
// 🆕 2026-09-29（GitHub issue #13）：「研途健行」的目标里程/圈数/配速预览（纯逻辑层，含唯一归一化入口）
import {
  YTU_TARGET_KM_FALLBACK,
  YTU_TARGET_KM_MAX,
  YTU_TARGET_KM_MIN,
  YTU_TARGET_KM_STEP,
  clampYtuTargetKm,
  formatYtuTargetKm,
  normalizeYtuLaps,
  paceWindowText,
  ytuRunPreview,
} from '~/utils/mp/ytuRun'
// 🆕 2026-09-29（issue #13）：配速**在任务允许区间内采样**（本次实际配速与"任务允许区间"同源）
import {
  newRunSeed,
  paceWindowCrossNote,
  planRealisticRun,
  previewPlannedKm,
  runPaceWindow,
} from '~/utils/mp/realism'
// 🆕 2026-12-06（用户口径「配速换成滑杆 + 记住上次几分配」）：滑杆范围 / 初始值 / 记忆值全在纯模块里
import {
  PACE_SLIDER_STEP,
  clampPaceToBounds,
  paceSliderBounds,
  pickInitialPace,
  rerollPaceInBucket,
} from '~/utils/mp/pacePick'
// 🆕 2026-11-03（1.3.6 需求②）「每轮换圈」：圈数/每圈用时/斜率校验/初始图 —— 全是纯函数（有单测）
import {
  DEFAULT_LANE_COUNT,
  DEFAULT_LANE_NO,
  checkLaneProfile,
  defaultLanePoints,
  laneProfileText,
  lapCountForKm,
  lapSecondsForPace,
  normalizeLanePoints,
} from '~/utils/mp/laneProfile'
// 🆕 2026-11-03（需求②）：GPS 抖动度的滑杆范围与唯一归一化出口
import { DEFAULT_JITTER_SIGMA_M, JITTER_SIGMA_MAX_M, JITTER_SIGMA_MIN_M, JITTER_SIGMA_STEP_M, clampJitterSigmaM } from '~/composables/demo/state'
// 🆕 2026-11-30（用户口径「配速曲线 + 两个滑杆」）：曲线预设与参数口径（纯模块，有单测）
import {
  DEFAULT_PACE_CURVE,
  PACE_CURVES,
  PACE_CURVE_DEPTH_DEFAULT,
  PACE_CURVE_DEPTH_MAX,
  PACE_CURVE_DEPTH_MIN,
  PACE_CURVE_DEPTH_STEP,
  SPEED_JITTER_DEFAULT,
  SPEED_JITTER_MAX,
  SPEED_JITTER_MIN,
  SPEED_JITTER_STEP,
  SPEED_RHO_DEFAULT,
  SPEED_RHO_MAX,
  SPEED_RHO_MIN,
  SPEED_RHO_STEP,
} from '~/utils/mp/paceCurve'
// 🆕 2026-11-03（用户要求）：本地拟合度质量闸（< 0.6 判"本地校验不通过"，要求重新生成）
import { evaluateLocalFitGate, localFitServerNote } from '~/utils/mp/localFitGate'

const {
  isLoggedIn,
  task,
  run,
  progress,
  paceText,
  start,
  pause,
  resume,
  finish,
  reset,
  demoMode,
  enableDemo,
  freeRunKm,
  setFreeRunKm,
  /** 🆕 2026-09-29（issue #13）：研途健行的"目标里程 / 圈数"覆盖值（`null` = 用任务里程 / 自动算） */
  ytuTargetKm,
  setYtuTargetKm,
  ytuLaps,
  setYtuLaps,
  /** 🆕 2026-11-03（1.3.6 需求②）：跑步页的换圈图与 GPS 抖动度（**不落盘、不进预设**） */
  lanePlan,
  setLanePlan,
  jitterSigmaM,
  setJitterSigmaM,
  /** 🆕 2026-11-30：配速曲线（低频形状）与随机抖动（高频）参数（只放跑步页、不落盘） */
  paceCurve,
  setPaceCurve,
  paceCurveDepth,
  setPaceCurveDepth,
  speedJitter,
  setSpeedJitter,
  speedRho,
  setSpeedRho,
  /** 🆕 2026-12-06：配速记忆（`null` = 没记过；**这条跨会话落盘**，只在用户拖滑杆时写） */
  paceMemorySec,
  setPaceMemory,
} = useMpDemo()
const {
  profile: realProfile,
  task: realTask,
  status: realStatus,
  error: realError,
  /** 本机"上次读取真实数据"的时刻（毫秒）—— 用来判定结算是不是"当前任务的" */
  loadedAt: realLoadedAt,
  phase,
  phaseMessage,
  remainingSeconds,
  result,
  /** ⚠️ 必须改名：`progress` 已被上面的 `useMpDemo()` 占用（那是**演示跑**的进度） */
  progress: submitProgress,
  /** 🆕 2026-09-21（E）：本机已知该校未开通自由跑 ⇒ 标灰真实提交入口 */
  freeRunUnsupported,
  clearFreeRunUnsupported,
  /** 🆕 2026-10-07（用户要求）：服务端已说"今日该任务次数已达上限" ⇒ 标灰真实提交入口 + 就地说明 */
  dailyQuotaBlocked,
  dailyQuotaNoticeText,
  clearDailyQuotaMark,
  /** 🆕 2026-10-07（实测事故）：有一笔成绩的轨迹没交上 ⇒ 提示 + 补交入口 */
  pendingDetail,
  pendingDetailText,
  resendPendingDetail,
  /** 🆕 2026-10-07：用**当前结算这一笔**（内存里那份轨迹）重发明细 —— 逐点与当时一致 */
  resendDetail,
  // 🆕 2026-10-08（用户要求，"防 kill"的第二个边界）：跨进程续跑 + 中途叫停
  /** 上次没跑完的作业摘要（`null` = 没有）；据此渲染「继续提交 / 作废」卡片 */
  suspendedJob,
  /** 只查一次服务端作业状态（本页挂载时用来发现"上次没跑完的提交"） */
  refreshSubmitJobStatus,
  /** 🆕 2026-10-08：刷新/重开页面后**接回正在跑的作业**（只读+只展示；跑完照旧写回结论） */
  reattachServerSubmitJob,
  /** **中途叫停**本次提交（只在"还没发出任何写请求"的阶段有效） */
  abortServerSubmitJob,
  /** **继续**上次没跑完的提交（用户点一次发一次） */
  resumeServerSubmitJob,
  /** **放弃**上次没跑完的那笔 */
  discardSuspendedSubmitJob,
  applyToRunner,
  /** 🆕 2026-09-22（真实用户实测）：刷新后从本机缓存自动恢复任务（不联网、幂等） */
  autoRestoreFromCache,
  /** 🆕 2026-09-22：这次的任务是不是"缓存恢复"来的（值是那次读取时刻，0 = 不是） */
  restoredAt,
  submitRealRun,
  fetchVerdict,
  restoreCachedTask,
  hasCachedTask,
  cacheHasToken,
  cacheTokenMask,
  persistSelectedLine,
  gateStatus,
  cameraFlagError,
  retryCameraFlag,
} = useMpReal()
const showSnackbar = useNotice()

const confirmOpen = ref(false)
/**
 * 🆕 2026-09-22（用户批准）：**里程没跑够时的"二次确认"** 弹窗状态。
 * 判据 = 实际累计里程 < 任务 `mileage`（与路线类型无关）⇒ 弹框把数字说清，**不硬拦**（是否有效由服务端决定）。
 */
const shortKmOpen = ref(false)

/** 本次结算的**实际累计里程**（公里；未结算 ⇒ 0） */
const settledKm = computed(() => Number(run.value?.result?.km ?? 0))
/**
 * 🆕 2026-09-29（issue #13 的第二个抱怨："右下角的配速无效"）：**结算卡里显示的那个配速**。
 *
 * 唯一来源 = `run.paceSecPerKm`（开跑时由 `planRealisticRun` 写入、结算时算时长用的就是它），
 * ⇒ **与"本轮实际生成的配速"逐字同源**，不再是"时长 ÷ 里程"现算出来的另一个数。
 * 只有它异常（0/NaN，理论上不该发生）时才退回反算，保证这一行永远有数、不显示 `0'00"`。
 */
const settledPaceSecPerKm = computed(() => {
  const p = Number(run.value?.paceSecPerKm ?? 0)
  if (Number.isFinite(p) && p > 0) return p
  return Math.round((run.value?.result?.durationSeconds ?? 0) / Math.max(0.01, run.value?.result?.km ?? 1))
})
/** 任务要求里程（公里）；字段缺失/为 0 ⇒ 不判、不打扰 */
const requiredKm = computed(() => Number(activeTask.value?.mileage ?? 0))
/** 还差多少公里（`> 0` = 没达标；达标或任务没写 mileage ⇒ 0，界面据此不弹框） */
const shortKm = computed(() => (requiredKm.value > 0 ? Math.max(0, requiredKm.value - settledKm.value) : 0))

const realReady = computed(() => realStatus.value === 'ready' && Boolean(realTask.value))
/** 当前生效的任务：真实任务优先，其次演示任务（默认都为空 = 未载入） */
const activeTask = computed(() => realTask.value ?? task.value)
/** 当前线路集（真实/演示任务都自带 runPointList） */
const activeLinesRaw = computed(() => activeTask.value?.runPointList ?? [])

/**
 * 🆕 2026-09-22（issue #12）：**本任务到底有没有下发线路**（纯函数判据，唯一来源 `utils/mp/taskShape.ts`）。
 *
 * `routeIsFree === true` = 任务的 `runPointList` 缺失/为空 ⇒ **服务端未下发线路**（自由路线任务，如"研途健行"）。
 * 它与"任务有线路、但你还没描跑道"是**两件不同的事**，界面文案必须分开（这是 issue #12 的核心误判）。
 *
 * ⚠️ 口径纪律：文案只能说"**服务端未下发线路**"（客观事实），**不许**写成"服务端不判路线"。
 */
const routeReq = computed(() => routeRequirementOf(activeTask.value))
const routeIsFree = computed(() => routeReq.value.kind === 'free')
/**
 * 拟合度那一行的口径说明（确认弹窗用）——**与自检表同源**（`utils/mp/taskShape.ts`）：
 * 服务端未下发阈值时就是"服务端未下发拟合度阈值（本任务不判拟合度）"，不写"不判路线"这类我们证明不了的结论。
 */
const fitRequirementText = computed(() => fitRequirementOf(activeTask.value).reason)

/**
 * 本地路线库（用户要求，2026-09-18 收紧为**强制**）：
 * **阳光跑页只列"在跑道编辑里配置好的路线"，并以那条路线的几何为基准生成轨迹。**
 *
 * ⚠️ 2026-09-18 变更（用户实测反馈）：此前"库里为空时先列出全部官方线路"的兜底**已删除** ——
 * 用户的原话是"我们就是要弄新的版本，在下拉框里面选择我们已经编辑好的路径，再以这个路径为基础来进行生成"。
 * 那条兜底会让人**在没配过跑道时直接跑官方模板**（形状偏十几米），而且提示不醒目 ⇒ 容易被当成 bug。
 * 现在：没配置过 ⇒ 下拉框为空、**开跑按钮禁用**，并给出"先去描一条"的明确指引。
 *
 * ⚠️ 2026-09-18 发布前审计 M1：**"有没有配置"必须与下拉框同口径**。
 *    库里按 `lineId` 存，本机可能留着**别的任务/演示数据**的条目（例如先用演示数据描了一圈，
 *    再读真实任务）—— 那时旧写法 `libEntries.length > 0` 会显示绿条"只列出你配置好的 N 条路线"，
 *    而下拉框其实是空的、开跑永久灰，且本该出现的"去描一条"警示被 `v-else-if` 吃掉 ⇒ 用户卡死无出路。
 *    判据改为"**当前任务里的线路确有配置**"（`activeLines.length > 0`），并为"库里有条目但都不属于当前任务"
 *    单独给一条带入口的提示。
 */
// 🆕 2026-09-22：「本机路径」的选择按任务记住（键 `mp_free_route_choice_v1`；与提交报文无关）
// 🆕 2026-11-03（1.3.6）：`presetsOf` / `presetChoiceFor` / `setPresetChoice` / `presetResolutionFor`
//   —— 一个地点多条预设的两级选择（第二级按 **lineId** 记住，键 `mp_preset_choice_v1`）
const {
  entries: libEntries,
  load: loadTrackLibrary,
  freeRouteChoiceFor,
  setFreeRouteChoice,
  presetChoiceFor,
  setPresetChoice,
  presetResolutionFor,
} = useTrackLibrary()
onMounted(() => loadTrackLibrary())
const configuredIds = computed(() => new Set(libEntries.value.map((e) => String(e.lineId))))
/** 只列"本机路线库里配置过"的线路（**没有兜底**：没配置就是空列表） */
const activeLines = computed(() => activeLinesRaw.value.filter((l) => configuredIds.value.has(String(l.pointId))))
/** 当前任务里**确有配置**的线路数（与下拉框同口径；=0 时不能开跑） */
const configuredForTask = computed(() => activeLines.value.length)
/** 本机路线库总条数（可能全是别的任务/演示数据留下的） */
const libTotal = computed(() => libEntries.value.length)
const hasConfigured = computed(() => configuredForTask.value > 0)
/** 库里有条目、但都不属于当前任务的线路（要给"去为这条线路描一圈"的指引） */
const libEntriesNotForTask = computed(() => libTotal.value > 0 && configuredForTask.value === 0)

/**
 * 🆕 2026-09-22（用户批准）：「本机路径」下拉 —— **给"服务端未下发线路"的任务真的选一条本机几何**。
 *
 * 判据仍然只有一处：`freeRouteGeometryChoice(entries, task, preferredLineId)`（算法层，纯函数、有单测）。
 * 顺序：① 用户选的那条（几何可用）→ ② `local:free` → ③ 最近保存（`fallback: true`）→ ④ 库空。
 * ⚠️ 用户选过的那条**被删了/几何坏了** ⇒ 判据会落回 ②/③ 并给出 `preferredUnavailable`，界面如实提示。
 * 🔴 **只影响本机几何**：提交报文一个字都不变（`lineId` 仍空串、`paperId` 仍 taskId、路径点列仍按现口径）。
 */
/**
 * 本机**记住的**"这个任务选过哪条"（按 taskId 持久化；**可能是已被删除的旧 id**）。
 * ⚠️ 判据要收它（而不是"实际生效的那条"）——否则"上次选的那条已不可用"这条提示永远不会出现。
 */
const freeRouteSavedId = computed(() => freeRouteChoiceFor(taskPaperIdOf(activeTask.value)))
const freeRouteChoice = computed(() =>
  routeIsFree.value
    ? freeRouteGeometryChoice(libEntries.value, activeTask.value, freeRouteSavedId.value)
    : { fallback: false, reason: '', preferredUnavailable: false },
)
const freeRouteEntry = computed(() => freeRouteChoice.value.entry)
/** 这条几何**是怎么被选中的**（判据自己给的说法，界面直接复用，别另写措辞） */
const freeRouteReason = computed(() => freeRouteChoice.value.reason)
/** 是否是"退而求其次"（没有非官方路径 ⇒ 暂用最近保存的跑道）⇒ 界面上要更显眼地说 */
const freeRouteIsFallback = computed(() => freeRouteChoice.value.fallback)
/**
 * 「本机路径」下拉的选项 = **几何可用**的本机条目（不可用的不列入：选了也跑不了）。
 * 🆕 2026-09-23（pre3，用户要求"一定能选到东西"）：**一条可用的都没有时**，放一条**可点占位项** ——
 * 选中它等价于点「一键去画一条本机路径」（跳到「非官方路径【测试】」并自动进圈型绘制模式）。
 * 标题用 `localEntryShapeText()`（与跑步页那条提示同源读数）；名字走 `resolveEntryName()`（改过名就用用户起的）。
 */
const FREE_ROUTE_DRAW_VALUE = '__draw_free_path__'
const freePathDrawHref = freePathDrawLink()
const freeRouteHasUsable = computed(() => libEntries.value.some((e) => entryGeometryUsable(e)))
const freeRouteOptions = computed(() => {
  const usable = libEntries.value
    .filter((e) => entryGeometryUsable(e))
    .map((e) => ({
      // 🆕 2026-11-03（1.3.6）：一个地点多条预设 ⇒ 标题里带上**地点**（否则两条同名不同地的分不清）；
      //   取值改成**预设 id**（`resolvePresetForLine` / `freeRouteGeometryChoice` 都认它，旧值也能退回解析）
      title: `${resolveEntryName(e)}（${String(e.lineName ?? e.lineId)}） —— ${localEntryShapeText(e)}${legacyFreePathUpdate(e).legacy ? '（旧版路径 · 建议重画）' : ''}`,
      value: String(e.id),
    }))
  if (usable.length) return usable
  return [{ title: '（还没有本机路径 · 点我去画一条）', value: FREE_ROUTE_DRAW_VALUE }]
})
/**
 * 🆕 2026-09-29（用户口径"老版本路径文件提示需要更新"）：**本次实际要用的那条几何是不是老版本**。
 * ⚠️ 判据与「研途健行路径编辑器」**同一个纯函数**（`legacyFreePathUpdate`）—— 两处提示必须说同一句话。
 */
const freeRouteLegacy = computed(() => legacyFreePathUpdate(freeRouteEntry.value))
const freeRouteLegacyDrawHref = freePathDrawHref
/**
 * 下拉的绑定值 = **这次实际会用的那条**（而不是"记忆里那条"）：
 * 用户改选 ⇒ 记住（按 taskId 持久化）；记忆里那条没了/坏了 ⇒ 显示落回后的那条，并在下面如实提示"上次那条已不可用"。
 * 🆕 选到那条**占位项**时 ⇒ **一键跳转**去画（不写进"记住的选择"里 —— 它不是一条真实路径）。
 */
const freeRoutePick = computed({
  get: () => String(freeRouteChoice.value.entry?.id ?? ''),
  set: (v: string) => {
    const id = String(v ?? '').trim()
    if (id === FREE_ROUTE_DRAW_VALUE) {
      logInfo('run', '一键去画一条本机路径（下拉占位项）', { taskId: taskPaperIdOf(activeTask.value) })
      void navigateTo(freePathDrawHref)
      return
    }
    logInfo('run', '用户改了「本机路径」', { taskId: taskPaperIdOf(activeTask.value), localLineId: id })
    setFreeRouteChoice(taskPaperIdOf(activeTask.value), id)
  },
})
/** 那条几何的名字（改过名就用用户起的名字） */
const freeRouteEntryName = computed(() => {
  const e = freeRouteEntry.value
  return e ? resolveEntryName(e) || String(e.lineId) : ''
})
/** 那条几何的读数：形状 + 一圈多长 + 最近保存（`localEntryGeometryText`，纯函数、有单测） */
const freeRouteEntryText = computed(() => (freeRouteEntry.value ? localEntryGeometryText(freeRouteEntry.value) : ''))
/**
 * 🆕 2026-09-23（pre3，用户明确要求）：**门禁放宽开关**（采数据专用）——
 * `true` 时"本该拦住"的理由只警告不阻断，界面必须把它们**如实列出来**（见 `gateWarnings`）。
 * 📌 **2026-09-25 已关闸（`false`）**：本块因此不再渲染；要临时再开回去采数据，改
 * `utils/mp/schoolGate.ts` 的 `RELAX_GATE_FOR_CAPTURE` 即可（界面文案会跟着变）。
 */
const relaxGateForCapture = RELAX_GATE_FOR_CAPTURE
/** 本该拦住、现在只警告的理由（门禁放宽时才可能非空；逐条展示 + 提交时一并显示） */
const gateWarnings = computed(() => gateStatus.value.warnings ?? [])
/**
 * 🆕 2026-09-24：**要不要给"重新读取该线路的开关"入口** —— 只要这次判定里命中了 `camera_unknown`
 * （未读 / 换线路后没重查）就给（**与 `allow` 无关**：pre3 放宽后 allow 恒 true，
 * 若还挂在"被拦住"那张卡上，用户就再也找不到重查入口了 —— 他现场正是这样）。
 */
const cameraFlagNeedsRetry = computed(
  () => (gateStatus.value.warningCodes ?? []).includes('camera_unknown') || gateStatus.value.blockedBy === 'camera_unknown',
)
/** 本次是自由跑（提交口径：不选线路、不带任务号、不查打卡开关 —— 与小程序一致） */
const isFreeRun = computed(() => run.value.runType !== 0)

/**
 * **标签页按 URL 绑定**：阳光跑与自由跑是同一个分组（「跑步」）里的两个小标签，各自有独立 URL。
 *
 * 为什么这么做：两者**共用同一套跑步引擎与跑步机状态**（`useMpDemo().run` 是跨页面共享的 `useState`）
 * —— 如果复制成两份页面，逻辑会立刻漂移。所以用"两个真实路由 + 同一个引擎"。
 *
 * ⚠️ 2026-09-20 分组重构：路由从 `/run` + `/freerun` 改为 **`/runs/sunrun` + `/runs/freerun`**
 *    （旧 URL 保留为跳转）。**这里不能再靠固定字符串判断**，改成"看路由最后一段"，
 *    这样分组/改名都不会再失效（判据：**路由判定要读"末段 / 参数"，不要 `startsWith('/某个固定前缀')`**）。
 */
const route = useRoute()
const runTab = computed(() => String(route.path ?? '').split('/').filter(Boolean).pop() ?? 'sunrun')
const isFreeTab = computed(() => runTab.value === 'freerun')
/** 当前标签对应的**提交口径**（0 阳光跑 / 1 自由跑）—— 这是唯一权威来源 */
const tabRunType = computed<0 | 1>(() => (isFreeTab.value ? 1 : 0))
/** 正在跑/暂停时不允许改口径（会污染进行中的那一笔） */
const runTypeLocked = computed(() => run.value.status === 'running' || run.value.status === 'paused')
watchEffect(() => {
  const want = tabRunType.value
  if (run.value.runType === want) return
  if (runTypeLocked.value) return // 进行中：先不动，交给 doStart() 兜底
  run.value.runType = want
})

/**
 * ⚠️ **开跑前把口径与当前标签对齐**（2026-09-18 审计 #1 的修复）。
 *
 * 病因：`run.runType` 只是"上一次设置后可能被冻结"的副本 —— `watchEffect` 在 `running/paused` 时跳过改写，
 * 若用户在这期间（或在"已结算"态）从导航切了标签，副本就可能与 URL 不一致；而 `start()` 直接读这个副本，
 * 于是出现"界面是自由跑、实际按阳光跑提交"（带任务号 + 路径点列 + **计入成绩**），
 * 正好违反自由跑的口径（`utils/mp/submitPayload.ts` 的 freeRun 分支）。
 *
 * 修法：**不再依赖那个副本** —— 每次开跑都以**当前标签**为准写回，再交给 runner 生成/结算。
 */
/**
 * 「结算（真实路径）」交给玻璃动作按钮的动作：上游按返回的 promise 决定 pending 的长度，
 * 而结算本身是**同步的本地计算**（`doStart` 立马落定）⇒ 包一层已解决的 promise 即可，
 * 不要在这里加人为延时（那会让人以为在等接口）。
 */
const settleAction = (): Promise<void> => {
  doStart()
  return Promise.resolve()
}

const doStart = () => {
  run.value.runType = tabRunType.value
  /**
   * ⚠️ 2026-11-27：这里**故意不重抽**尾部修剪 —— 重抽只发生在「载入」（换预设 / 改要求里程 /
   * 重置 / 重新生成 / 进页面）。判据：界面上的「本次计划里程」必须就是这次结算用的那个数，
   * 否则又变成"界面说 2.9 km、实际按 2.2 km 结算"（与 1.1.x 起就钉住的同源纪律冲突）。
   */
  start()
}
/**
 * 能不能开跑：**两种跑法都要求"已为当前任务的线路描过跑道"**（用户 2026-09-18 口径：
 * "自由跑我们也需要保证线路的稳健性，所以也是限制在自己做的线路中"）。
 *
 * ⚠️ 与厂商语义的差别（有意为之，写在这里免得后人误改）：
 *   厂商的自由跑 `paperId`/`lineId` 都是空串、**不取线路**（见 `utils/mp/submitPayload.ts` 的注释），
 *   所以"必须描过跑道"**不是厂商要求**，而是**我们本地为了轨迹质量加的约束** ——
 *   自由跑若不描，就只能拿官方模板当形状（偏差十几到几十米），用户要的是"稳健"。
 *
 * ⚠️ 2026-09-20 补充（用户要求"自由跑也要选择路径"）：自由跑现在**也会显示线路下拉**，
 *   但它选的是**本地生成轨迹用哪条几何**，**不是**提交用的线路标识 ——
 *   提交口径**一个字都没变**：自由跑依旧 `runType=1` + 不带任务号 + `paperId`/`lineId` 为空串 +
 *   不发路径点明细（由 `buildScoreRequest` 的 freeRun 分支强制，且有单测钉住）。
 *   判据：**"选线路"这件事只允许影响本地几何；任何把 UI 上的线路选择带进自由跑报文的改动都是错的。**
 *
 * 🆕 2026-09-22（issue #12）：**服务端未下发线路的任务**（`routeIsFree`）——
 *   线路下拉已停用（没有服务端线路可选），但**本机只要有一条已描跑道就允许开跑**：
 *   跑步引擎用「本机第一条已描跑道」当几何（`composables/demo/runner.ts` 的 `localTrackLines` 兜底）。
 *   一条都没描 ⇒ 仍禁用并提示去描一条（我们总得有个几何才能生成轨迹）。
 *   ⚠️ 那只是**本地几何的来源**，与提交报文无关：这类任务提交时 `lineId` 为空串、`paperId` 用任务号兜底。
 */
const canStart = computed(() => configuredForTask.value > 0 || (routeIsFree.value && libTotal.value > 0))
const isBusy = computed(() => run.value.status === 'running' || run.value.status === 'paused')
/**
 * **真实提交正在进行**（等报备时长 / 正在提交）。
 *
 * ⚠️ 2026-09-18 审计 #2：这条链路活在 `phase` 里，而"能不能离开/重置"原先只看 `run.status`
 * （提交期 `run.status` 已是 `finished` ⇒ `isBusy=false`）⇒ 用户可以在倒计时中途点「重置」把
 * 自己正在等待的那笔提交从界面上抹掉（数据不会写坏，但完全失去监督窗口）。
 * 所以"锁"必须**同时看两条轨道**。
 */
/**
 * "提交在途"判据（按钮 disabled / loading 共用）。
 * ⚠️ 2026-09-20 审计修复：原先只判 `waiting|submitting`，**漏了 `begin`** ——
 * `phase='begin'` 时正在 await 启动作业端点（🔧 2026-12-07 起它内含 `getRunBegin`，最长约 30 s），
 * 那段时间按钮可点，第二次点击会让服务端**建出两个场次**（`real/submit.ts` 的入口互斥已同步补上 `begin` 兜底）。
 * ⚠️ 2026-09-21 审计修复：**同一"在途"概念只允许一处判据** —— 工具栏那个按钮原先自己另写了一套
 * （`phase === 'waiting' || phase === 'submitting'`），于是 `begin` 阶段它能点，再点会弹出
 * "确认/取消**都禁用**"的点不动弹窗；现在工具栏也统一用本 computed。
 */
const submitInFlight = computed(
  () => phase.value === 'begin' || phase.value === 'waiting' || phase.value === 'submitting',
)

/**
 * ⚠️ 2026-09-21 审计修复（B3）：**本次结算已经提交过**就不许再点。
 * 原先提交成功后 `phase='done'` 而 `run.status` 仍是 `finished` ⇒ 「真实提交」重新可点，
 * 再点会新建一个 `scantronId` **再发一次 sunRunExercises** ⇒ 账号上多录一条成绩。
 * 最容易踩的场景正是：首次提交超时、界面说"结果未知"，用户以为没交上去就再点一次。
 */
const alreadySubmitted = computed(() => phase.value === 'done' && Boolean(result.value?.scantronId))

/**
 * ⚠️ 2026-09-21（冗余加固，审计 B4）：**"上一笔结算"不许当成本次任务的成绩提交**。
 *
 * 问题：换任务时 `applyToRunner()` 只换 `task`/线路，**不动 `run`** ⇒ 从"载入演示数据 → 跑完"
 * 切到"读取真实任务"后，`run.status` 仍是 `finished`、`run.result` 还是**演示那笔**，
 * 而按钮判据只看 `realReady && run.status === 'finished'` ⇒ 可以把**演示数据的里程/轨迹**
 * 配上**真实任务的 taskId** 提交上去（服务端会多一条来路不明的成绩）。
 *
 * 判据（冗余，不改结构）：**结算时刻必须晚于"本次任务读取时刻"** —— 否则按钮禁用并说明原因。
 * （`loadedAt` = `loadRealData()` 完成时写的 `Date.now()`；`settledAtMs` = `finish()` 结算时写的。）
 */
const staleSettlement = computed(() =>
  run.value.status === 'finished' && isStaleSettlement(Number(run.value.settledAtMs || 0), Number(realLoadedAt.value || 0)),
)

/**
 * 🆕 2026-09-21（E：自由跑入口标灰）：**本机已知该校未开通「自由跑任务」** 时，把自由跑的真实提交入口标灰。
 *
 * 为什么这样设计：服务端是否开通**本地无法预先探测**（报文与官方小程序逐字一致、没有 paperId 可补），
 * 所以退而求其次 —— 记下上一次被拒（`markFreeRunUnsupported`，持久化），下次开跑前就说明白；
 * 同时给一个「仍要试一次」的出口把标记清掉，**不挡真的开通了的学校**。
 */
const freeRunBlocked = computed(() => isFreeRun && Boolean(freeRunUnsupported.value))

/**
 * 载入演示数据（按需功能，不发任何请求）。
 * 🆕 2026-11-24：按**当前标签**选演示任务形态 —— 研途健行页要「无下发线路」那种任务，
 * 否则看不到目标里程/圈数/配速块（判据 `routeRequirementOf(task).kind === 'free'`）。
 */
const doEnableDemo = () => {
  enableDemo(isYtuTab.value ? 'ytu' : 'sunrun')
  showSnackbar('已载入演示数据（假数据，不发请求）', 'info')
}

/** 显式恢复"上次读取的任务"：用缓存里的 token 重建会话 → **联网**全链路重新读取 */
const doRestoreCached = () => {
  // 这也是"读取数据"（从本机缓存里恢复任务）⇒ 用云式顶部提示（1.1.9 需求①）
  // 2026-09-18：恢复 = **拿本机 token 重新读取一遍**（与工作台同一套语义）
  if (restoreCachedTask()) showSnackbar('正在用本机 token 重新读取…', 'info')
  else showSnackbar(realError.value || '本机没有可用 token：请回「工作台」点「一键获取 token」', 'warning')
}

/**
 * 🆕 2026-09-22（真实用户实测）：**任务是从本机缓存自动恢复来的** ⇒ 页面顶部如实说明。
 *
 * 必须说清的两件事（否则用户会以为"门禁也读回来了"）：
 *   ① 这是本机缓存里的**上次读取结果**（附读取时刻），不是刚刚联网读的；
 *   ② **开跑开关（人脸/随机抽查）与摄像头杆不在缓存里** ⇒ 真实提交要先把它们读回来
 *      （点「重新读取」= 与工作台同一条 `loadRealData` 链路，只读、不改任何数据）。
 */
const restoredNotice = computed(() => {
  if (!restoredAt.value) return ''
  const at = new Date(restoredAt.value).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
  return `已从本机缓存恢复任务「${activeTask.value?.paperName ?? ''}」（最近一次读取于 ${at}）`
})

/**
 * 「去「跑道编辑」描一条」的**直达链接**：带上当前任务选中的线路 id（`?line=`），
 * 编辑页会**预选这条线路** —— 否则用户跳过去还得自己在下拉里找（实测有人因此兜了半天）。
 */
const trackEditorHref = computed(() =>
  trackEditorLink(run.value.lineId || activeLinesRaw.value[0]?.pointId || ''),
)

const statusText = computed(() => ({ idle: '待开始', running: '跑步中', paused: '已暂停', finished: '已结算' })[run.value.status])
const statusColor = computed(() => ({ idle: 'info', running: 'success', paused: 'warning', finished: 'primary' })[run.value.status])
const phaseColor = computed(
  () => ({ idle: 'info', begin: 'info', waiting: 'info', submitting: 'warning', done: 'success', error: 'error' })[phase.value],
)

/**
 * 拟合度数值的颜色（RunMetricsCard 的大字）。
 * 🆕 2026-09-22（issue #12）：阈值口径同 `utils/mp/taskShape.ts` —— **服务端未下发阈值 ⇒ 不着色**
 * （灰色小字语境），既不算"通过"（旧实现会拿历史兜底 0.6 把它染绿）也不算"不通过"。
 */
const fitClass = computed(() => {
  const fit = fitRequirementOf(activeTask.value)
  if (!fit.required || fit.threshold === null) return 'text-medium-emphasis'
  if (run.value.fitDegree >= fit.threshold) return 'text-success'
  return run.value.fitDegree > 0 ? 'text-warning' : ''
})

/** 线路下拉（真实/演示都由当前生效任务提供；按坐标校区分组，本校区优先） */
const routeGroups = computed(() => groupRoutesByCampus(activeLines.value, realProfile.value?.campusName))
/**
 * 🆕 2026-11-03（1.3.6）：**「这个地点的预设」第二级下拉**（用户要求"一个点位可以创建多个预设，
 * 跑步选择路径的时候可以进行选择"）。
 *
 * 三级关系（都要说清，否则用户不知道哪个说了算）：
 *   ① 「线路」下拉 = **地点**（`run.lineId`，官方线路 / 自由跑用哪条几何 / 本机键）；
 *   ② 「预设」下拉 = **这个地点下的哪一条预设**（本块；选择按 `lineId` 持久化）；
 *   ③ 判据本体在算法层 `resolvePresetForLine()`（纯函数、有单测）——界面与跑步引擎**同源**。
 *
 * ⚠️ 只在"这个地点真有预设"时渲染（没有 ⇒ 与旧版一样：下面照旧提示"这条线路还没描过跑道"）。
 * 🔴 它只决定**本机几何**：提交报文一个字都不变。
 */
const presetChoice = computed(() => presetResolutionFor(run.value.lineId))
const presetItems = computed(() =>
  libEntries.value
    .filter((e) => String(e.lineId) === String(run.value.lineId))
    .map((e) => ({
      title: `${resolveEntryName(e)} —— ${localEntryShapeText(e)}`,
      value: String(e.id),
    })),
)
/**
 * 🆕 2026-11-21（用户要求）：预设下拉**分组**——「程序预设」与「真实路径」两段（小标题带条数），程序预设在前。
 * 为什么两层结构：真实路径预设随使用越攒越多（日期+场次号的长名字），混在手绘跑道里"太多找不过来"。
 * 判据与拆分都走算法层现成函数（`splitRealPathEntries` / `isRealPathEntry`），界面不另写一套；
 * 可选项目保持 `{ title, value }` 原样 ⇒ 探针按标题点选的行为不变（分组头是不可选的 subheader）。
 * 注意 `presetItems`（可选条数）与 `presetMenuItems`（含分组头）是两份：模板里的计数继续用前者。
 * ⚠️ 分组头在本机 Vuetify 3.5 的形状是 `{ type: 'subheader', title }`（`VListChildren` 按 `type === 'subheader'`
 * 渲染成 VListSubheader）——`{ props: { header } }` 形状不生效（实测菜单里根本不渲染，探针 47/51 抓到过）。
 */
const presetMenuItems = computed(() => {
  const own = libEntries.value.filter((e) => String(e.lineId) === String(run.value.lineId))
  const { drawn, real } = splitRealPathEntries(own)
  const menu: Array<Record<string, unknown>> = []
  if (drawn.length) {
    menu.push({ type: 'subheader', title: `程序预设（${drawn.length} 条）` })
    for (const e of drawn) {
      menu.push({ title: `${resolveEntryName(e)} —— ${localEntryShapeText(e)}`, value: String(e.id) })
    }
  }
  if (real.length) {
    menu.push({ type: 'subheader', title: `真实路径（${real.length} 条）` })
    for (const e of real) {
      menu.push({ title: `${resolveEntryName(e)} —— ${localEntryShapeText(e)}`, value: String(e.id) })
    }
  }
  return menu
})
/** 当前地点的**真实路径**预设条数（「随机选一条」按钮的出现判据：≥2 条才有随机意义） */
const realPathPresetCount = computed(
  () => libEntries.value.filter((e) => String(e.lineId) === String(run.value.lineId) && isRealPathEntry(e)).length,
)
/**
 * 🆕 2026-11-21（用户要求）：真实路径池**随机选一条**——省去在长列表里挑的麻烦。
 * 范围 = 当前地点的真实路径预设（程序预设不参与）；均匀随机抽一条后走 `setPresetChoice`
 * 与手动选**同一条持久化路径**（刷新/重开沿用），snackbar 报选中名字 + 事件日志（不含 token，本来就无关）。
 */
const pickRandomRealPathPreset = () => {
  const pool = libEntries.value.filter((e) => String(e.lineId) === String(run.value.lineId) && isRealPathEntry(e))
  if (pool.length < 2) return
  const pick = pool[Math.floor(Math.random() * pool.length)]
  if (!pick) return
  setPresetChoice(run.value.lineId, String(pick.id))
  logInfo('run', '真实路径池随机选预设', { lineId: run.value.lineId, presetId: String(pick.id), pool: pool.length })
  showSnackbar(`已随机选中：${resolveEntryName(pick)}`, 'success')
}
const presetPick = computed({
  get: () => String(presetChoice.value.entry?.id ?? ''),
  set: (v: string) => {
    const id = String(v ?? '').trim()
    if (!id) return
    logInfo('run', '用户改了「预设」', { lineId: run.value.lineId, presetId: id })
    setPresetChoice(run.value.lineId, id)
  },
})
/** 这次实际会被用到的预设（跑步引擎同源判据）；没预设/几何不可用时是 undefined */
const presetEntry = computed(() => presetChoice.value.entry)
/** 用户上次选的预设已不可用（被删/几何不完整）⇒ 界面必须如实说明 */
const presetPreferredUnavailable = computed(() => presetChoice.value.preferredUnavailable)

/** 用户改过名 ⇒ 线路下拉里也显示他起的名字（1.1.9 需求②）。没改过名时返回 undefined，`toSelectItems` 行为逐字不变。 */
const customNameOf = (id: string) => {
  /**
   * ⚠️ 2026-11-03（1.3.6）：**只有这个地点恰好一条预设时**才用它代表整个地点 ——
   * 一个地点多条预设时，"拿哪条预设的名字当地点名字"没有正确答案（选哪条看下一级「预设」下拉）。
   */
  const list = libEntries.value.filter((e) => String(e.lineId) === String(id))
  return list.length === 1 ? list[0]?.customName : undefined
}
const lineItems = computed(() => toSelectItems(routeGroups.value, customNameOf))
/** 选了其他校区线路时的提示（未跨校区为空串） */
const crossCampusWarning = computed(() => warnForSelection(routeGroups.value, run.value.lineId))
const selectedLineName = computed(() => {
  const line = activeLines.value.find((l) => l.pointId === run.value.lineId)
  if (!line) return '—'
  // 改过名就显示改名（用户看的是自己起的名字）；否则保持原来的厂商名口径
  return customNameOf(String(line.pointId))?.trim() || line.pointName || '—'
})
/** 当前选中的线路（含官方路线点列）—— 给「轨迹预览」当参考线用 */
const selectedLine = computed(() => activeLines.value.find((l) => l.pointId === run.value.lineId))

// 线路集变化后校正选中项：
//   - 已选线路仍在新列表里 → **保持不动**（不覆盖用户选择，也不覆盖服务器/缓存给的默认）；
//   - 未选或已选线路消失 → 落到分组默认（本校区第一条）。
watch(
  () => routeGroups.value,
  (g) => {
    if (!g.ordered.length) return
    const stillValid = g.ordered.some((r) => String(r.line.pointId) === String(run.value.lineId))
    if (!stillValid && g.defaultLineId) run.value.lineId = g.defaultLineId
  },
  { immediate: true },
)

// 用户换线路 → 写回任务缓存（刷新页面后保持所选线路）
watch(
  () => run.value.lineId,
  (id) => {
    if (id) persistSelectedLine()
  },
)

// 跑步状态变化 → 记事件日志（开始 / 暂停 / 结算，含结算数值，便于事后核对）
watch(
  () => run.value.status,
  (s, prev) => {
    if (s === prev) return
    const line = activeLines.value.find((l) => l.pointId === run.value.lineId)
    if (s === 'running' && prev === 'idle') {
      logInfo('run', '开始跑步', {
        mode: demoMode.value ? '演示' : '真实',
        lineId: line?.pointId,
        lineName: line?.pointName,
        speed: run.value.speed,
      })
    } else if (s === 'paused') {
      logInfo('run', '暂停', { km: Number((run.value.distanceM / 1000).toFixed(2)) })
    } else if (s === 'running' && prev === 'paused') {
      logInfo('run', '继续', { km: Number((run.value.distanceM / 1000).toFixed(2)) })
    } else if (s === 'finished' && run.value.result) {
      const r = run.value.result
      logInfo('run', '结算完成（本地预判）', {
        km: Number(r.km.toFixed(2)),
        durationSeconds: r.durationSeconds,
        fitDegree: r.fitDegree,
        paceSecPerKm: Math.round(r.durationSeconds / Math.max(0.01, r.km)),
        steps: r.stepsSubmitted,
        hardPass: r.check.pass,
        problems: r.check.problems,
      })
      if (!r.check.pass) logWarn('run', '硬性自检未通过', { problems: r.check.problems })
    }
  },
)

/**
 * 🆕 **自由跑目标距离**（2026-09-20，1.1.12 需求①）：
 *   · 阳光下跑的里程由任务决定（`task.mileage`），自由跑没有任务 ⇒ 由用户在这里设定；
 *   · 输入框走**本地文本态**：`@change`（失焦/回车）才归一化落盘 —— 否则用户打到一半
 *     （例如刚键入 `1`、还没打 `0`）就被夹紧成 0.5，看着像"数字乱跳"；
 *   · 归一化与落盘**全部交给 `setFreeRunKm`**（纯函数 `clampFreeRunKm` + localStorage），
 *     页面不自己判合法性（判据：**同一个数字只能有一处说了算**）。
 *   · 圈数/时长只是**提示**（按你描的那条跑道的车道周长与当前配速估），不改任何提交口径。
 */
const freeKmText = ref(formatFreeRunKm(freeRunKm.value))
watch(freeRunKm, (v) => {
  freeKmText.value = formatFreeRunKm(v)
})
const applyFreeKm = (raw: unknown) => {
  const km = setFreeRunKm(raw)
  freeKmText.value = formatFreeRunKm(km)
}
/**
 * 所选跑道"一圈多长"（米）：没描过/几何不足时为 0（界面据此不显示"约几圈"）。
 *
 * 🆕 2026-09-22（审计 B2）：**带 `freeShape`（路径编辑器画的）的条目，一圈 = 画的圈**
 *    —— 它的内外圈只是"给旧版本看的占位几何"，若拿占位几何去 `laneLoop` 插值，
 *    算出来的"一圈"既不是用户画的圈、也和跑步页用的 `lapLengthM` 对不上（圈数会互相打架）。
 *    ⚠️ 判据：**"一圈多长"只允许有一个来源**，与 `run.lapLengthM` 同一基准（`freePathLapLengthM`）。
 *
 * 🔴 2026-09-29（issue #13 实测踩到）：**不能只按 `run.lineId` 找条目**。
 *    "服务端未下发线路"的任务里 `run.lineId` 是**空串**（`applyToRunner` 只从官方 `runPointList` 里选，
 *    这类任务列表为空 ⇒ 永远选不出东西）⇒ 老写法 `find(lineId === '')` 恒落空 ⇒ 界面报
 *    "这条几何还没有可用的一圈长度"，而**跑步引擎明明会用 `freeRouteEntry` 那条几何**（两处口径分叉）。
 *    现在：**先按 `run.lineId` 找**（官方线路任务逐字不变），找不到且本任务"未下发线路"时
 *    **回落到这次真正会用的那条**（`freeRouteEntry`，与引擎同源）。
 */
const selectedLaneLengthM = computed(() => {
  // 🆕 2026-11-03（1.3.6）：按**这次真要跑的那条预设**算（与引擎 `geometryEntryFor` 同源）
  const byLineId = presetEntry.value ?? libEntries.value.find((x) => String(x.lineId) === String(run.value.lineId))
  const e = byLineId ?? (routeIsFree.value ? freeRouteEntry.value : undefined)
  if (!e) return 0
  const freeLap = freePathLapLengthM(e.freeShape)
  if (freeLap > 0) return freeLap
  if (e.outer.length < 3 || e.inner.length < 3) return 0
  const loop = laneLoop({ outer: e.outer, inner: e.inner }, laneRatioFor(e.laneNo ?? 3, e.laneCount ?? 6), 240)
  return loop.length >= 3 ? ringLengthM(loop) : 0
})
const freeRunLaps = computed(() => estimateLaps(freeRunKm.value, selectedLaneLengthM.value))
const freeRunSeconds = computed(() => estimateFreeRunSeconds(freeRunKm.value, run.value.paceSecPerKm))

// ---------------------------------------------------------------- 🆕 2026-11-03（1.3.6 需求②）每轮换圈
/**
 * **"换圈图"能用在这次跑步上吗**（唯一判据）。
 *
 * 用户口径："用户选择「由我的场地生成的包含内外圈信息以及相关数据的预设」，先选择一次配速生成初始版本…
 *  （注：由真实数据导出的相关路径**不参与**该步骤）"
 *
 * 所以判据是：**这次真的要用的那条预设是"内外双圈"几何**（有 `outer`/`inner` 各 ≥3 点、且**没有** `freeShape`）。
 *   · 有 `freeShape`（研途健行画的圈/折线、以及以后由真实轨迹导出的路径）⇒ **不参与**（它们没有"道"）；
 *   · 没描过 / 几何不够点 ⇒ 不参与（开跑本来就过不去）。
 * ⚠️ 与跑步引擎 `composables/demo/runner.ts` 里那段 `ringsForPlan` **同一判据**，不许出现第二套。
 */
const lanePlanEntry = computed(() => presetEntry.value ?? (routeIsFree.value ? freeRouteEntry.value : undefined))
const lanePlanSupports = computed(
  () =>
    Boolean(lanePlanEntry.value) &&
    !lanePlanEntry.value?.freeShape &&
    (lanePlanEntry.value?.outer.length ?? 0) >= 3 &&
    (lanePlanEntry.value?.inner.length ?? 0) >= 3,
)
/**
 * 🆕 2026-11-04（真实路径流程 =「选择路径 → 检验 → 提交」）：
 * **这次真要用的那条预设是不是"真实路径导出"**（判据 = 预设带 `realPath` 元信息，与引擎同一条 `lanePlanEntry`）。
 * 是 ⇒ 不模拟：按钮变成「结算（真实路径）」，轨迹取导出点列（🆕 2026-11-27 起先做尾部修剪），
 *    里程按修剪后实测，配速/用时按
 * 「随机值 → 归档真实用时 → 用户所选档位点」三级取值（`runner.start` 同口径）。
 */
const isRealPathRun = computed(() => Boolean(lanePlanEntry.value?.realPath))
/**
 * 🆕 2026-11-18（用户口径）：**真实路径的配速来源**。
 * ① 归档里有那场真实跑的用时（`usedTime` + `km`）⇒ 结算用归档值（`resolveRealPathPace`）；
 * ② 没有 ⇒ 用用户所选**档位点**（区间四等分）；此时下方那个「随机」按钮在该档位段内抽一个
 *   （例：不是 6'00"，而是 6'11"）。
 */
const realPathMetaNow = computed(() => lanePlanEntry.value?.realPath)
/**
 * 这条真实路径的**里程**（km）。
 * 🔄 2026-11-24（用户口径"对于真实路径直接计算即可"）：**优先按点列实测**（几何就是这次要提交的轨迹），
 *    归档里的 `km` 只是服务端当时报的数（与点列可能差几十米），实测算不出才回退它、再回退任务里程。
 */
const realPathKm = computed(() => {
  /**
   * 🆕 2026-11-27（用户口径"起点和终点左右的数据点进行修剪…在计算配速之前发生"）
   * ＋ 🆕 2026-11-28（"加插值算法…数据点发生变化"）：
   * **修剪 + 重采样后的里程是唯一的结算口径**（引擎用它算配速/时长）⇒ 界面显示必须读同一份，
   * 否则又变成"界面说 3.27 km、实际按 2.86 km 结算"。
   */
  const plan = run.value.realPathPlan
  if (plan && plan.entryId === String(lanePlanEntry.value?.id ?? '') && plan.finalKm > 0.05) return plan.finalKm
  const shape = lanePlanEntry.value?.freeShape
  const pts = shape?.kind === 'curve' ? shape.points : []
  const measured = pathLengthMeters(pts as { latitude: number; longitude: number }[]) / 1000
  if (measured > 0.05) return Number(measured.toFixed(3))
  const km = Number(realPathMetaNow.value?.km)
  if (Number.isFinite(km) && km > 0) return km
  return taskMileageKm.value || YTU_TARGET_KM_FALLBACK
})


/**
 * 🆕 2026-11-24（用户口径）：**界面算配速档位用的计划里程**。
 *   · 真实路径 ⇒ 点列实测（与结算完全同一个数）；
 *   · 模拟路径 ⇒ 「超跑系数中值」预估（`previewPlannedKm`，结算时仍用真随机超跑值，差 1~2%）。
 */
const pacePlanKmForUi = computed(() => {
  if (isRealPathRun.value) return realPathKm.value
  /**
   * 研途健行页上方显示的是**目标里程**（用户自己设的那个数），档位就按它算 —— 与那一块的
   * 「任务允许区间」文案同源；官方线路任务没有这块文案，用超跑预览更贴近结算时的实际里程。
   */
  if (routeIsFree.value) return ytuTargetKmForUi.value || YTU_TARGET_KM_FALLBACK
  return previewPlannedKm(taskMileageKm.value || YTU_TARGET_KM_FALLBACK)
})
/**
 * 🆕 2026-11-24：**界面档位用的配速区间** —— 以时间窗为主（时长要求 ÷ 里程），速度窗只兜底。
 * 与跑步引擎 `runPaceWindow` 同一个函数，所以"界面显示的档位"就是"结算会用的段"。
 */
const paceWindowForUi = computed(() =>
  runPaceWindow(
    {
      requiredKm: pacePlanKmForUi.value,
      minSpeedKmh: activeTask.value?.minSpeed,
      maxSpeedKmh: activeTask.value?.maxSpeed,
      minMinutes: activeTask.value?.minTime,
      maxMinutes: activeTask.value?.maxTime,
    },
    pacePlanKmForUi.value,
  ),
)
/**
 * 🆕 2026-12-06（用户口径「配速换成滑杆」）：滑杆两端 = 本次任务允许区间（整数秒）；
 * 区间不可用时退回固定 `4'00"~10'00"`（`bounded=false`，界面据此换一句文案）。
 */
const paceBounds = computed(() => paceSliderBounds(paceWindowForUi.value))
/** 滑杆当前位置（**始终夹在范围内**：任务变了、记忆值越界都由 `pickInitialPace` 先算好） */
const paceSliderValue = computed(() => clampPaceToBounds(run.value.paceSecPerKm, paceWindowForUi.value))
/** 「上次配速越界取中点」这类提示（空串 = 不显示） */
const pacePickNote = ref('')
/** 按时长窗生成、但时长窗与任务速度窗不一致时的一句如实说明（空串 = 不用提醒） */
const paceWindowNote = computed(() => paceWindowCrossNote(paceWindowForUi.value))
const realPathHasRecordedTime = computed(() => {
  const meta = realPathMetaNow.value
  const seconds = parseDuration(meta?.usedTime ?? '')
  return seconds > 0 && Number(meta?.km) > 0
})
/**
 * 🆕 2026-12-06（用户口径「拖动才覆盖归档」）：真实路径的配速到底用哪一份，按三条优先级说清楚 ——
 *   ① 用户拖过滑杆 ⇒ 用他拖的值（`realPathPaceSeconds`）；
 *   ② 否则有归档用时 ⇒ 用归档；
 *   ③ 都没有 ⇒ 用滑杆上的初始值。
 */
const realPathPaceSourceText = computed(() => {
  if (Number(run.value.realPathPaceSeconds ?? 0) > 0) return '你拖的滑杆值（覆盖归档）'
  return realPathHasRecordedTime.value ? '归档记录（那场真跑的用时）' : '滑杆初始值（这条路径没带真实用时）'
})
/**
 * 用户拖动滑杆（松手时）—— 三条动作，缺一条都会出问题：
 *   ① 记进「上次配速」（用户口径：**只有他亲手拖才写**记忆）；
 *   ② 真实路径写进 `run.realPathPaceSeconds`：否则结算会重新用归档用时盖掉他拖的值
 *      （用户 2026-12-06 口径「拖动才覆盖归档」）；
 *   ③ 清掉越界提示（他已经自己选好了）。
 */
const onPaceSlideEnd = () => {
  const pace = paceSliderValue.value
  setPaceMemory(pace)
  if (isRealPathRun.value) run.value.realPathPaceSeconds = pace
  pacePickNote.value = ''
  logInfo('run', '配速滑杆：用户拖动', { paceSecPerKm: pace, km: pacePlanKmForUi.value })
}

/**
 * 拖动过程中只写内存值（不落盘、不碰 `realPathPaceSeconds`）——
 * 落盘留给松手（`onPaceSlideEnd`），否则一次拖动会写几十次 localStorage。
 */
const onPaceSlide = (v: unknown) => {
  run.value.paceSecPerKm = clampPaceToBounds(v, paceWindowForUi.value)
}

/**
 * 「换一个」：**在当前值所在的整分钟桶内**重抽一个（用户口径「5 分配周围」）。
 * 真实路径同时写 `realPathPaceSeconds`（等同原来那个「随机配速」按钮的作用）。
 */
const rerollPace = () => {
  const pace = rerollPaceInBucket({
    currentSec: run.value.paceSecPerKm,
    window: paceWindowForUi.value,
    rng: Math.random,
  })
  run.value.paceSecPerKm = pace
  if (isRealPathRun.value) run.value.realPathPaceSeconds = pace
  pacePickNote.value = ''
  setPaceMemory(pace)
  logInfo('run', '配速：用户点「换一个」', { paceSecPerKm: pace })
}

/**
 * **进入任务时生成滑杆初始值**（用户口径「下次自动摆到 5'XX」）。
 *
 * 触发条件：换任务 / 换线路 / 换真实路径预设 / 区间变化（里程或时间要求变了）。
 * ⚠️ 正在跑或暂停时**不动**（否则会改掉这一笔已定的配速）。
 * ⚠️ 用签名去重：同一组条件只算一次，避免任何无关重渲染把用户拖好的值冲掉。
 */
const pacePickSignature = ref('')
const applyInitialPace = () => {
  if (run.value.status === 'running' || run.value.status === 'paused') return
  const sig = [
    activeTask.value?.taskId ?? '',
    activeTask.value?.paperId ?? '',
    pacePlanKmForUi.value.toFixed(2),
    String(paceBounds.value.min),
    String(paceBounds.value.max),
    isRealPathRun.value ? 'realpath' : 'sim',
    run.value.lineId,
  ].join('|')
  if (sig === pacePickSignature.value) return
  pacePickSignature.value = sig
  const pick = pickInitialPace({
    rememberedSec: paceMemorySec.value,
    window: paceWindowForUi.value,
    rng: Math.random,
  })
  run.value.paceSecPerKm = pick.paceSecPerKm
  /** 新初始值 ≠ 用户拖过的那笔 ⇒ 归档重新生效（用户口径「不拖就用归档」） */
  run.value.realPathPaceSeconds = undefined
  pacePickNote.value = pick.note
}


/** 这个预设的道数 / 基准道次（换圈图的 Y 轴范围与 y0） */
const lanePlanLaneCount = computed(() => Number(lanePlanEntry.value?.laneCount ?? 0) || DEFAULT_LANE_COUNT)
const lanePlanBaseLane = computed(() => {
  const raw = Number(lanePlanEntry.value?.laneNo ?? 0) || DEFAULT_LANE_NO
  return Math.min(lanePlanLaneCount.value, Math.max(1, raw))
})
/**
 * **这次要跑多少公里**（换圈图算圈数用）—— 与引擎同源：
 *   自由跑看 `freeRunKm`；阳光跑看任务里程（研途健行类可用 `ytuTargetKm` 覆盖）。
 */
const lanePlanTargetKm = computed(() => {
  if (isFreeRun.value) return Number(freeRunKm.value) || 0
  if (routeIsFree.value) return Number(ytuTargetKmForUi.value) || 0
  return Number(taskMileageKm.value) || 0
})
/** 一圈多长（米）—— 与引擎用的是同一个 `selectedLaneLengthM` */
const lanePlanLapM = computed(() => selectedLaneLengthM.value)
/** **圈数 n**（向上取整）—— 用户口径："先计算出大约奔跑圈数，向上取整 n" */
const lanePlanLaps = computed(() => lapCountForKm(lanePlanTargetKm.value, lanePlanLapM.value))
/** **每圈平均用时 T**（秒）—— 由当前配速与一圈长度算，界面与引擎同一算式 */
const lanePlanLapSeconds = computed(() => lapSecondsForPace(run.value.paceSecPerKm, lanePlanLapM.value))
/**
 * 换圈图里的控制点（**按当前圈数归一化**）。
 * 存下来的图可能是在别的圈数下画的（例如用户改了自由跑距离）⇒ `normalizeLanePoints` 会
 * 截断/补齐到当前 n（**不另存一份**，避免"界面显示 8 圈、引擎按 6 圈跑"）。
 */
const lanePlanPoints = computed(() =>
  normalizeLanePoints(lanePlan.value?.points ?? [], {
    laps: lanePlanLaps.value,
    baseLane: lanePlanBaseLane.value,
    laneCount: lanePlanLaneCount.value,
  }),
)
/** 剖面校验（斜率 ≤1 道/圈、道次在范围内）—— 界面与引擎同判据 */
const lanePlanCheck = computed(() =>
  checkLaneProfile(
    { points: lanePlanPoints.value, laps: lanePlanLaps.value, laneCount: lanePlanLaneCount.value, baseLane: lanePlanBaseLane.value },
    lanePlanLapSeconds.value,
  ),
)
/** 逐圈道次的一句话（用户一眼看出"这次每圈在第几道"） */
const lanePlanText = computed(() =>
  laneProfileText(lanePlanPoints.value, lanePlanLaps.value, lanePlanLaneCount.value),
)
/** 用户拖完控制点后回写（只存 points；laps 一并记下，便于下次归一化） */
const onLanePlanUpdate = (next: { u: number; lane: number }[]) => {
  setLanePlan({ laps: lanePlanLaps.value, points: next })
}
/** 点「生成初始版本」：y0 = 预设道次，之后每圈 ±1 道以内随机游走（保证斜率达标） */
const generateLanePlan = () => {
  const points = defaultLanePoints(
    { laps: lanePlanLaps.value, baseLane: lanePlanBaseLane.value, laneCount: lanePlanLaneCount.value },
    newRunSeed(),
  )
  setLanePlan({ laps: lanePlanLaps.value, points })
  logInfo('run', '生成初始换圈图', {
    laps: lanePlanLaps.value,
    laneSeconds: Math.round(lanePlanLapSeconds.value),
    baseLane: lanePlanBaseLane.value,
    laneCount: lanePlanLaneCount.value,
  })
  showSnackbar(`已按 ${lanePlanLaps.value} 圈生成初始换圈图（起始第 ${lanePlanBaseLane.value} 道）：拖动圆点改成你想跑的走法`, 'info')
}
/** 点「关掉换圈图」：回到旧口径（整圈恒定在预设那道 + 每圈小幅随机漂移） */
const clearLanePlan = () => {
  setLanePlan(null)
  showSnackbar('已关掉换圈图：这次跑图回到「整圈恒定在预设道次」（旧口径）', 'info')
}
/**
 * 🆕 2026-11-03（用户要求"跑圈设置用二态滑块决定是否开启换圈"）：
 * **开关就是这个状态**（`lanePlan !== null`），不另造一份布尔量 —— 两份状态迟早会分叉。
 *   · 开 ⇒ 立刻按当前圈数/道次生成一张初始换圈图（用户可再拖）；
 *   · 关 ⇒ 清掉换圈图，回到旧口径。
 * ⚠️ 几何量不出一圈长度时**不许开**（`lanePlanLapM === 0`）：那时 `n` 会被算成 1，生成的图没有意义。
 */
const lanePlanEnabled = computed({
  get: () => Boolean(lanePlan.value),
  set: (on: boolean) => {
    if (on) {
      if (!(lanePlanLapM.value > 0)) {
        showSnackbar('这条预设量不出一圈多长（几何不完整）⇒ 换圈开不了；先去「跑道编辑」把内外圈描好', 'warning')
        return
      }
      generateLanePlan()
      return
    }
    clearLanePlan()
  },
})
/**
 * 🆕 2026-11-04（用户口径"彻底去掉再次评测"）：改图/改参数后**重跑「开始跑步」**即按新设置重新生成
 * —— 不再有独立的「按这张图重新模拟」按钮（原 `resimulateWithPlan` 已删）。
 * 流程固定为线性的「选择预设 → 调配参数 → 模拟 → 检验 → 真实提交」。
 */
/** GPS 抖动度滑杆（0~2 m，步长 0.1）：本地文本态没必要 —— 滑杆本身就是归一化好的值 */
const jitterModel = computed({
  get: () => Number(jitterSigmaM.value),
  set: (v: number) => {
    setJitterSigmaM(v)
  },
})

// 🆕 2026-11-30（用户口径「配速曲线 + 两个滑杆」）：四个控件都走 composable 的 setter（唯一归一化出口）
const paceCurveItems = PACE_CURVES.map((c) => ({ title: c.label, value: c.id }))
const paceCurveNote = computed(() => PACE_CURVES.find((c) => c.id === paceCurve.value)?.note ?? '')
/** 玻璃下拉交回 `string | null`（清空 = null，不写回） */
const onPickPaceCurve = (next: string | null) => {
  if (next) setPaceCurve(next)
}

const paceCurveModel = computed({
  get: () => paceCurve.value,
  set: (v: string) => {
    setPaceCurve(v)
  },
})
const paceCurveDepthModel = computed({
  get: () => Number(paceCurveDepth.value),
  set: (v: number) => {
    setPaceCurveDepth(v)
  },
})
const speedJitterModel = computed({
  get: () => Number(speedJitter.value),
  set: (v: number) => {
    setSpeedJitter(v)
  },
})
const speedRhoModel = computed({
  get: () => Number(speedRho.value),
  set: (v: number) => {
    setSpeedRho(v)
  },
})
/** 「恢复默认」= 回到 `flat` / 默认幅度 / 默认抖动（不影响 GPS 抖动度与换圈图） */
const restorePaceCurveDefaults = () => {
  setPaceCurve(DEFAULT_PACE_CURVE)
  setPaceCurveDepth(PACE_CURVE_DEPTH_DEFAULT)
  setSpeedJitter(SPEED_JITTER_DEFAULT)
  setSpeedRho(SPEED_RHO_DEFAULT)
}

// ---------------------------------------------------------------- 🆕 2026-11-03 本地拟合度质量闸
/**
 * **本地校验：拟合度 < 0.6 就不许提交，要求重新生成**（用户 2026-11-03 要求）。
 *
 * 判据本体在纯模块 `utils/mp/localFitGate.ts`（有单测），这里只做"接到界面上"：
 *   · **只在结算之后判**（`run.result.fitDegree`）—— ⚠️ 跑到一半的 `run.fitDegree` 是**按已显示的点**算的，
 *     开跑那一刻只有 1 个点、拟合度天然接近 0，拿它判会**一开跑就假红**；
 *   · 未下发线路的任务（研途健行）与读不出拟合度的情况 ⇒ 闸**不适用**（判据在纯函数里，界面不另写一套）；
 *   · 通过/不通过都用**纯函数给的那句话**，界面不自己造措辞（避免"界面说通过、闸说不过"）。
 */
const localFitGate = computed(() =>
  evaluateLocalFitGate({
    fitDegree: run.value.status === 'finished' ? (run.value.result?.fitDegree ?? null) : null,
    task: activeTask.value,
  }),
)
/** 本次结算被本地闸拦下（界面据此禁提交 + 就地说明） */
const localFitBlocked = computed(() => localFitGate.value.applies && !localFitGate.value.ok)
/**
 * 🆕 2026-11-03（用户要求"文字注解别混乱"）：**"现在为什么不能提交"的一句话摘要**。
 *
 * 只列**下面真会渲染出解释块**的那几条（口径与各块的 `v-if` 一一对应）—— 这样"原因见下方"的数字/词
 * 永远不会和实际渲染对不上；"还没结算"这种没有解释块的状态，单独说一句。
 */
const submitBlockedLabels = computed(() => {
  const out: string[] = []
  if (!realReady.value && !demoMode.value) out.push('尚未读取真实数据')
  if (!gateStatus.value.allow) out.push('提交门禁未通过')
  if (localFitBlocked.value) out.push('本地质量闸未通过')
  if (freeRunBlocked.value) out.push('自由跑未开通')
  if (dailyQuotaBlocked.value) out.push('今日次数已用完')
  return out
})
const submitBlockedNote = computed(() => {
  const labels = submitBlockedLabels.value
  if (labels.length) return `现在不能提交：${labels.join(' · ')}（逐条见下方）`
  if (run.value.status !== 'finished') return '现在不能提交：还没有结算出数据（先「开始跑步」→ 跑完/结束并结算）'
  return ''
})
/**
 * 「重新生成」＝ 清掉这次结算、按**当前设置**再生成一条（换圈图 / GPS 抖动度 / 预设都照现在这份）。
 * 与 `doStart()` 同一入口（口径只有一处），只是先把上一次的结算与轨迹清干净。
 */
/**
 * 🆕 2026-11-27：**重置 = 一次重新载入** ⇒ 真实路径的尾部修剪跟着重抽
 * （同一预设连着交两笔也不会是同一条轨迹/里程）。
 */
const doReset = () => {
  reset()
  redrawRealPathPlan()
}
const regenerateRun = () => {
  reset()
  run.value.runType = tabRunType.value
  /** 🆕 2026-11-27：重新生成也算一次「载入」⇒ 重抽尾部修剪（否则重跑出来的还是同一条） */
  redrawRealPathPlan()
  start()
  logInfo('run', '本地校验未通过 ⇒ 重新生成轨迹', {
    fitDegree: run.value.result?.fitDegree ?? null,
    threshold: localFitGate.value.threshold,
  })
  showSnackbar('已按当前设置重新生成一条轨迹 —— 结算后请再看一次本地校验', 'info')
}

/**
 * 「开始跑步」交给 `GlassActionButton` 的动作入口（2026-12-13）。
 * 它把返回值当 promise 等 —— `doStart` 是同步的，包一层就够了（状态当场推到 running，
 * 这颗按钮随即被「暂停/结束」替换，不会闪 success 文案）。
 */
const startRunAction = () => doStart()

const speedItems = [
  { value: 1, label: '1× 实时（3.4km 约 21 分钟）' },
  { value: 10, label: '10×（约 2 分钟）' },
  { value: 60, label: '60×（约 21 秒）' },
  { value: 600, label: '600×（约 2 秒，看结果用）' },
]

/**
 * 玻璃下拉（`GlassSelect`）的三份接线（2026-12-10 用户口径：右栏这几个下拉都换成玻璃的）。
 *
 * 为什么需要映射：`toSelectItems` / `presetMenuItems` 里带"分组标题"项（没有 value、不可选），
 * 而玻璃下拉只有 `{ title, value, disabled }` 三件套 ⇒ 给分组项一个占位 value + `disabled: true`，
 * 让它以灰条出现在列表里（选不动），分组这层信息不至于消失。
 */
const toGlassItems = (items: ReadonlyArray<{ title?: unknown; value?: unknown; props?: unknown; type?: unknown }>) =>
  items.map((it, i) => {
    const p = it.props as { disabled?: boolean } | undefined
    return {
      title: String(it.title ?? ''),
      value: typeof it.value === 'string' && it.value ? it.value : `__group_${i}`,
      disabled: Boolean(p?.disabled) || it.type === 'subheader',
    }
  })

const lineSelectItems = computed(() => toGlassItems(lineItems.value))
const presetSelectItems = computed(() => toGlassItems(presetMenuItems.value))
/** 模拟倍速的 `value` 是数字，玻璃下拉只收字符串 ⇒ 摊成 `String(n)`，选回来再 `Number()` */
const speedSelectItems = computed(() => speedItems.map((s) => ({ title: s.label, value: String(s.value) })))

/** 分组占位项不可选（防一手：组名万一被当作值传回来） */
const isGroupValue = (v: string) => v.startsWith('__group_')

const onPickLine = (next: string | null) => {
  if (next && !isGroupValue(next)) run.value.lineId = next
}
const onPickPreset = (next: string | null) => {
  if (next && !isGroupValue(next)) presetPick.value = next
}
const onPickFreeRoute = (next: string | null) => {
  if (next) freeRoutePick.value = next
}
const onPickSpeed = (next: string | null) => {
  const n = Number(next)
  if (Number.isFinite(n) && n > 0) run.value.speed = n
}
// ---------- 🆕 2026-09-29（GitHub issue #13）：研途健行的"路径与配速设置" ----------
/**
 * 本次判定的任务是不是**服务端未下发线路**的那种（研究生院「研途健行」）。
 * 判据与门禁/自检/引擎**同源**：`routeRequirementOf(task).kind === 'free'`（上面已算好的 `routeIsFree`）。
 * ⚠️ 通用条件，不是白名单：任何学校只要任务没下发线路，都走这一套（用户 2026-09-29 确认）。
 */
const isYtuTab = computed(() => runTab.value === 'ytu')
/**
 * 「识别到的是什么任务」给人看的一句话（**只报实际读到的字段**，读不到就如实说读不到）。
 *
 * ⚠️ 不许写死"研途健行"：判据是通用的（任何"未下发线路"的任务都走这一套），
 *    研究生院那条只是其中一个实例 —— 所以这里按实际读到的任务名/学校组装。
 */
const ytuTaskLabel = computed(() => {
  const name = String(activeTask.value?.paperName ?? '').trim()
  const school = String(realProfile.value?.schoolName ?? '').trim()
  if (name && school) return `${name} · ${school}`
  if (name) return name
  if (school) return school
  return '任务名未读到'
})
/**
 * 这一页是不是**阳光跑那一套**（`sunrun` 或 `ytu` 小标签）。
 *
 * ⚠️ 必须按"**排除自由跑**"来写，而不是 `runTab === 'sunrun'`：
 *    新增 `ytu` 小标签之后，`=== 'sunrun'` 会让研途健行页**整个跑错分支**
 *    （与 `isFreeTab` 是同一个坑的另一半，见 2026-09-20 那条纪律：
 *     **路由判定读"末段 / 参数"，并且要覆盖所有合法的末段**）。
 */
const isSunRun = computed(() => !isFreeTab.value)
/**
 * 右侧栏「当前模式」要显示的名字（用户 2026-09-29 反馈：研途健行页当时显示的还是"阳光跑"）。
 *
 * ⚠️ 三者的**提交口径**只有两种：自由跑 `runType=1`，其余 `runType=0`；
 *    但「对用户显示的模式名」有三种 —— **别把"显示名"和"提交口径"混成一个概念**
 *    （混了就会出现"显示对了、提交错了"这类事故；判据仍是 `isFreeTab`）。
 */
const runModeLabel = computed(() => (isFreeTab.value ? '自由跑' : isYtuTab.value ? '研途健行' : '阳光跑'))
const runModeIcon = computed(() => (isFreeTab.value ? 'mdi-run' : isYtuTab.value ? 'mdi-map-marker-path' : 'mdi-white-balance-sunny'))
/** 用户画的这条路径是"圈型"还是"折线型"（只影响措辞；判据仍来自本机几何） */
const freeModeLabelForPath = computed(() => (freePathLapLengthM(freeRouteEntry.value?.freeShape) > 0 ? '圈型：绕一圈' : '折线型：一去一回'))
/** 任务下发的里程（公里）；缺失/为 0 ⇒ 0（界面据此说"任务没给里程"） */
const taskMileageKm = computed(() => Number(activeTask.value?.mileage ?? 0) || 0)

/**
 * 🆕 2026-11-27（用户口径）：**这次真实路径的"要求里程"**（km）—— 修剪的下限就按它算。
 *   · 阳光跑 / 研途健行 ⇒ 任务里程（`ytuTargetKm` 覆盖值时以它为准，与引擎 `clampYtuTargetKm` 同源）；
 *   · 自由跑 ⇒ 目标距离（`freeRunKm`，没有"课程要求"可对照时按它）。
 */
const realPathRequiredKm = computed(() =>
  isFreeRun.value
    ? Number(freeRunKm.value) || 0
    : clampYtuTargetKm(ytuTargetKm.value ?? taskMileageKm.value ?? 0, taskMileageKm.value || YTU_TARGET_KM_FALLBACK),
)

/**
 * 🆕 2026-11-27（用户口径"具体的裁剪数量是随机的…每次载入重随机"）
 * ＋ 🆕 2026-11-28（"只截断末尾"＋"加插值算法，让轨迹和原版差不多但数据点变化"）：
 * **重抽一次几何计划（尾部修剪 + 重采样）**，写进共享状态（引擎与界面读同一份）。
 * 判据与随机全在纯模块 `planRealPathGeometry`；这里只负责"什么时候抽"：
 * 进页面 / 换预设 / 改要求里程 / 点「重置」/ 点「重新生成」—— 都是"载入"这一侧，
 * 「结算」那一侧不重抽（否则界面显示的里程与结算用的里程会分叉）。
 * ⚠️ 跑动中（`running`/`paused`）不重抽：那一笔的轨迹已经定下来了，抽了只会让界面与结算分叉。
 */
const redrawRealPathPlan = () => {
  if (run.value.status === 'running' || run.value.status === 'paused') return
  const entry = lanePlanEntry.value
  const curve = entry?.freeShape?.kind === 'curve' ? entry.freeShape.points : []
  if (!entry?.realPath || curve.length < 2) {
    run.value.realPathPlan = null
    return
  }
  run.value.realPathPlan = planRealPathGeometry(
    curve.map((p) => ({ latitude: Number(p.latitude), longitude: Number(p.longitude) })),
    { entryId: String(entry.id ?? ''), requiredKm: realPathRequiredKm.value },
  )
}
/** 调试面板开关 */
const planDebugOpen = ref(false)
/** 原始点列（未修剪、未重采样）—— 调试面板拿它当基准画"全量轨迹" */
const realPathRawPoints = computed<{ latitude: number; longitude: number }[]>(() => {
  const shape = lanePlanEntry.value?.freeShape
  const pts = shape?.kind === 'curve' ? shape.points : []
  return pts.map((p) => ({ latitude: Number(p.latitude), longitude: Number(p.longitude) }))
})

/** 界面**短行**（一行报完：重采样点数 / 是否裁尾 / 结算里程） */
const realPathTrimNote = computed(() => (isRealPathRun.value ? realPathPlanShortText(run.value.realPathPlan) : ''))
/** 悬停里的**完整原因**（没裁时为什么没裁、抽到的下限是多少，都在这儿） */
const realPathTrimDetail = computed(() => (isRealPathRun.value ? realPathPlanText(run.value.realPathPlan) : ''))

watch(
  /** 🆕 2026-11-27：换预设 / 改要求里程都重抽一次尾部修剪（`immediate` ⇒ 进页面就有一条可结算的） */
  [() => lanePlanEntry.value?.id, () => realPathRequiredKm.value],
  () => {
    if (run.value.realPathPaceSeconds) run.value.realPathPaceSeconds = undefined
    redrawRealPathPlan()
  },
  { immediate: true },
)
/**
 * **本次的目标里程**（公里）= `ytuTargetKm`（用户设过）否则任务的 `mileage`，再过唯一归一化入口。
 * 它与跑步引擎 `runner.start()` 用的**是同一个函数、同一个来源**（否则"界面说 2.40、实际跑 3.00"）。
 */
const ytuTargetKmForUi = computed(() =>
  clampYtuTargetKm(ytuTargetKm.value ?? taskMileageKm.value ?? 0, taskMileageKm.value || YTU_TARGET_KM_FALLBACK),
)
/** 是不是"用户改过目标里程"（界面据此显示"与任务里程不同"的如实提示） */
const ytuKmOverridden = computed(() => ytuTargetKm.value !== null && Math.abs(ytuTargetKm.value - taskMileageKm.value) > 0.005)
/** 输入框的本地文本态（⚠️ 与自由跑同一个理由：打一半就被夹紧会很难受，`@change` 才提交） */
const ytuKmText = ref(formatYtuTargetKm(ytuTargetKmForUi.value, taskMileageKm.value || YTU_TARGET_KM_FALLBACK))
/** 输入框的本地文本态（圈数；留空 = 自动） */
const ytuLapsText = ref(ytuLaps.value === null ? '' : String(ytuLaps.value))
/**
 * 目标里程的文本态**跟着真实值走**（换任务 / 恢复缓存 / 按圈数换算都会改真实值）。
 *
 * ⚠️ 判据是"**文本态解析出来的数与真实值不同**"（而不是"文本串不同"）——
 *    否则每敲一个字符都会被格式化回写（用户永远打不完 `2.` 这种中间态）。
 */
watch(ytuTargetKmForUi, (km) => {
  const fb = taskMileageKm.value || YTU_TARGET_KM_FALLBACK
  if (Math.abs(clampYtuTargetKm(ytuKmText.value, fb) - km) > 0.005) ytuKmText.value = formatYtuTargetKm(km, fb)
})
/** 圈数文本态同上：只在"真实值"与"文本解析值"不一致时才回写 */
watch(ytuLaps, (laps) => {
  if (normalizeYtuLaps(ytuLapsText.value) !== laps) ytuLapsText.value = laps === null ? '' : String(laps)
})
/**
 * 开跑前预览用的种子：**每次进页/换任务换一个** —— 这样"本次将生成"不是一个固定值，
 * 但也不会因为界面每次重算而乱跳（同一次任务里看到的数才是稳定的）。
 */
const ytuPreviewSeed = ref(newRunSeed())
watch([() => activeTask.value?.taskId, () => activeTask.value?.paperId, () => activeTask.value?.mileage], () => {
  ytuPreviewSeed.value = newRunSeed()
})

/**
 * 🆕 2026-12-06：**进入任务时生成滑杆初始值**的注册点。
 *
 * ⚠️ 必须注册在这里、不能跟着 `applyInitialPace()` 一起放在前面 —— 它算区间要经过
 *    `pacePlanKmForUi` → `ytuTargetKmForUi`，而后者声明在 2800 行附近；
 *    `{ immediate: true }` 会在 setup 期间**同步**执行一次回调，放前面就撞上
 *    `Cannot access 'ytuTargetKmForUi' before initialization`（本轮实测踩到一次）。
 */
watch(
  [
    () => activeTask.value?.taskId,
    () => activeTask.value?.paperId,
    () => activeTask.value?.mileage,
    () => paceBounds.value.min,
    () => paceBounds.value.max,
    () => run.value.lineId,
    () => isRealPathRun.value,
  ],
  () => applyInitialPace(),
  { immediate: true },
)
/**
 * **任务的允许配速区间**（2026-11-24 起以时长窗为准）+ 本次**将要生成**的三件套（配速 / 时长 / 速度）。
 *
 * ⚠️ 三个数字都来自纯函数（`runPaceWindow` / `ytuRunPreview`），**与跑步引擎同一处判据** ——
 *    这正是 issue #13 里"右下角的配速无效"要修的那一条（旧实现是"时长 ÷ 里程"现算的，与配速字段不同源）。
 */
const ytuPaceWindow = computed(() =>
  runPaceWindow(
    {
      requiredKm: ytuTargetKmForUi.value,
      minSpeedKmh: activeTask.value?.minSpeed,
      maxSpeedKmh: activeTask.value?.maxSpeed,
      minMinutes: activeTask.value?.minTime,
      maxMinutes: activeTask.value?.maxTime,
    },
    ytuTargetKmForUi.value,
  ),
)
const ytuWindowText = computed(() => paceWindowText(ytuPaceWindow.value))
/** 本次实际的配速（开跑后以 `run.plan` 为准；未开跑时按"当前策略 + 允许区间"**预演**一次，给用户预览） */
const ytuPlannedPace = computed(() => {
  const planned = run.value.plan?.paceSecPerKm
  if (Number.isFinite(planned) && Number(planned) > 0) return Number(planned)
  return Math.round(planRealisticRun({
    requiredKm: ytuTargetKmForUi.value,
    minSpeedKmh: activeTask.value?.minSpeed,
    maxSpeedKmh: activeTask.value?.maxSpeed,
    minMinutes: activeTask.value?.minTime,
    maxMinutes: activeTask.value?.maxTime,
    /** 🔄 2026-12-06：预览与结算同源 —— 都用滑杆那个值（不再按档位采样） */
    paceSecPerKm: run.value.paceSecPerKm,
    seed: ytuPreviewSeed.value,
  }).paceSecPerKm)
})
const ytuPreview = computed(() => ytuRunPreview(ytuTargetKmForUi.value, ytuPlannedPace.value, taskMileageKm.value || YTU_TARGET_KM_FALLBACK))
/** 圈数（自动/手填都在这里算，界面只渲染它的结果） */
const ytuLapEstimate = computed(() => estimateLaps(ytuTargetKmForUi.value, selectedLaneLengthM.value))
/**
 * 「目标里程」改动 ⇒ 归一化并落盘（唯一入口 `clampYtuTargetKm`），返回值回写输入框
 */
const applyYtuKm = (raw: unknown) => {
  const km = clampYtuTargetKm(raw, taskMileageKm.value || YTU_TARGET_KM_FALLBACK)
  setYtuTargetKm(km)
  ytuKmText.value = formatYtuTargetKm(km, taskMileageKm.value || YTU_TARGET_KM_FALLBACK)
}
/** 「用任务里程」一键恢复（把覆盖值清掉 ⇒ 回到 `null`，引擎与界面都改读任务 `mileage`） */
const useTaskMileage = () => {
  setYtuTargetKm(null)
  ytuKmText.value = formatYtuTargetKm(taskMileageKm.value || YTU_TARGET_KM_FALLBACK, taskMileageKm.value || YTU_TARGET_KM_FALLBACK)
  showSnackbar(taskMileageKm.value > 0 ? '已改回用任务下发的里程' : '任务没下发里程，已保持当前值', 'info')
}
/**
 * 「圈数」改动 ⇒ **换算成目标里程**（`圈数 × 一圈`）再落盘。
 *
 * ⚠️ 口径（别改成"单独存一个圈数让引擎自己乘"）：跑步引擎认的只有 `targetKm`，
 *    圈数只是它的一种**输入方式**（用户会更自然地说"我跑 3 圈"）。两处各算一遍必然分叉。
 */
const applyYtuLaps = (raw: unknown) => {
  const laps = normalizeYtuLaps(raw)
  if (laps === null) {
    setYtuLaps(null)
    ytuLapsText.value = ''
    return
  }
  const lap = selectedLaneLengthM.value
  if (!(lap > 0)) {
    showSnackbar('这条本机几何还没有可用的"一圈长度"（先去「研途健行路径编辑器」画一条路径），没法按圈数换算里程', 'warning')
    setYtuLaps(laps)
    ytuLapsText.value = String(laps)
    return
  }
  const km = clampYtuTargetKm((laps * lap) / 1000, taskMileageKm.value || YTU_TARGET_KM_FALLBACK)
  setYtuLaps(laps)
  setYtuTargetKm(km)
  ytuLapsText.value = String(laps)
  ytuKmText.value = formatYtuTargetKm(km, taskMileageKm.value || YTU_TARGET_KM_FALLBACK)
}
/** 圈数用"自动"（清掉覆盖值） */
const clearYtuLaps = () => {
  setYtuLaps(null)
  ytuLapsText.value = ''
}

/**
 * 页面挂载：**先从本机缓存把任务恢复回来**（刷新后内存是空的），再把任务注入跑步机。
 *
 * 🆕 2026-09-22（真实用户实测）：原先刷新后内存里的 task/profile/switches 全丢，
 * 跑步页只剩一句"请先读取真实账号和任务"—— 用户刚读过、以为程序坏了（反复撞上）。
 * `autoRestoreFromCache()` 只做"本机已知事实"的搬运（不联网、幂等）；
 * 开跑开关不在缓存里，所以页面上会明说"要真实提交请点「重新读取」"（见下面的 `restoredAt` 提示）。
 */
onMounted(() => {
  autoRestoreFromCache()
  applyToRunner()
  /**
   * 🆕 2026-10-08（用户要求）：进页面时**查一次服务端作业状态** ——
   * 若上次关掉 EXE 时有笔没跑完的提交，服务端已从磁盘把它读回来（`suspended`），
   * 这里把摘要填上，界面才会出现「继续提交 / 作废」那张卡。
   * ⚠️ 只是一次只读快照，**不会发出任何写请求**（发不发由用户点决定）。
   */
  void refreshSubmitJobStatus()
  /**
   * 🆕 2026-10-08（用户要求）：**刷新/重开页面后接回正在跑的作业**。
   * 上面那次只负责填「上次没跑完」的卡片；这一步若发现作业**在途**，就把轮询接上
   * （进度与倒计时照旧显示），跑完也照旧把结论写回界面。
   * ⚠️ 只读 + 只展示，**不发起任何写请求**（提交口径一字未变）。
   */
  void reattachServerSubmitJob()
})

/**
 * 🆕 2026-09-22（用户批准）：点「真实提交」的**入口分流**。
 *
 * 判据（与路线类型无关）：**实际累计里程 < 任务 `mileage`** ⇒ 先弹"里程没到位"的**二次确认**；
 * 达标（或任务没写 mileage）⇒ **不打扰**，直接进原有确认框。
 * ⚠️ 只是"多问一句"，**不硬拦**：是否有效由服务端决定，提交本身仍由门禁 + 服务端决定。
 */
// ---------- 真实提交那一下的过场（2026-12-10 用户口径） ----------
/**
 * 「确认提交」点下去时播一次 sweep：中心 = 弹窗里那颗按钮，颜色 = 那颗按钮自己的红（`color="error"`），
 * 时长用上游默认的一套（不传 `tune` —— 用户口径"正常的过场时长"）。
 *
 * 关键取舍：过场不等提交落定。真实提交要真实等几十分钟（`submitRealRun` 里那套），
 * 要是拿提交当 `work`，那道波要几十分钟后才出现。所以 `work` 立刻落定 —— 波是"这一下点击"的反馈。
 */
const vtTheme = (() => {
  try {
    return useTheme()
  } catch {
    return null
  }
})()
const submitSweepColors = computed(() => {
  const c = vtTheme ? ((vtTheme.current.value.colors ?? {}) as Record<string, string>) : {}
  return sweepShades(c.error || '#C62828')
})

/** 演示态"只演动画"的开关（有真实任务时不显示，也不该被用到） */
const demoSubmitDemo = ref(false)

/**
 * 「确认提交」这一下的过场节奏（只影响本次调用，不改 kit 的 `SWEEP`）。
 *
 * ⚠️ 2026-12-13 用户报「点了以后要等一会儿才播」：kit 默认 `gather: 1500` + `snap: 700`
 *    ⇒ 波要 ~2.2 秒才起跑（实测 1789 ms）。`gather` 是"页面倾进来"的时长，**同时也是 `work` 的最短等待**；
 *    我们这里没有要等的请求（`work: Promise.resolve()`），1500 ms 纯属白等。
 *    压到"倾一下"就够：波在点击后约 0.1 秒起跑，正好压在确认框淡出的那一下。
 *    判据（可执行）：`确认提交` 的 click 到 `html[data-sweep]` 出现 < 300 ms
 *    （`data-sweep` 是在 `turn()` 里、波起跑前打上的，2026-12-13 实测修前 1789 ms / 修后见日志）。
 */
const SUBMIT_SWEEP_TUNE = { gather: 80, snap: 120, letGo: 200, run: 1500 } as const

/** 播一次过场；引擎/浏览器不支持时 `sweepPage` 自己返回 false（那就安静地不播，绝不阻断提交） */
const playSubmitSweep = (from: ReturnType<typeof sweepFrom>) => {
  sweepPage({
    ...from,
    keep: undefined,
    under: null,
    colors: submitSweepColors.value,
    tune: SUBMIT_SWEEP_TUNE,
    work: Promise.resolve(),
    change: () => {},
  })
}

/**
 * 「确认提交」的唯一入口（替代原来的 `@click="doRealSubmit"`）。
 * 顺序有讲究：先量按钮（弹窗一关那颗按钮就没了，`sweepFrom` 读不到 rect）→ 关弹窗 → 播过场 → 走原流程。
 */
const onConfirmSubmit = (event: MouseEvent) => {
  const el = event.currentTarget as HTMLElement | null
  const from = el ? sweepFrom(el, 'center') : null
  confirmOpen.value = false
  shortKmOpen.value = false
  if (from) playSubmitSweep(from)
  if (demoSubmitDemo.value) {
    logInfo('submit', '演示：只演了「确认提交」那一下的过场（不发请求）')
    showSnackbar('演示：只演了过场动画，没有发任何请求（真实提交只在有真实任务时可用）', 'info')
    return
  }
  void doRealSubmit()
}

const openRealSubmit = () => {
  if (shortKm.value > 0) {
    logWarn('submit', '里程未达标：提交前二次确认', {
      km: Number(settledKm.value.toFixed(2)),
      requiredKm: Number(requiredKm.value.toFixed(2)),
      shortKm: Number(shortKm.value.toFixed(2)),
    })
    shortKmOpen.value = true
    return
  }
  confirmOpen.value = true
}

/** 「继续提交」⇒ 关掉里程提示，进入原有确认框（那一步仍有完整的三条警告与数值复核） */
const continueAfterShortKm = () => {
  shortKmOpen.value = false
  confirmOpen.value = true
}

/** 真实提交：确认后走 useMpReal 的完整流程（门禁 → 开跑 → 真实等待 → 提交 → 读判定） */
const doRealSubmit = async () => {
  confirmOpen.value = false
  shortKmOpen.value = false
  /**
   * ⚠️ 2026-09-19 审计 S2/S3：这里原先**没有 try/catch**，也没有入口互斥。
   *   · `submitRealRun` 会创建服务端场次（非幂等写），内部一旦抛异常（例如等待期间档案被清空
   *     导致空指针），异常会直接冒到这里 ⇒ 界面**没有任何提示**，`phase` 还可能卡死；
   *   · 双击确认会进两次（按钮已加 disabled，这里再兜一层）。
   * 所以：入口判"已在等待/提交中就忽略"，并整体包 try/catch 把异常变成可读提示。
   */
  if (submitInFlight.value) {
    showSnackbar('正在等待/提交中，请勿重复点击', 'info')
    return
  }
  // 门禁失守直接返回（不调 getRunBegin，避免创建场次后才发现被拦）
  if (!gateStatus.value.allow) {
    logWarn('submit', '点了真实提交但门禁未通过', { blockedBy: gateStatus.value.blockedBy ?? '', reason: gateStatus.value.reason })
    /**
     * 🆕 2026-09-23（用户要求 2️⃣）：**这就是"用户点了但没动"的那一刻** ⇒ 显式上报一条 `blocked`。
     * 以前只有一行 `logWarn`（而且按钮多半是 disabled 的，这一行根本不会触发）⇒
     * "提交从未发出"只能靠"日志里没有写请求"**反推**；现在它是诊断包里**明写的事实**。
     * `data` 只放**判定输入**（开关值/线路要求/是否夜间/时钟与时区偏移），**不放 token/身份原文**。
     */
    reportBlocked(gateStatus.value.blockedBy ? 'gate-blocked-ui' : 'gate-not-ready-ui', gateStatus.value.reason || '当前不允许真实提交', {
      blockedBy: String(gateStatus.value.blockedBy ?? ''),
      allow: Boolean(gateStatus.value.allow),
      lineRequired: Boolean(activeLines.value.length > 0),
      hasLine: Boolean(run.value.lineId),
      nightWindow: String(gateStatus.value.blockedBy ?? '') === 'night',
      nowIso: new Date().toISOString(),
      tzOffsetMin: new Date().getTimezoneOffset(),
      source: 'submit-button',
    })
    showSnackbar(gateStatus.value.reason || '当前不允许真实提交', 'error')
    return
  }
  const r = run.value.result
  /**
   * 🆕 2026-09-22（issue #12）：**提交用哪条线路**。
   *
   * · 自由跑（`isFreeRun`）⇒ 没有线路（厂商口径：paperId/lineId 都为空串）；
   * · **服务端未下发线路的任务**（`routeIsFree`）⇒ 也传 `null`：本机跑道只是**本地几何**，
   *   它的 `pointId` 是我们自己库里的键名（多半来自别的任务/线路），**不是服务端线路标识**，
   *   绝不能进报文（`lineId` 必须空串）；任务号改由 `paperId` 兜底。
   *   🔴 2026-09-23（pre3 实测事故）：兜底**必须走 `taskPaperIdOf()`**（`taskId → paperId → id`）——
   *   用户那份任务响应顶层**没有 `taskId`**（只有 `id`/`paperId`），老代码只取 `task.taskId` ⇒ 空串
   *   ⇒ 提交被前置校验拦下、`getRunBegin` 一个都没发出去。**别改回只取 taskId**。
   * · 其余（服务端下发了线路）⇒ 与原来逐字一致。
   */
  const line = isFreeRun.value || routeIsFree.value ? null : (activeLines.value.find((l) => l.pointId === run.value.lineId) ?? null)
  const paperId = routeIsFree.value ? taskPaperIdOf(activeTask.value) : ''
  if (!r) {
    showSnackbar('缺少结算数据', 'error')
    return
  }
  if (!isFreeRun.value && !routeIsFree.value && !line) {
    showSnackbar('缺少线路或结算数据', 'error')
    return
  }
  logInfo('submit', '用户确认真实提交', {
    runType: r.submitRunType,
    lineId: line?.pointId ?? (isFreeRun.value ? '(自由跑)' : '(本任务未下发线路)'),
    paperId,
    km: Number(r.km.toFixed(2)),
    durationSeconds: r.durationSeconds,
    fitDegree: r.fitDegree,
    checkPass: r.check.pass,
    points: r.points.length,
  })
  try {
    const out = await submitRealRun({
      line,
      // 🆕 2026-09-22（issue #12）：任务号兜底 —— 只有"本任务未下发线路"时才非空（有线路时被报文构造器忽略）
      paperId: paperId || undefined,
      // 提交口径与预览同源（结果里那份 submitRunType），避免两处各转一次导致口径漂移
      runType: r.submitRunType,
      // ⚠️ 用**实际跑出来的那一段**（自由跑提前结束时，整条 points 会与 km 矛盾）
      points: r.points,
      km: r.km,
      fitDegree: r.fitDegree,
      plannedSeconds: r.durationSeconds,
      // 🆕 2026-10-07：本次结算时刻 —— 真实提交成功后用它**认领**那条本机记录（写回真实场次号）
      settledAtMs: run.value.settledAtMs,
    })
    if (out?.scoreOk) {
      showSnackbar('真实提交成功，正在读判定…', 'success')
      await onFetchVerdict(out.scantronId)
    } else if (out) {
      showSnackbar(`真实提交失败：${out.scoreMessage}`, 'error')
    } else {
      // out === null：可能是被门禁/上下文丢失挡住，也可能是重复点击被忽略 ⇒ 用 phase 的说明兜底
      showSnackbar(phaseMessage.value || '真实提交未完成（未创建场次或已中止）', 'error')
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    logError('submit', '真实提交抛出未捕获异常（已兜住）', { message })
    showSnackbar(`真实提交异常（未完成）：${message}`, 'error')
  }
}

/** 查询判定在途标记（按钮 loading/disabled 共用；仅本组件的只读查询用） */
const verdictLoading = ref(false)

/** ⚠️ 2026-09-21：查询判定会写过程清单，连点会重复插入 ⇒ 加锁（进行中禁用并转圈） */
/**
 * ⚠️ 2026-09-21（审计 B1）：查询判定会往过程清单里插一行「⑥ 读回判定」，**两条路径都会调它** ——
 * ① 用户点按钮；② 提交流程 `doRealSubmit` 自己那次（`await onFetchVerdict(out.scantronId)`）。
 * 原先只锁了按钮自己发起的那一次，而 `phase` 在提交流程调 `fetchVerdict` **之前**就已落定 `'done'`
 * ⇒ `submitInFlight` 变 false、按钮此刻可点 ⇒ 两边并发各插一行 ⑥。
 * 现在**两条路径共用同一把锁**（`id` 可选：按钮传 undefined，提交流程传 scantronId）。
 */
async function onFetchVerdict(id?: string) {
  if (verdictLoading.value) return
  verdictLoading.value = true
  try {
    await fetchVerdict(id)
  } finally {
    verdictLoading.value = false
  }
}

/**
 * 🆕 2026-10-07（实测事故，用户问"能不能补发"）：**补交轨迹明细**的在途标记。
 * 与查询判定同一条纪律：**进行中禁用并转圈**（点一次发一次，连点会重复发写请求）。
 */
const resendLoading = ref(false)

/**
 * 🆕 2026-10-08（用户要求）：**续跑 / 叫停**两个动作的在途标记（同一套纪律：进行中禁用并转圈）。
 */
const resumeLoading = ref(false)
const abortLoading = ref(false)

/**
 * 继续上次没跑完的提交（用户点一次发一次）。
 * 报备时长 / 是否还能提交由**服务端**判（`decideResume()`：接着等 / 立即提交 / 作废）。
 */
async function onResumeSubmit() {
  if (resumeLoading.value || abortLoading.value || submitInFlight.value) return
  resumeLoading.value = true
  try {
    const out = await resumeServerSubmitJob()
    if (out.ok) showSnackbar(`已继续上次的提交：${out.message}`, 'success')
    else showSnackbar(`无法继续上次的提交：${out.message}`, 'error')
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    logError('submit', '继续提交抛出未捕获异常（已兜住）', { message })
    showSnackbar(`继续提交异常：${message}`, 'error')
  } finally {
    resumeLoading.value = false
  }
}

/** 放弃上次没跑完的那笔（= 对挂起作业叫停；服务端不会发送任何成绩） */
async function onDiscardSubmit() {
  if (resumeLoading.value || abortLoading.value || submitInFlight.value) return
  abortLoading.value = true
  try {
    const out = await discardSuspendedSubmitJob()
    showSnackbar(out.message, out.ok ? 'info' : 'error')
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    logError('submit', '作废挂起作业抛出未捕获异常（已兜住）', { message })
    showSnackbar(`作废失败：${message}`, 'error')
  } finally {
    abortLoading.value = false
  }
}

/**
 * 🆕 2026-10-08（用户要求）：**中途叫停**正在跑的提交。
 * ⚠️ 服务端**只在"还没发出任何写请求"的阶段**允许（`waiting` / `suspended`）；
 * 进入提交阶段会被拒绝并给出原因 —— 那时打断只会留下半成品（E71），所以宁可让它跑完。
 */
async function onAbortSubmit() {
  if (abortLoading.value) return
  abortLoading.value = true
  try {
    const out = await abortServerSubmitJob()
    showSnackbar(out.message, out.ok ? 'warning' : 'error')
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    logError('submit', '叫停提交抛出未捕获异常（已兜住）', { message })
    showSnackbar(`叫停失败：${message}`, 'error')
  } finally {
    abortLoading.value = false
  }
}

/**
 * 补交那一笔没发出去的轨迹明细。
 * ⚠️ 失败时**不重试**（服务端原话会被记下来、界面如实显示"已补交 N 次"）；
 *    成功后才由 `resendPendingDetail()` 内部销账 ⇒ 这条提示自己消失。
 */
async function onResendDetail() {
  if (resendLoading.value) return
  resendLoading.value = true
  try {
    const out = await resendPendingDetail()
    if (out.ok) {
      showSnackbar(`轨迹已补交：${out.message}`, 'success')
    } else {
      showSnackbar(`补交失败：${out.message}`, 'error')
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    logError('submit', '补交轨迹抛出未捕获异常（已兜住）', { message })
    showSnackbar(`补交异常（未完成）：${message}`, 'error')
  } finally {
    resendLoading.value = false
  }
}

/**
 * 🆕 2026-10-07（实测事故）：**重发当前这一笔的轨迹明细**的在途标记。
 * 判据：内存里既有"本次提交的场次号"又有"那次结算的轨迹点"（缺一不可）。
 */
const resendRunLoading = ref(false)
const canResendRunDetail = computed(
  () => Boolean(result.value?.scantronId) && (run.value.result?.points?.length ?? 0) >= 2,
)

/**
 * 用当前这一笔（run.result.points + 本次提交的 startedAt/durationSeconds）重发明细。
 * 与顶部那张提示卡的区别：那条靠**落盘的**欠账，这条靠**内存里的**轨迹 ⇒ 与当时逐点一致，
 * 且能救"功能上线前没记上欠账"的历史笔（本轮实测事故就是这种）。
 */
async function onResendRunDetail() {
  if (resendRunLoading.value) return
  const r = run.value.result
  const submitted = result.value
  if (!r || !submitted?.scantronId) {
    showSnackbar('没有可重发的轨迹（先跑一条并真实提交）', 'info')
    return
  }
  resendRunLoading.value = true
  try {
    const out = await resendDetail({
      scantronId: submitted.scantronId,
      taskId: r.scoreRequest?.taskId ?? '',
      lineId: run.value.lineId || '',
      runType: r.submitRunType,
      km: r.km,
      durationSeconds: r.durationSeconds,
      startMs: submitted.startedAt,
      endMs: submitted.submittedAt,
      // ⚠️ 用**实际跑出来的那一段**（与提交时同一份），并转成数字坐标
      points: r.points.map((p) => ({ latitude: Number(p.latitude), longitude: Number(p.longitude) })),
      at: Date.now(),
      attempts: 0,
      lastError: '',
    })
    if (out.ok) showSnackbar(`轨迹已重发：${out.message}`, 'success')
    else showSnackbar(`重发失败：${out.message}`, 'error')
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    logError('submit', '重发轨迹明细抛出未捕获异常（已兜住）', { message })
    showSnackbar(`重发异常（未完成）：${message}`, 'error')
  } finally {
    resendRunLoading.value = false
  }
}
</script>
