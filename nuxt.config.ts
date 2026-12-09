import { defineNuxtConfig } from 'nuxt/config'
import { transform as esbuildTransform } from 'esbuild'

/**
 * React 的 `.tsx` 由**这个插件**编译（2026-12-08）。
 *
 * 背景：Nuxt 默认注册 `@vitejs/plugin-vue-jsx`，默认 include 是 `/\.[jt]sx$/` ⇒ 所有 `.tsx` 归它，
 * 玻璃库（React）会被编译成 Vue 的 VNode，React 渲染时抛
 * `Objects are not valid as a React child (found: object with keys {__v_isVNode, ...})`。
 * 把它排除（`vite.vueJsx`）之后仍不行：`.nuxt/tsconfig.json` 是 `jsx: preserve`（Nuxt 把 JSX 交给 Vue 插件），
 * Vite 内置的 esbuild 于是**原样留下 JSX** ⇒ 导入分析报 `invalid JS syntax`。
 *
 * 所以：`enforce: 'pre'` 抢在 Vue 的 JSX 插件之前，用 esbuild 把 React 侧 `.tsx`（玻璃库 + 玻璃岛）
 * 直接编译成 JS（automatic 运行时、含类型擦除），后面谁都不必再管 JSX。
 * 判据：`curl 'http://127.0.0.1:3000/_nuxt/components/glass-nav/nav.tsx' | head -2`
 * 必须是 `react/jsx-runtime`；出现 `createVNode ... from "vue"` 就是本插件没生效。
 *
 * 🔴 **新增 React 岛 = 改这一处（2026-12-09 踩过）**：`REACT_TSX` 与下面 `vite.vueJsx.exclude` 都是
 *   **按路径前缀**匹配，两处必须同时放宽。漏了会静默变成 Vue VNode —— 症状是 React 抛
 *   `Objects are not valid as a React child (found: object with keys {__v_isVNode, ...})`，
 *   而**只写 `createElement`、没有 JSX 的岛照样正常**（于是看着像"个别组件坏了"）。
 *   所以约定：React 岛一律放 `components/glass-<名字>/`，下面两条按 `components/glass-` 前缀收。
 */
const REACT_TSX = /(?:^|\/)(?:glass\/liquid-glass|glass|components\/glass-[a-z-]+)\//

function reactTsxPlugin() {
  return {
    name: 'totoro-react-tsx',
    enforce: 'pre' as const,
    async transform(code: string, id: string) {
      const file = id.split('?')[0] ?? ''
      if (!file.endsWith('.tsx') || !REACT_TSX.test(file)) return null
      const out = await esbuildTransform(code, {
        loader: 'tsx',
        jsx: 'automatic',
        target: 'es2022',
        sourcemap: true,
        sourcefile: file,
      })
      // ⚠️ 2026-12-09（`nuxi typecheck` 查出）：原写 `map: out.js` —— esbuild 的 `TransformResult`
      //    只有 `.code` / `.map`（**没有 `.js`**）⇒ 那是个静默的**源映射丢失** bug（`map` 恒为 undefined）。
      //    正确取值就是 `out.map`（JSON 字符串，Vite 的 `SourceMapInput` 收字符串）。
      return { code: out.code, map: out.map }
    },
  }
}

