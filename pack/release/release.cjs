/**
 * GitHub Release 发布脚本（REST API，无需 gh CLI）
 *
 * 为什么用 .cjs：本项目 package.json 是 "type":"module"，.js 会被当 ESM 报 `require is not defined`（见 ERROR.md E8）。
 *
 * 用法（token 由 pack/release/publish.ps1 从 Windows 凭据管理器读出并放进 GH_TOKEN）：
 *   node --use-system-ca pack/release/release.cjs
 *   node --use-system-ca pack/release/release.cjs --tag 1.1.1 --zip dist/totoro-heaven-1.1.1.zip --notes dist/release-notes-1.1.1.md
 *   node --use-system-ca pack/release/release.cjs --tag 1.4.3 --draft-only   # 多端：建草稿 + 传本端附件，等另一端补齐再转正
 *
 * 默认值：tag = package.json 的 version；zip = dist/totoro-heaven-<tag>.zip；
 *         sevenZip = dist/totoro-heaven-<tag>.7z（**存在才上传**，自 1.1.10 起每个 Release 都发 zip + 7z）；
 *         notes = dist/release-notes-<tag>.md（缺省时用一行兜底说明）。
 * ⚠️ `--notes` 就是 Release 的**正文**：本项目的惯例是传 `dist/release-body-<tag>.md`（= 更新日志），
 *    `dist/release-notes-<tag>.md` 只是开发侧留档（含"重要提示"抬头）。
 *
 * ⚠️ 三个必须记住的坑（E8 实测）：
 *   1. 上传附件的 host 是 **uploads.github.com**（用 api.github.com 会 404）；
 *   2. 本机 Node 默认 CA 校验失败，必须 `node --use-system-ca`；
 *   3. 附件名要 encodeURIComponent；body 用 UTF-8（Node 默认即 UTF-8）。
 *
 * 幂等：tag 已存在则复用该 release（并同步 name/body），同名附件先删后传，可安全重跑。
 * 安全：token 只在进程内使用，**绝不打印**。
 */
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const https = require('node:https')

const ROOT = path.resolve(__dirname, '..', '..')

const argv = process.argv.slice(2)
/**
 * ⚠️ 2026-09-30（1.2.6 发布时踩到，两条各自独立的坑）：
 *
 * ① **`--key value` 与 `--key=value` 两种写法都要认**（`=` 连写很多人会这么写）：
 *    原实现只找 `--zip` 这个**独立 argv 元素** ⇒ 没找到就**静默回落到默认路径**
 *    `dist/totoro-heaven-<tag>.zip`，报出来的是"找不到发布附件 <默认名>" ——
 *    **看起来像"文件不存在"，其实是"参数根本没传进来"**（本轮先后怀疑了路径、工作目录、附件是否复制，
 *    最后才发现是**调用方**没转发参数，见下条）。
 * ② **调用方必须真的转发参数**：`pack/release/publish.ps1` 只把 `-Tag` 传给本脚本，
 *    `--zip/--sevenZip/--notes` 会被**静默丢掉**（PowerShell 脚本不会因为"多了没声明的参数"报错）。
 *    ⇒ 预发布件（附件名带 `-pre<n>` 后缀）发布时**直接调本脚本**，或先把参数写进 `publish.ps1`。
 *
 * 判据（一句话）：**"找不到文件"这类报错之前，先确认参数真的到达了**；
 * 参数解析同时支持两种写法，且默认值回落要有可辨识的日志。
 */
const argOf = (name, fallback) => {
  const forced = argv.find((a) => a.startsWith(`--${name}=`))
  if (forced) {
    const v = forced.slice(name.length + 3)
    if (v) return v
  }
  const i = argv.indexOf(`--${name}`)
  return i >= 0 && argv[i + 1] ? argv[i + 1] : fallback
}

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'))
const TAG = argOf('tag', pkg.version)
const REPO = argOf('repo', 'dboycht/totoro-heaven')
const ZIP = path.resolve(ROOT, argOf('zip', path.join('dist', `totoro-heaven-${TAG}.zip`)))
/**
 * 🆕 2026-09-20：**第二个附件（7z）**。自 1.1.10 起每个 Release 都发 zip + 7z，
 * 而本脚本原先只会上传一个 zip ⇒ 7z 得靠另一个一次性脚本补传（容易漏、也没进版本控制）。
 * 现在：默认路径 `dist/totoro-heaven-<tag>.7z`，**存在才上传**（老版本没有 7z 时行为不变）。
 */
