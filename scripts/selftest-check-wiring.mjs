/**
 * selftest-check-wiring.mjs —— 给 `check-wiring.mjs` 做**自测**（零依赖）
 *
 * 为什么需要：一个永远绿、其实没在查的检查器，比没有检查器更危险。
 * 做法（`memory/13-文档索引与台账自检纪律.md` §3.2 的"注入漂移自测"）：
 *   ① 把检查器要读的源文件**复制**到临时目录（保持相对路径）；
 *   ② 在副本上**故意注入违规**；
 *   ③ 断言检查器"**报出了那一条** 且 **退出码非 0**"；
 *   ④ 再对未篡改的副本断言退出码 0（避免把"检查器坏了"误判成"代码有问题"）。
 * 全程只读写临时目录，不碰真实源码。
 *
 * 用法：node scripts/selftest-check-wiring.mjs
 */
import { cpSync, mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CHECKER = join(ROOT, 'scripts', 'check-wiring.mjs')

/** 检查器会读到的路径（与 check-wiring.mjs 保持一致） */
const NEEDED = [
  'composables/useMpReal.ts',
  // ⚠️ 2026-09-17 结构整理：真实链路已拆为 组装器 + real/{state,data,submit}.ts；
  //    这几个文件检查器**也要读**（顺序 / 构造出口 / E33 守卫），副本里必须一并存在。
  'composables/real/state.ts',
  'composables/real/data.ts',
  'composables/real/submit.ts',
  // ⚠️ 2026-12-09（ERROR.md E124 正本清源）：门禁/选线搬到 derived.ts，且 R16 要读心跳数据源
  //    （`composables/useEventLog.ts`）⇒ 副本里必须一并存在，否则基线副本会报"文件不存在"
  //    （自测会把这误报成"守卫失效"）。
  'composables/real/derived.ts',
  'composables/useEventLog.ts',
  'composables/useMpDemo.ts',
  // ⚠️ 本次结构整理：演示/跑步机链路已拆为 组装器 + demo/{state,records,runner}.ts；
  //    这几个文件检查器**也要读**（E33 守卫 / 报文构造出口），副本里必须一并存在。
  'composables/demo/state.ts',
  'composables/demo/records.ts',
  'composables/demo/runner.ts',
  // ⚠️ 2026-10-07（防 kill 重构）：那段"等待几十分钟 + 两次写"搬到服务端作业；
  //    检查器现在要读它（两次写顺序 / 报文唯一构造器 / E33 守卫）⇒ 副本里必须存在，
  //    否则**基线副本就会失败**（自测会把这误报成"守卫失效"）。
  'server/utils/runSubmitJob.ts',
  'pages/run.vue',
  'pages/index.vue',
  // ⚠️ 2026-09-21（R13）：`.ps1` 编码纪律 —— 注入 16 要把它改写成"无 BOM"，副本里必须存在
  'pack/release/publish.ps1',
  'pages/records.vue',
  // ⚠️ 2026-09-20（导航分组重构）：页面内容被抽成组件、页面变成薄页面
  //    ⇒ 检查器/注入要读的"真正内容"在组件里，副本必须带上（否则注入改不到东西、自测报"找不到"）。
  'components/RecordsView.vue',
  'utils/mp/submitPayload.ts',
  'utils/mp/runData.ts',
  'src/mp/envelope.ts',
  'src/mp/types.ts',
  'src/mp/constants.ts',
  'src/wrappers/MpApiWrapper.ts',
  // ⚠️ 2026-09-17 D 轮（分层规则）：检查器现在还要读代理与契约层常量 ——
  //    L7 断言"前缀单一来源"（代理不得自己声明 KNOWN_PREFIXES、constants 必须有 MP_PATH_PREFIXES）。
  'server/api/mp/[...slug].ts',
  // ⚠️ 2026-09-18（1.1.9）：R10 断言"全局提示必须走 useNotice() 单一契约"——
  //    检查器要读 app.vue（必须 provide NOTICE_KEY）与 composables/useNotice.ts（键的唯一来源）。
  'app.vue',
  'composables/useNotice.ts',
  // ⚠️ 2026-09-18（1.1.9）：R11 断言"kebab-case 绑定不得丢掉 prop"——
  //    检查器要把页面里的组件标签与**组件文件里声明的 props** 对照，所以组件文件也必须在副本里，
  //    否则 byName 找不到它、检查直接跳过（自测实测：漏拷组件 → 注入违规却"通过"）。
  'components/RunTrajectoryPreview.vue',
  // ⚠️ 2026-09-18（标签页重构）：跑步界面从 `pages/run.vue` 搬进了 `components/RunWorkspace.vue`
  //    （run.vue / freerun.vue 都只是薄页面）⇒ R9 现在按"候选文件里的 <v-btn>"找「开始跑步」，
  //    副本里**必须带上这个组件**，否则自测会报"找不到按钮"（本轮实测踩到）。
  'components/RunWorkspace.vue',
  // ⚠️ 2026-09-20（E59 / R12）：新规则断言"本机自调用地址必须与服务绑定的地址族一致"——
  //    检查器要读 `nuxt.config.ts`（dev 必须显式绑回环）、launcher（NITRO_HOST 钉回环）、
  //    以及 `server/api/local/**`（不许写死回环字面量）⇒ 这三处必须一并进副本，
  //    否则基线就会报"文件不存在"（自测把检查器坏了误判成代码有问题）。
  'nuxt.config.ts',
  'pack/sea/launcher.mjs',
  'server/api/local/token-scan/start.post.ts',
  // 🔧 2026-12-07（R2c）：检查器断言"启动作业端点必须 await 建场次"⇒ 副本里必须有这个端点，
  //    否则基线副本会因为"找不到 start.post.ts"而失败（自测会把它误报成"守卫失效"）。
  'server/api/local/run/submit/start.post.ts',
  // ⚠️ 2026-10-08（R15，落盘边界）：检查器要断言"落盘唯一出口存在"⇒ 纯逻辑层那份也必须在副本里，
  //    否则基线副本会因为"找不到 runResume.ts"而失败（自测会把它误报成"守卫失效"）。
  'utils/mp/runResume.ts',
]

/**
 * 真实提交源文件（`submitRealRun` 所在）——顺序注入必须打在**检查器真正读到的**那个文件上。
 * 与 `check-wiring.mjs` 的 `readFirstExisting` 同序：新路径优先、旧路径兜底。
 */
const REAL_SUBMIT_REL =
  ['composables/real/submit.ts', 'composables/useMpReal.ts'].find((rel) => existsSync(join(ROOT, rel))) ?? ''

/**
 * 演示预览的报文构造源文件（`buildScoreDetailRequest(` / `buildScoreRequest(` 所在）——
 * 与 `check-wiring.mjs` 的候选取序一致：新路径优先、旧路径兜底。
 */
const DEMO_BUILDER_RELS = ['composables/demo/runner.ts', 'composables/useMpDemo.ts']

/**
 * 在**所有存在的候选文件**上注入违规：结构整理后构造出口只在其中一个文件里，
 * 同时注入两处可以保证"不管检查器解析到哪个候选"都仍能被抓到。
 * 返回**真正被改写过**的相对路径 —— 一个都没改到 = 注入目标失效（符号又搬走了），自测必须报错。
 */
const injectInDemoBuilders = (dir, pattern, replacement) => {
  const touched = []
  for (const rel of DEMO_BUILDER_RELS) {
    const file = join(dir, rel)
    if (!existsSync(file)) continue
    const before = readFileSync(file, 'utf8')
    const after = before.replace(pattern, replacement)
    if (after === before) continue
    writeFileSync(file, after, 'utf8')
    touched.push(rel)
  }
  return touched
}

const run = (root) => {
  const res = spawnSync(process.execPath, [CHECKER, root], { encoding: 'utf8' })
  return { code: res.status, out: `${res.stdout || ''}${res.stderr || ''}` }
}

const sandbox = mkdtempSync(join(tmpdir(), 'wiring-selftest-'))
const failures = []
const copyBase = () => {
  const dir = mkdtempSync(join(sandbox, 'case-'))
  for (const rel of NEEDED) {
    const dest = join(dir, rel)
    mkdirSync(dirname(dest), { recursive: true })
    cpSync(join(ROOT, rel), dest)
  }
  return dir
}

try {
  // ---------- 基线：未篡改必须通过 ----------
  {
    const dir = copyBase()
    const { code, out } = run(dir)
    if (code !== 0) failures.push(`基线副本应当通过，实际退出码 ${code}：\n${out}`)
  }

  // ---------- 注入 1：E33 复发（真包没有的字段又回来了）----------
  {
    const dir = copyBase()
    const file = join(dir, 'utils/mp/submitPayload.ts')
    writeFileSync(file, readFileSync(file, 'utf8').replace(
      'export function buildScoreDetailRequest',
      'const BAD = { gyroscope: [], accelerometer: [], cheatCode: "正常跑步" }\n\nexport function buildScoreDetailRequest',
    ), 'utf8')
    const { code, out } = run(dir)
    if (code === 0) failures.push('注入了 `gyroscope:` 但检查器仍然通过（E33 守卫失效）')
    else if (!out.includes('E33 复发')) failures.push(`注入了 E33 复发字段，但报错信息不是预期的：\n${out}`)
  }

  // ---------- 注入 2：客户端又自己发成绩（防 kill 重构后**唯一的写出口**被绕过）----------
  {
    const dir = copyBase()
    if (!REAL_SUBMIT_REL) {
      failures.push('找不到真实提交源文件（composables/real/submit.ts / composables/useMpReal.ts 都不存在）：自测需同步更新')
    } else {
      const file = join(dir, REAL_SUBMIT_REL)
      const text = readFileSync(file, 'utf8')
      // 🔧 2026-12-07：客户端已不再发 getRunBegin（那句旧锚点没了），改成插在"启动作业"之前。
      const anchor = 'const started = await startServerSubmitJob({'
      const injected = text.replace(anchor, 'MpApiWrapper.saveScores({} as never, {})\n    ' + anchor)
      if (injected === text) failures.push('注入 2：submit.ts 里找不到 `const started = await startServerSubmitJob({`（自测需同步更新）')
      writeFileSync(file, injected, 'utf8')
      const { code, out } = run(dir)
      if (code === 0) failures.push('客户端又自己发了成绩，但检查器仍然通过（唯一写出口守卫失效）')
      else if (!out.includes('不允许')) failures.push(`报错信息不是预期的：\n${out}`)
    }
  }

  // ---------- 注入 2a：客户端又把**建场次**搬回浏览器（2026-12-07，HANDOVER §2.2 #11）----------
  {
    const dir = copyBase()
    if (!REAL_SUBMIT_REL) {
      failures.push('找不到真实提交源文件（composables/real/submit.ts / composables/useMpReal.ts 都不存在）：自测需同步更新')
    } else {
      const file = join(dir, REAL_SUBMIT_REL)
      const text = readFileSync(file, 'utf8')
      const anchor = 'const started = await startServerSubmitJob({'
      const injected = text.replace(anchor, 'await MpApiWrapper.getRunBegin({} as never, {})\n    ' + anchor)
      if (injected === text) failures.push('注入 2a：submit.ts 里找不到 `const started = await startServerSubmitJob({`（自测需同步更新）')
      writeFileSync(file, injected, 'utf8')
      const { code, out } = run(dir)
      if (code === 0) failures.push('客户端又自己建场次，但检查器仍然通过（"建场次只在服务端"守卫失效）')
      else if (!out.includes('不允许')) failures.push(`报错信息不是预期的：\n${out}`)
    }
  }

  // ---------- 注入 2b：服务端作业里两次写**顺序反了**（成绩必须在明细之前）----------
  {
    const dir = copyBase()
    const rel = 'server/utils/runSubmitJob.ts'
    const file = join(dir, rel)
    const text = readFileSync(file, 'utf8')
    const scorePath = "'/wxxcx/sunrun/sunRunExercises'"
    const detailPath = "'/wxxcx/platform/recrecord/sunRunExercisesDetail'"
    // 把两处端点路径互换 ⇒ 明细抢到成绩前面（模拟"顺序反了"）
    const swapped = text.split(scorePath).join('@@TMP@@').split(detailPath).join(scorePath).split('@@TMP@@').join(detailPath)
    writeFileSync(file, swapped, 'utf8')
    const { code, out } = run(dir)
    if (code === 0) failures.push('把服务端作业的两次写顺序调反，但检查器仍然通过（顺序守卫失效）')
    else if (!out.includes('顺序反了')) failures.push(`报错信息不是预期的：\n${out}`)
  }

  // ---------- 注入 3：明细不走单一构造器 ----------
  {
    const dir = copyBase()
    // ⚠️ 本次结构整理后 `buildScoreDetailRequest(` 在 `composables/demo/runner.ts`
    //    （`useMpDemo.ts` 里只剩组装器）；两个候选都注入，否则检查器读到的文件没被篡改 → 自测会误判成"没抓到"。
    const touched = injectInDemoBuilders(dir, /buildScoreDetailRequest\(/g, 'inlineDetailBuilder(')
    if (!touched.length) failures.push('注入 3：候选文件里找不到 `buildScoreDetailRequest(`（自测需同步更新）')
    const { code, out } = run(dir)
    if (code === 0) failures.push('明细不再走构造器但检查器仍然通过（单一出口守卫失效）')
    else if (!out.includes('buildScoreDetailRequest')) failures.push(`报错信息不是预期的：\n${out}`)
  }

  // ---------- 注入 4：成绩报文退回"手抄"（B 轮统一的反向守卫）----------
  {
    const dir = copyBase()
    // 同上：`buildScoreRequest(` 现在住在 `composables/demo/runner.ts`。
    const touched = injectInDemoBuilders(dir, /buildScoreRequest\(/g, 'handWrittenScore(')
    if (!touched.length) failures.push('注入 4：候选文件里找不到 `buildScoreRequest(`（自测需同步更新）')
    const { code, out } = run(dir)
    if (code === 0) failures.push('成绩报文不再走构造器但检查器仍然通过（单一出口守卫失效）')
    else if (!out.includes('buildScoreRequest')) failures.push(`报错信息不是预期的：\n${out}`)
  }

  // ---------- 注入 5：纯逻辑层被塞进框架运行时依赖（D 轮分层规则）----------
  {
    const dir = copyBase()
    const file = join(dir, 'utils/mp/runData.ts')
    writeFileSync(file, `import { ref } from 'vue' // 注入：纯逻辑层不该依赖框架\n${readFileSync(file, 'utf8')}`, 'utf8')
    const { code, out } = run(dir)
    if (code === 0) failures.push('纯逻辑层 import vue 但检查器仍然通过（分层守卫失效）')
    else if (!out.includes('框架运行时依赖')) failures.push(`报错信息不是预期的：\n${out}`)
  }

  // ---------- 注入 6：代理又自己声明了一份上游前缀（D 轮"单一来源"规则）----------
  {
    const dir = copyBase()
    const file = join(dir, 'server/api/mp/[...slug].ts')
    writeFileSync(file, `const KNOWN_PREFIXES = ['/wxxcx/'] // 注入：重复声明\n${readFileSync(file, 'utf8')}`, 'utf8')
    const { code, out } = run(dir)
    if (code === 0) failures.push('代理重新声明 KNOWN_PREFIXES 但检查器仍然通过（单一来源守卫失效）')
    else if (!out.includes('KNOWN_PREFIXES')) failures.push(`报错信息不是预期的：\n${out}`)
  }
  // ---------- 注入 7：模板里裸取可空状态（E27 的成因）----------
  {
    const dir = copyBase()
    const file = join(dir, 'pages/records.vue')
    const text = readFileSync(file, 'utf8')
    // 往模板末尾塞一个"裸取值"：task 是 `useState<MpSunrunTask | null>` 的可空状态
    const injected = text.replace('</template>', '  <div>{{ task.paperName }}</div>\n</template>')
    if (injected === text) failures.push('注入 7：pages/records.vue 里找不到 </template>（自测需同步更新）')
    writeFileSync(file, injected, 'utf8')
    const { code, out } = run(dir)
    if (code === 0) failures.push('模板裸取可空状态但检查器仍然通过（空值守卫失效）')
    else if (!out.includes('裸取可空状态')) failures.push(`报错信息不是预期的：\n${out}`)
  }

  // ---------- 注入 8（反向用例）：同样访问但**写成 v-if 守卫** ⇒ 必须通过 ----------
  // 这条比"能抓到"更重要：它证明守卫识别**不会误报**（否则规则会被人当噪音关掉）。
  {
    const dir = copyBase()
    const file = join(dir, 'pages/records.vue')
    const text = readFileSync(file, 'utf8')
    writeFileSync(file, text.replace('</template>', '  <div v-if="task">{{ task.paperName }}</div>\n</template>'), 'utf8')
    const { code, out } = run(dir)
    if (code !== 0) failures.push(`写了 v-if 守卫却被判违规（规则误报）：\n${out}`)
  }

  // ---------- 注入 9：完全空的 catch（请求/业务路径必须留痕）----------
  {
    const dir = copyBase()
    const file = join(dir, 'utils/mp/runData.ts')
    writeFileSync(file, `${readFileSync(file, 'utf8')}\n\nexport function __injected(): void {\n  try { JSON.parse('{') } catch {}\n}\n`, 'utf8')
    const { code, out } = run(dir)
    if (code === 0) failures.push('出现完全空的 catch 但检查器仍然通过（留痕守卫失效）')
    else if (!out.includes('完全空的 catch')) failures.push(`报错信息不是预期的：\n${out}`)
  }
  // ---------- 注入 10：把夜间限制套回「开始跑步」（夜间只该拦真实提交）----------
  {
    const dir = copyBase()
    const file = join(dir, 'components/RunWorkspace.vue')
    const text = readFileSync(file, 'utf8')
    /**
     * ⚠️ 写法会变（绑的表达式一直是 `!canStart`，但**元素本身**会变）⇒ 注入不认标签名：
     *    逐个「开始跑步」出现处（正文/注释里也有）找到**带 `:disabled=` 的真实按钮标签**
     *    —— `<v-btn …>开始跑步</v-btn>` 与 `<GlassActionButton label="开始跑步" … />` 两种都认，
     *    再往该标签的 `:disabled=` 里就地追加夜间条件。
     *    2026-12-13 入口换成 `GlassActionButton` 时这里曾按第一个 `<v-btn>` 写死 ⇒ 注入落空、自测红。
     */
    const injectNightGate = (source) => {
      const needle = '开始跑步'
      let from = 0
      for (;;) {
        const at = source.indexOf(needle, from)
        if (at < 0) return source
        from = at + needle.length
        const tagStart = source.lastIndexOf('<', at)
        const tagEnd = source.indexOf('>', at)
        if (tagStart < 0 || tagEnd <= tagStart) continue
        const tag = source.slice(tagStart, tagEnd + 1)
        if (!/^<(?:v-btn|GlassActionButton)\b/.test(tag) || !/:disabled="/.test(tag)) continue
        const patched = tag.replace(/:disabled="([^"]*)"/, (_m, expr) => `:disabled="${expr} || gateStatus.blockedBy === 'night'"`)
        if (patched === tag) continue
        return source.slice(0, tagStart) + patched + source.slice(tagEnd + 1)
      }
    }
    const injected = injectNightGate(text)
    if (injected === text) failures.push('注入 10：RunWorkspace.vue 里找不到「开始跑步」的 disabled 绑定（自测需同步更新）')
    writeFileSync(file, injected, 'utf8')
    const { code, out } = run(dir)
    if (code === 0) failures.push('夜间限制被套回「开始跑步」但检查器仍然通过（适用面守卫失效）')
    else if (!out.includes('只停真实提交')) failures.push(`报错信息不是预期的：\n${out}`)
  }

  // ---------- 注入 13：去掉「开始跑步」的"已配置跑道"约束（2026-09-18 用户要求收紧）----------
  {
    const dir = copyBase()
    const file = join(dir, 'components/RunWorkspace.vue')
    const text = readFileSync(file, 'utf8')
    const injected = text
      // 页面把口径收口在 `canStart` 里（自由跑落地后）⇒ 注入要同时拆掉"按钮用 canStart"与"canStart 里的约束"
      .replaceAll(':disabled="!canStart"', ':disabled="!activeTask"') // 🆕 2026-11-04：真实路径结算按钮也是 canStart ⇒ 全部替换
      .replace(/const canStart = computed\(\(\) =>[\s\S]{0,240}?\n\)\n/, 'const canStart = computed(() => true)\n')
    if (injected === text) failures.push('注入 13：RunWorkspace.vue 里找不到「开始跑步」的 canStart 绑定（自测需同步更新）')
    writeFileSync(file, injected, 'utf8')
    const { code, out } = run(dir)
    if (code === 0) failures.push('「开始跑步」不再要求"已配置跑道"，但检查器仍然通过（R9 收紧失效）')
    else if (!out.includes('已配置跑道')) failures.push(`报错信息不是预期的：\n${out}`)
  }

  // ---------- 注入 11：提示函数退回"各自内联声明"的字符串注入键（1.1.9 的 useNotice 契约）----------
  {
    const dir = copyBase()
    /**
     * ⚠️ 2026-09-20（导航分组重构）：`useNotice()` 的调用点已从 `pages/records.vue`
     * **搬进组件** `components/RecordsView.vue`（页面变成薄页面）。注入必须改**真正含该行**的文件，
     * 否则 `injected === text` ⇒ 什么也没注入 ⇒ 自测报"守卫失效"（CI 就挂在这里）。
     * 判据：**注入的目标要跟着"内容搬去哪"走**；搬完内容记得同步自测的清单与注入点。
     */
    const file = join(dir, 'components/RecordsView.vue')
    const text = readFileSync(file, 'utf8')
    const injected = text.replace(
      'const showSnackbar = useNotice()',
      "const showSnackbar = inject<(msg: string, color?: string) => void>('showSnackbar', () => {})",
    )
    if (injected === text) failures.push('注入 11：components/RecordsView.vue 里找不到 `const showSnackbar = useNotice()`（自测需同步更新）')
    writeFileSync(file, injected, 'utf8')
    const { code, out } = run(dir)
    if (code === 0) failures.push("页面退回 `inject('showSnackbar')` 但检查器仍然通过（单一契约守卫失效）")
    else if (!out.includes('useNotice')) failures.push(`报错信息不是预期的：\n${out}`)
  }

  // ---------- 注入 12：kebab-case 绑定会丢掉 prop（R11；2026-09-18 真踩到）----------
  // 把 `:lapLengthM="run.lapLengthM"` 改回 `:lap-length="..."` —— 组件声明的 prop 是 lapLengthM，
  // Vue dev 模式用 hyphenate('lapLengthM')='lap-length-m' 严格比对 ⇒ 静默丢弃。检查器必须报出来。
  {
    const dir = copyBase()
    const file = join(dir, 'components/RunWorkspace.vue')
    const text = readFileSync(file, 'utf8')
    const injected = text.replace(':lapLengthM="run.lapLengthM"', ':lap-length="run.lapLengthM"')
    if (injected === text) failures.push('注入 12：RunWorkspace.vue 里找不到 `:lapLengthM="run.lapLengthM"`（自测需同步更新）')
    writeFileSync(file, injected, 'utf8')
    const { code, out } = run(dir)
    if (code === 0) failures.push('kebab-case 绑定丢掉 prop，但检查器仍然通过（R11 守卫失效）')
    else if (!out.includes('静默丢弃')) failures.push(`报错信息不是预期的：\n${out}`)
  }

  // ---------- 注入 14：把 devServer 的 `host` 拿掉（R12；2026-09-20 真实故障）----------
  // 触发场景 = 今天那次：不带 host ⇒ Nitro 绑 `localhost` 解析出的第一个地址（`::1`）⇒
  // 扫描器回传 POST 被拒 ⇒「一键获取 token」静默失效、界面报"扫描器未回传结果（退出码 1）"。
  {
    const dir = copyBase()
    const file = join(dir, 'nuxt.config.ts')
    const text = readFileSync(file, 'utf8')
    const injected = text.replace(/\n\s*host:\s*'127\.0\.0\.1',/, '')
    if (injected === text) failures.push('注入 14：nuxt.config.ts 里找不到 `host: \'127.0.0.1\'`（自测需同步更新）')
    writeFileSync(file, injected, 'utf8')
    const { code, out } = run(dir)
    if (code === 0) failures.push('devServer 少了 host，但检查器仍然通过（R12 守卫失效）')
    else if (!out.includes('devServer')) failures.push(`报错信息不是预期的：\n${out}`)
  }

  // ---------- 注入 15：本机回调地址写死回环字面量（R12）----------
  // 把 `localCallbackOrigin(hostHeader, port)` 换回写死的 `http://127.0.0.1`（历史写法）。
  {
    const dir = copyBase()
    const file = join(dir, 'server/api/local/token-scan/start.post.ts')
    const text = readFileSync(file, 'utf8')
    const injected = text.replace('${localCallbackOrigin(hostHeader, port)}/api/local/token-import', `http://127.0.0.1:\${port}/api/local/token-import`)
    if (injected === text) failures.push('注入 15：start.post.ts 里找不到 localCallbackOrigin(...) 调用（自测需同步更新）')
    writeFileSync(file, injected, 'utf8')
    const { code, out } = run(dir)
    if (code === 0) failures.push('本机回调地址写死回环字面量，但检查器仍然通过（R12 守卫失效）')
    else if (!out.includes('写死的')) failures.push(`报错信息不是预期的：\n${out}`)
  }

  // ---------- 注入 16：`.ps1` 丢掉 UTF-8 BOM（R13，2026-09-21 我亲手踩到的那次回归）----------
  // `publish.ps1` 含中文；把它改写成**无 BOM** 的 UTF-8（模拟"用编辑工具改写丢掉 BOM"），
  // PowerShell 5.1 会按 ANSI 解码 ⇒ 解析失败、脚本一行都不跑 ⇒ R13 必须报错。
  // ⚠️ 踩过一次的坑：Node 的 `readFileSync(p,'utf8')` **不会去掉 BOM**（U+FEFF 留在字符串里），
  //    直接 `writeFileSync(text,'utf8')` 是**空操作**（BOM 原样写回）⇒ 必须显式剥掉 `\\uFEFF`。
  {
    const dir = copyBase()
    const file = join(dir, 'pack/release/publish.ps1')
    const hasBom = readFileSync(file).slice(0, 3).toString('hex') === 'efbbbf'
    if (!hasBom) failures.push('注入 16：基线里的 publish.ps1 竟然没有 BOM（自测前提不成立，请先修好它）')
    const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '')
    writeFileSync(file, text, 'utf8')
    const after = readFileSync(file).slice(0, 3).toString('hex')
    if (after === 'efbbbf') failures.push('注入 16：没能真的把 BOM 去掉（自测自身失效）')
    const { code, out } = run(dir)
    if (code === 0) failures.push('`.ps1` 丢了 BOM，但检查器仍然通过（R13 守卫失效）')
    else if (!out.includes('BOM')) failures.push(`报错信息不是预期的：\n${out}`)
  }
  // ---------- 注入 17：把「本机几何」的键名塞进提交报文（R14，2026-09-25 新加）----------
  // 模拟最容易发生的那种"手滑"：未下发线路时 `lineId` 本该是空串，有人为了"看起来有线路"塞了 `local:free`
  // （本机路径的键名）。R14 必须报出来（判据：报文构造器里不得出现任何本机几何符号）。
  {
    const dir = copyBase()
    const file = join(dir, 'utils/mp/submitPayload.ts')
    const text = readFileSync(file, 'utf8')
    const injected = text.replace(
      "lineId: freeRun ? '' : (context.line?.pointId ?? '')",
      "lineId: freeRun ? '' : (context.line?.pointId ?? 'local:free')",
    )
    if (injected === text) failures.push('注入 17：submitPayload.ts 里找不到 `lineId` 的取值表达式（自测需同步更新）')
    writeFileSync(file, injected, 'utf8')
    const { code, out } = run(dir)
    if (code === 0) failures.push('报文里塞了本机几何的键名，但检查器仍然通过（R14 守卫失效）')
    else if (!out.includes('本机几何')) failures.push(`报错信息不是预期的：\n${out}`)
  }
  // ---------- 注入 18：把**在途输入**直接写进落盘作业文件（R15，2026-10-08 新加）----------
  // 模拟最常见的那种"手滑"：落盘时图省事写成 `JSON.stringify(state.input)` ——
  // 在途输入里带着 **token / 轨迹点 / 学号**，一写下去就把用户拍板的落盘边界破了（而且不会有任何报错）。
  // R15 必须报出来。
  {
    const dir = copyBase()
    const file = join(dir, 'server/utils/runSubmitJob.ts')
    const text = readFileSync(file, 'utf8')
    const injected = text.replace('JSON.stringify(p)', 'JSON.stringify(state.input)')
    if (injected === text) failures.push('注入 18：runSubmitJob.ts 里找不到 `JSON.stringify(p)`（自测需同步更新）')
    writeFileSync(file, injected, 'utf8')
    const { code, out } = run(dir)
    if (code === 0) failures.push('把在途输入直接写盘，但检查器仍然通过（R15 落盘边界守卫失效）')
    else if (!out.includes('落盘')) failures.push(`报错信息不是预期的：\n${out}`)
  }
  // ---------- 注入 19：启动作业端点不再等建场次（R2c，2026-12-07 新加）----------
  // 模拟"先回 200、后台再建场次"：那等于把老缝挪了个位置 —— 调用方拿到应答时场次号仍可能不在磁盘上。
  {
    const dir = copyBase()
    const file = join(dir, 'server/api/local/run/submit/start.post.ts')
    const text = readFileSync(file, 'utf8')
    const injected = text.replace('await startRunSubmitJob(', 'void startRunSubmitJob(')
    if (injected === text) failures.push('注入 19：start.post.ts 里找不到 `await startRunSubmitJob(`（自测需同步更新）')
    writeFileSync(file, injected, 'utf8')
    const { code, out } = run(dir)
    if (code === 0) failures.push('启动作业端点不等待建场次，但检查器仍然通过（R2c 守卫失效）')
    else if (!out.includes('必须')) failures.push(`报错信息不是预期的：\n${out}`)
  }
  // ---------- 注入 20：服务端"先落盘、后建场次"（R2b 顺序，2026-12-07 新加）----------
  // 顺序反了就意味着场次号在落盘那一刻还不存在 ⇒ 关掉进程就救不回（正是 #11 要堵的缝）。
  {
    const dir = copyBase()
    const file = join(dir, 'server/utils/runSubmitJob.ts')
    const text = readFileSync(file, 'utf8')
    const beginLine = '  const beginRes = await state.io.post(MP_ENDPOINTS.runBegin.path, input.beginRequest, WRITE_TIMEOUT_MS)'
    const injected = text.replace(beginLine, '    persistJob()\n' + beginLine)
    if (injected === text) failures.push('注入 20：runSubmitJob.ts 里找不到建场次那一行（自测需同步更新）')
    writeFileSync(file, injected, 'utf8')
    const { code, out } = run(dir)
    if (code === 0) failures.push('建场次被排到落盘之后，但检查器仍然通过（建场次顺序守卫失效）')
    else if (!out.includes('顺序错误')) failures.push(`报错信息不是预期的：\n${out}`)
  }
  // ---------- 注入 21：心跳（定时器路径）又去实例化组件级组装器（R16，2026-12-09 新加）----------
  // 模拟"有人图省事又写回 `useMpReal()`"：那个组装器会注册 onMounted/onUnmounted 与 watch，
  // 而心跳是定时器驱动的（无组件实例）⇒ 每 45 s 一对 Vue 警告 + watcher 永不回收。R16 必须报出来。
  {
    const dir = copyBase()
    const file = join(dir, 'composables/useEventLog.ts')
    const text = readFileSync(file, 'utf8')
    const injected = text.replace('const real = useRealState()', 'const real = useRealState()\n  void useMpReal()')
    if (injected === text) failures.push('注入 21：useEventLog.ts 里找不到 `const real = useRealState()`（自测需同步更新）')
    writeFileSync(file, injected, 'utf8')
    const { code, out } = run(dir)
    if (code === 0) failures.push('心跳又实例化 useMpReal()，但检查器仍然通过（R16 守卫失效）')
    else if (!out.includes('useMpReal')) failures.push(`报错信息不是预期的：\n${out}`)
  }
} finally {
  rmSync(sandbox, { recursive: true, force: true })
}

console.log('=== check-wiring 自测（注入违规验证）===\n')
if (failures.length) {
  console.log(`❌ 自测失败 ${failures.length} 条：`)
  for (const f of failures) console.log('   - ' + f)
  process.exit(1)
}
console.log(
  '✅ 自测通过：基线通过、23 类注入（E33 复发 / **客户端绕过唯一写出口（自发票据）** / ' +
    '**客户端又把建场次搬回浏览器** / **服务端作业两次写顺序反了** / 顺序错乱 / 绕过明细构造器 / 绕过成绩构造器 / 纯逻辑层拉框架 / ' +
    '代理重复声明前缀 / 模板裸取可空状态 / 空 catch / 夜间限制套回「开始跑步」/ 提示退回字符串注入键 / ' +
    'kebab 绑定丢 prop / **开始跑步不再要求已配置跑道** / **dev 少了 host** / **本机回调写死地址族** / ' +
    '**`.ps1` 丢 BOM** / **报文里塞了本机几何** / **把在途输入直接写进落盘作业（R15 落盘边界）** / ' +
    '**启动作业端点不等建场次（R2c）** / **服务端先落盘后建场次** / ' +
    '**心跳又实例化组件级组装器（R16）**）都被抓到且退出码非 0，' +
    '且"写了 v-if 守卫"的反向用例不会被误报。',
)