export default defineNuxtConfig({
  // ⚠️ 2026-09-17 修正（vue-tsc 查出后**再更正**）：原先写在**根级**的 `compatibilityDate` 让 typecheck 失败
  //    （`nuxt 3.9.1` 的 `NuxtConfig` 类型里没有这个键），但它**并不是空操作** ——
  //    移除后 Nitro 立刻警告 `Using 2024-04-03 as fallback`，说明这个值是**被 Nitro 消费**的。
  //    正解：放进 `nitro.compatibilityDate`（既有类型、又真正生效），值保持原样不变。
  devtools: { enabled: false },
  ssr: false,
  modules: [],
  css: [
    'vuetify/styles',
    '@mdi/font/css/materialdesignicons.css',
    '~/assets/css/main.css',
    // 玻璃皮肤（2026-12-08）：常驻加载，只有 `<html class="glass">` 时才改外观；
    // ⚠️ 不是 `assets/css/glass.css` —— 那个是 Tailwind 的 utilities 层，只给 glass/ 组件用，别混。
    '~/assets/css/glass-theme.css',
  ],
  // ⚠️ 2026-09-17 修正（vue-tsc 查出）：原先写的是 `watch: { ignored: [...] }` ——
  //    **Nuxt 没有这个选项**（`watch` 的类型是 `(string|RegExp)[]`），即这段配置**从未生效**。
  //    真正让 dev 不监听 13MB 逆向材料目录的是下面 `vite.server.watch.ignored`；
  //    这里改用 Nuxt 的顶层 `ignore`（构建期忽略），两处配合才与注释的意图一致。
  ignore: ['**/_mp-analyze/**', '**/.mp-test-build/**'],
  typescript: {
    tsConfig: {
      compilerOptions: {
        // tests/mp 用**显式 `.ts` 后缀**导入（Node `--test` + 类型剥离需要），
        // 与 `tsconfig.mp.json` 保持一致；否则 `nuxi typecheck` 会对每个测试文件报 TS5097。
        allowImportingTsExtensions: true,
      },
    },
  },
  /**
   * ⚠️ **只影响 `npm run dev`，不影响 build / 打包 EXE**（判据见 `ERROR.md` E59）：
   *   · 生产产物在 `.output/server/index.mjs` 里按 `process.env.NITRO_HOST || process.env.HOST` 绑地址（产物里**没有** devServer）；
   *   · 打包 EXE 由 `pack/sea/launcher.mjs` 显式设 `NITRO_HOST=127.0.0.1`（端口由 `pickPort()` 定）。
   *
   * 🆕 2026-09-20 加 `host`：不写 host 时 Nitro 会绑 `localhost` 解析出的**第一个**地址（本机是 `::1`），于是
   *   ① 一大堆验证脚本默认的 `127.0.0.1` 全连不上；
   *   ② 🔴 **「一键获取 token」直接废掉** —— 扫描器把候选 POST 回 `http://127.0.0.1:<port>/api/local/token-import`
   *      （`server/api/local/token-scan/start.post.ts:16`），只绑 `::1` 时回传连接被拒 ⇒ 扫描器 `exit 1`、
   *      界面报"扫描器未回传结果（退出码 1）"（看起来像被杀软拦截，实为地址族不匹配）。
   *   这正是 `server/utils/tokenScanState.ts:91` 注释里"dev 用 `--host 127.0.0.1`"的前提 ⇒ 现在固化进配置。
   */
  devServer: {
    port: 3000,
    host: '127.0.0.1',
  },
  /**
   * 🆕 玻璃库（`glass/`）的 Tailwind：只在这里注册插件，**不放根级 `postcss.config.cjs`**
   * （Nuxt 明确不支持那个文件：`Using postcss.config.cjs is not supported together with Nuxt`，
   *   写在那里等于没装 —— Tailwind 根本不会跑，将来接进页面会得到一堆没样式的组件）。
   *
   * 无害的判据：Vuetify 与 `assets/css/main.css` 里没有 `@tailwind` 指令 ⇒ Tailwind 原样放过，
   * 不改写一个字节；只有 `assets/css/glass.css`（目前没被任何页面 import）会被处理。
   * 不加 autoprefixer：项目本来没跑过它，加了会让现有 CSS 多出厂商前缀。
   */
  postcss: {
    plugins: {
      tailwindcss: {},
    },
  },
  vite: {
    /**
     * 🆕 玻璃库（`glass/`）要用 `.tsx`：React 的 JSX 编译只作用于 `glass/**` 与将来引用它的文件，
     * Vue SFC 与现有 .ts 不经过它。
     *
     * ⚠️ 当前没有任何页面引用玻璃库 ⇒ 这个插件命中 0 个模块，客户端产物与装它之前一致
     * （判据见 `glass/README.md`：`grep -rl react-dom .output/public` 必须无输出）。
     */
    /** React 侧 `.tsx` 的编译器（见文件顶部 `reactTsxPlugin` 的长注释） */
    plugins: [reactTsxPlugin()],

    /** Vue 的 JSX 插件不碰 React 的文件（双保险；`plugins` 里的 pre 插件已先编译掉 JSX）
     *  ⚠️ 与上面 `REACT_TSX` 同一条前缀规则：新增 React 岛目录要两处一起改（见那段注释）。 */
    vueJsx: {
      exclude: [/glass\/liquid-glass/, /components\/glass-/],
    },
    server: {
      watch: {
        ignored: ['**/_mp-analyze/**', '**/.mp-test-build/**'],
      },
      hmr: {
        port: 3000,
        protocol: 'ws',
        host: 'localhost',
      },
    },
    optimizeDeps: {
      include: ['ky'],
    },
    vue: {
      template: {
        transformAssetUrls: {
          video: ['src', 'poster'],
          source: ['src'],
          img: ['src'],
        },
      },
    },
  },
  build: {
    transpile: ['vuetify'],
  },
  app: {
    head: {
      title: '龙猫天堂 · 阳光跑助手',
      /**
       * 主题预热（2026-12-08）：`ssr:false` 下页面是空的 `index.html`，先渲染再挂载 Vue；
       * 选浅色的人每次启动都会先看到一帧深色底（`main.css` 的默认 `--app-bg: #121212`）。
       * 这段同步脚本在 `<head>` 里就跑，把 `data-theme` / `dark` class / `color-scheme` 先定好，
       * 首帧就是正确颜色；真正的状态仍在 `composables/useAppTheme.ts`（下面的键名必须与它一致）。
       */
      script: [
        {
          innerHTML: `(function(){try{var k='totoro_theme_mode_v1';var m=localStorage.getItem(k)||'dark';if(m==='glass-dark'){m='dark'}else if(m==='glass-auto'){m='system'}var g=m==='glass-light';var b=g?'light':m;var d=b==='system'?window.matchMedia('(prefers-color-scheme: dark)').matches:b==='dark';var r=d?'dark':'light';var e=document.documentElement;e.dataset.theme=r;if(d){e.classList.add('dark')}if(g){e.classList.add('glass')}e.style.colorScheme=r}catch(_){}})()`,
        },
      ],
      meta: [
        { charset: 'utf-8' },
        { name: 'viewport', content: 'width=device-width, initial-scale=1' },
        { name: 'description', content: '阳光跑（乐学/龙猫校园）跑步记录辅助工具 · 微信小程序后端线' },
      ],
      link: [
        { rel: 'icon', type: 'image/x-icon', href: '/favicon.ico' },
        { rel: 'icon', type: 'image/vnd.microsoft.icon', href: '/logo.ico' },
      ],
    },
  },
  runtimeConfig: {
    mp: {
      // 微信小程序后端（「龙猫体育锻炼」，AppID wx8e8598deed63f9b1）
      // 唯一的后端目标：旧 App 后端 `app.xtotoro.com` 已于 1.0.4 停止支持并彻底移除
      baseUrl: 'https://wxxcx.xtotoro.com',
    },
  },
  nitro: {
    // 从根级挪到这里（2026-09-17）：值不变，但这是 Nitro **声明过**的键 —— 既有类型检查、
    // 又能真正生效（根级那个位置虽然被 Nitro 读到了，却过不了 TypeScript）。
    compatibilityDate: '2024-04-03',
    output: {
      dir: '.output',
    },
  },
})