const SEVEN = path.resolve(ROOT, argOf('sevenZip', path.join('dist', `totoro-heaven-${TAG}.7z`)))
/**
 * Release **正文**（= 更新日志）。
 * ⚠️ 2026-09-20 审计修复：默认值原先是 `release-notes-<tag>.md`（**开发侧留档**，含"重要提示"抬头），
 * 而项目惯例里"Release 说明 = 更新日志"那一份是 `release-body-<tag>.md` —— 走默认值就会发错文件；
 * 更糟的是**缺文件时**原先静默退化成一行 `Release <tag>`，重跑时会把已发布的完整正文 PATCH 掉。
 * 现在：默认取 `release-body-<tag>.md`，**文件不存在直接失败**（发布不该有"空正文"这种降级）。
 */
const NOTES = path.resolve(ROOT, argOf('notes', path.join('dist', `release-body-${TAG}.md`)))
/**
 * 🆕 2026-12-10：`--draft-only` —— **建草稿 + 传附件，但不转正**。
 * 多端分工（`rules/07` §5 / 本项目 `DEVELOPMENT.md` §8.4）要求：一端负责建草稿并传自己平台的附件，
 * 另一端补自己的附件与正文，**四件齐了由最后完成的一端 `draft=false` 转正**。
 * 原先本脚本末尾无条件 `publishRelease()` ⇒ 先传的那一端会提前公开（1.3.10 就是这么早公开的）。
 */
const DRAFT_ONLY = argv.includes('--draft-only')
const TOKEN = process.env.GH_TOKEN || ''

if (!TOKEN) {
  console.error('缺少 GH_TOKEN（由 pack/release/publish.ps1 注入）')
  process.exit(1)
}
if (!fs.existsSync(ZIP)) {
  console.error(`找不到发布附件：${ZIP}`)
  process.exit(1)
}
if (!fs.existsSync(NOTES)) {
  console.error(
    `找不到 Release 正文（更新日志）：${NOTES}\n` +
      `  请先用 _mp-analyze/scratch/gen_release_materials.mjs 生成 dist/release-body-${TAG}.md（或显式传 --notes <文件>）。\n` +
      '  拒绝用空/兜底正文发布：那会把 GitHub 上已有的更新日志覆盖成一行废话。',
  )
  process.exit(1)
}

/**
 * 🆕 2026-10-29：**停更公告配图也作为 Release 附件上传**。
 *
 * 为什么：GitHub 的 Release 正文**不能显示仓库内相对路径的图片**，而 raw 直链在部分网络环境会被拦
 * （本机实测 `raw.githubusercontent.com` 直接 502）。把图片作为**本 Release 的资产**上传后，
 * 正文用 `releases/download/<tag>/<文件名>` 引用，图片与版本绑定、不依赖 main 分支、
 * 也不会因为以后仓库关闭/改名而失效。
 * 只在本版需要时上传（文件存在才加），老版本行为不变。
 */
const NOTICE_IMG = path.resolve(ROOT, 'public', 'notice', 'sports-dept-reply.png')

/** 正文已在上面强制校验存在（缺正文一律 exit 1，不做"兜底一行"的降级） */
const body = fs.readFileSync(NOTES, 'utf8')

/**
 * 🆕 2026-10-31（§73）：公告图**只在正文真的引用它时**才上传 ——
 * 旧逻辑"文件存在就带"是停更时代的遗留：1.3.4 恢复更新后正文不再引用回信图，
 * 却仍被自动附上（一张与"例行更新"无关的图挂在 Release 上，且语义矛盾）。
 * 判据：正文里有 `releases/download/<tag>/sports-dept-reply.png` 引用 ⇔ 才随附件上传。
 */
const wantNoticeImg = body.includes(`releases/download/${TAG}/sports-dept-reply.png`)

