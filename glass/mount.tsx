/**
 * React 岛的挂载/卸载：一个容器进、一个 `Root` 出。
 *
 * 判据（踩了会泄漏或白屏）：
 *   ① 同一容器**只能** `createRoot` 一次；
 *   ② 卸载必须 `root.unmount()`，否则 canvas 与 WebGL 上下文留在内存里；
 *   ③ 只在客户端调用（本项目 `ssr:false`，但组件里仍要 `onMounted` 才碰 DOM）。
 *
 * ⚠️ 当前零引用：真正要用玻璃的页面再 import（见 `glass/README.md`）。
 */
import { createRoot, type Root } from 'react-dom/client'
import type { ReactNode } from 'react'

export function mountGlass(container: HTMLElement, node: ReactNode): Root {
  const root = createRoot(container)
  root.render(node)
  return root
}

export function unmountGlass(root: Root | null): void {
  try {
    root?.unmount()
  } catch {
    // 卸载异常不影响页面；React 会在下一次渲染前自行恢复
  }
}
