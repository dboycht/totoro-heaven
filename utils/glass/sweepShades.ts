/**
 * sweep 的四档颜色（2026-12-10 抽出共用）。
 *
 * 上游 `sweep` 的 `colors` 要**四档**，读法是"从波的背面到正面"：深 / 本色 / 浅 / 淡。
 * 走向照上游 demo 那一组（`BLUE = ['#0b3fb8', '#0a6cff', '#5aa9ff', '#d6e9ff']`）。
 *
 * 为什么单独成文件：玻璃动作按钮（「一键获取 token」）与真实提交那一下的过场都要同一套算法 ——
 * 两处各写一份就是两套口径，改一处忘一处。
 *
 * 纯函数、无框架依赖：谁都能 import。
 */

/** `#RGB` / `#RRGGBB` → 三通道；解析不了返回 `null`（调用方自己回落） */
export function parseHex(hex: string): [number, number, number] | null {
  const raw = String(hex ?? '').trim().replace('#', '')
  const full = raw.length === 3 ? raw.split('').map((c) => c + c).join('') : raw
  if (!/^[0-9a-f]{6}$/i.test(full)) return null
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) as [number, number, number]
}

/** 把 `base` 朝 `target` 混 `k`（0 = 原色，1 = 目标色） */
export function mixHex(base: string, target: string, k: number): string {
  const a = parseHex(base) ?? [0, 0, 0]
  const b = parseHex(target) ?? [0, 0, 0]
  const at = (x: number, y: number) =>
    Math.round(x + (y - x) * k)
      .toString(16)
      .padStart(2, '0')
  return `#${at(a[0], b[0])}${at(a[1], b[1])}${at(a[2], b[2])}`
}

/** 四档：深 / 本色 / 浅 / 淡（与 `sweep` 的 `colors` 同序） */
export function sweepShades(base: string): string[] {
  return [mixHex(base, '#000000', 0.45), base, mixHex(base, '#ffffff', 0.4), mixHex(base, '#ffffff', 0.82)]
}