/** 附件清单（顺序即上传顺序）；7z / 公告图不存在时自动跳过 */
const ASSETS = [
  { path: ZIP, contentType: 'application/zip' },
  ...(fs.existsSync(SEVEN) ? [{ path: SEVEN, contentType: 'application/x-7z-compressed' }] : []),
  ...(wantNoticeImg && fs.existsSync(NOTICE_IMG) ? [{ path: NOTICE_IMG, contentType: 'image/png' }] : []),
]

/**
 * ⚠️ 2026-09-21 审计修复（B6）：**只判"文件存在"不够，还要判"内容非空"**。
 * 若生成脚本写出 0 字节（或只有空白/一个换行），空 body 会被 PATCH 上去，
 * 把 GitHub 上原有的完整更新日志**覆盖成空白** —— 正是上面注释想避免的那件事。
 */
if (!body.trim()) {
  console.error(`Release 正文是空的：${NOTES}\n  拒绝用空正文发布（会把 GitHub 上已有的更新日志覆盖成空白）。`)
  process.exit(1)
}

/** 极简 https 请求封装（Node 内置，无第三方依赖） */
function api(method, host, urlPath, payload, contentType = 'application/json') {
  return new Promise((resolve, reject) => {
    const data =
      payload === undefined || payload === null
        ? null
        : Buffer.isBuffer(payload)
          ? payload
          : Buffer.from(JSON.stringify(payload), 'utf8')
    const req = https.request(
      {
        method,
        host,
        path: urlPath,
        headers: {
          'User-Agent': 'totoro-heaven-release',
          Authorization: `token ${TOKEN}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          ...(data ? { 'Content-Type': contentType, 'Content-Length': data.length } : {}),
        },
      },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          let json = null
          try {
            json = text ? JSON.parse(text) : null
          } catch {
            /* 非 JSON 响应（如 404 空体） */
          }
          resolve({ status: res.statusCode, json, text })
        })
      },
    )
    req.on('error', reject)
    if (data) req.write(data)
    req.end()
  })
}

const apiHost = 'api.github.com'
const uploadHost = 'uploads.github.com'

/**
 * 取或建 release（幂等）。
 *
 * ⚠️ 2026-09-20 审计修复（**先草稿、齐了再公开**）：原先创建时就 `draft:false`，
 * 于是"zip 传成功、7z 传失败"会留下一个**已公开但缺附件**的 Release（用户点进去下载不到完整包，只能人工重跑）。
 * 现在：新建时 `draft:true`，全部附件传完由 `publishRelease()` 转正；复用已存在的 release 时也先回草稿再转正。
 */
async function ensureRelease() {
  const existing = await api('GET', apiHost, `/repos/${REPO}/releases/tags/${encodeURIComponent(TAG)}`)
  if (existing.status === 200 && existing.json && existing.json.id) {
    /**
     * ⚠️ 2026-09-21 审计修复（B5）：**已公开的 release 不能被"重跑"拉下线**。
     * 原先无论新建还是复用都 `draft:true`，于是"给已发布版本补附件/改说明"时先把它变草稿，
     * 中途上传失败（38MB 单次 POST，网络一抖就失败）⇒ 这个版本从公开页与 `/releases/latest` 上**消失**。
     * 判据：**草稿态只在"本来就是草稿"时保持**；已公开的保持公开，最后由 `publishRelease()` 统一转正。
     */
    const wasDraft = existing.json.draft === true
    console.log(`release ${TAG} 已存在（id=${existing.json.id}，draft=${wasDraft}），同步说明并复用`)
    const patched = await api('PATCH', apiHost, `/repos/${REPO}/releases/${existing.json.id}`, {
      name: TAG,
      body,
      prerelease: false,
      draft: wasDraft,
    })
    if (patched.status >= 300) {
      console.error(`更新 release 失败：HTTP ${patched.status} ${patched.text.slice(0, 300)}`)
      process.exit(1)
    }
    return patched.json
  }
  if (existing.status !== 404) {
    console.error(`查询 release 失败：HTTP ${existing.status} ${existing.text.slice(0, 300)}`)
    process.exit(1)
  }
  const created = await api('POST', apiHost, `/repos/${REPO}/releases`, {
    tag_name: TAG,
    name: TAG,
    body,
    draft: true,
    prerelease: false,
  })
  if (created.status >= 300) {
    console.error(`创建 release 失败：HTTP ${created.status} ${created.text.slice(0, 300)}`)
    process.exit(1)
  }
  console.log(`release ${TAG} 已创建为草稿（id=${created.json.id}）—— 附件全部上传成功后再公开`)
  return created.json
}

/** 附件齐了 → 把草稿转成正式公开的 Release（draft:false） */
async function publishRelease(releaseId) {
  const res = await api('PATCH', apiHost, `/repos/${REPO}/releases/${releaseId}`, {
    name: TAG,
    body,
    draft: false,
    prerelease: false,
  })
  if (res.status >= 300) {
    console.error(`公开 release 失败：HTTP ${res.status} ${res.text.slice(0, 300)}（附件已传好，可重跑本脚本）`)
    process.exit(1)
  }
  console.log('  已转为正式公开（draft=false）')
  return res.json
}

/**
 * 流式上传一个附件（2026-09-21，审计建议）。
 *
 * 原先 `fs.readFileSync(path)` 把**整个附件读进内存**（38MB 的 zip ⇒ 峰值可达 2 倍文件大小），
 * 附件再大就有 OOM 风险；而且慢上行时长时间**没有任何输出**，看起来像卡死。
 * 现在：**读流直传 + 显式 Content-Length**，并按 25% 打进度；失败**自动重试一次**
 * （上传失败最常见的原因就是网络抖动；每次重试都新建读流，避免复用已消费的流）。
 */
function uploadAssetStream(releaseId, spec) {
  return new Promise((resolve) => {
    const name = path.basename(spec.path)
    const declaredSize = fs.statSync(spec.path).size
    const attempt = (n) => {
      /** 只落定一次（多路错误通道共用；审计 B3：req/res 两条 error 路径都要能落定） */
      let settled = false
      let lastPct = 0
      const done = (result) => {
        if (settled) return
        settled = true
        resolve(result)
      }
      /** 失败：还有重试额度就换一条新读流重来；否则落定为失败 */
      const failed = (why) => {
        if (settled) return
        if (n < 2) {
          console.error(`  ${why} —— 重试一次…`)
          settled = true
          return attempt(n + 1)
        }
        done({ status: 0, text: why, json: null })
      }
      const req = https.request(
        {
          method: 'POST',
          host: uploadHost,
          path: `/repos/${REPO}/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`,
          headers: {
            'User-Agent': 'totoro-heaven-release',
            Authorization: `token ${TOKEN}`,
            Accept: 'application/vnd.github+json',
            'X-GitHub-Api-Version': '2022-11-28',
            'Content-Type': spec.contentType,
            'Content-Length': String(declaredSize),
          },
        },
        (res) => {
          const chunks = []
          res.on('data', (c) => chunks.push(c))
          // ⚠️ 审计 B3：响应流自己也会报错/被中止 —— 只监听 request 的 error 会漏，导致 Promise 永不落定（脚本看着像"还在传"）
          res.on('error', (e) => failed(`响应流出错（${e.message}）`))
          res.on('aborted', () => failed('响应被中止（连接被对端断开）'))
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8')
            let json = null
            try {
              json = JSON.parse(text)
            } catch {
              /* 保留原文，下面的错误分支会打印 */
            }
            if (res.statusCode >= 300) return failed(`上传失败（HTTP ${res.statusCode}）${text.slice(0, 200)}`)
            if (!json) return failed('上传返回了空 / 非 JSON 响应')
            // ⚠️ 审计 B2：以 GitHub 回显的 asset.size 为唯一真值（本地声明多少 ≠ 服务端真收到多少）
            if (Number(json.size) !== declaredSize) {
              console.error(
                `  ⚠️ 附件大小不一致：本地声明 ${declaredSize} 字节、GitHub 回显 ${json.size} 字节 —— 判为失败（不重试，避免两个坏附件互相覆盖）`,
              )
              return done({ status: res.statusCode, text, json: null })
            }
            done({ status: res.statusCode, text, json })
          })
        },
      )
      // ⚠️ 审计 B3：整条上传的超时（无进展 120 秒即断，走重试/失败分支；原先僵连接会永久悬挂）
      req.setTimeout(120000, () => req.destroy(new Error('上传超时（120 秒无进展）')))
      req.on('error', (err) => failed(`上传出错（${err.message}）`))
      const stream = fs.createReadStream(spec.path)
      stream.on('data', () => {
        const pct = Math.floor(((stream.bytesRead / declaredSize) * 100) / 25) * 25
        if (pct > lastPct) {
          lastPct = pct
          console.log(`  …正在上传 ${name}：${Math.min(pct, 100)}%`)
        }
      })
      stream.on('error', (err) => req.destroy(err))
      // ⚠️ 审计 B2 短读守卫：声明了多少字节，流就必须真的读出多少
      // （文件被并发改写/截断时，服务端收到 FIN 会照常回 201 ⇒ 不查就会把截断的坏附件当成功发出去）
      stream.on('end', () => {
        if (stream.bytesRead !== declaredSize) {
          req.destroy(new Error(`文件在读取过程中变了：声明 ${declaredSize} 字节、实读 ${stream.bytesRead} 字节`))
        }
      })
      stream.pipe(req)
    }
    attempt(1)
  })
}

/** 上传附件（同名先删，保证可重跑）；逐个上传 ASSETS 里的每个文件 */
async function uploadAssets(releaseId) {
  const list = await api('GET', apiHost, `/repos/${REPO}/releases/${releaseId}/assets`)
  const uploaded = []
  for (const spec of ASSETS) {
    const name = path.basename(spec.path)
    const sizeMb = (fs.statSync(spec.path).size / 1024 / 1024).toFixed(1)
    if (Array.isArray(list.json)) {
      for (const asset of list.json.filter((a) => a.name === name)) {
        const del = await api('DELETE', apiHost, `/repos/${REPO}/releases/assets/${asset.id}`)
        console.log(`  删除同名旧附件 ${name}（HTTP ${del.status}）`)
      }
    }
    const res = await uploadAssetStream(releaseId, spec)
    if (res.status >= 300 || !res.json) {
      console.error(`上传附件失败：${name} HTTP ${res.status} ${res.text.slice(0, 300)}`)
      process.exit(1)
    }
    console.log(`  附件上传成功：${name}（${sizeMb} MB，流式直传）`)
    uploaded.push(res.json)
  }
  return uploaded
}

async function main() {
  const release = await ensureRelease()
  const assets = await uploadAssets(release.id)

  if (DRAFT_ONLY) {
    const cur = await api('GET', apiHost, `/repos/${REPO}/releases/${release.id}`)
    const now = cur.json || release
    console.log('\n=== 草稿已就绪（--draft-only：不转正）===')
    console.log(`tag        : ${now.tag_name}`)
    console.log(`name       : ${now.name}`)
    console.log(`release id : ${now.id}`)
    console.log(`draft      : ${now.draft}（应为 true）`)
    for (const asset of assets) {
      console.log(`asset      : ${asset.name} (${asset.size} bytes)`)
      if (asset.digest) console.log(`  digest   : ${asset.digest}`)
    }
    console.log(`页面       : ${now.html_url}（草稿，仅协作者可见）`)
    console.log('下一步     : 另一端补附件与正文 → 四件齐后 PATCH draft:false 转正')
    return
  }

  // 附件齐了才公开（2026-09-20 审计修复：避免"已公开但缺附件"的半成品）
  const published = await publishRelease(release.id)

  console.log('\n=== 发布完成 ===')
  console.log(`tag        : ${published.tag_name}`)
  console.log(`name       : ${published.name}`)
  console.log(`release id : ${published.id}`)
  console.log(`draft      : ${published.draft}（应为 false）`)
  for (const asset of assets) {
    console.log(`asset      : ${asset.name} (${asset.size} bytes)`)
    if (asset.digest) console.log(`  digest   : ${asset.digest}`)
  }
  console.log(`页面       : ${published.html_url}`)
}

// ⚠️ .cjs 是 CommonJS：**不能**用顶层 await，必须包在 async main 里
main().catch((err) => {
  console.error('发布失败：', err)
  process.exit(1)
})
