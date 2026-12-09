<template>
  <!--
    「切到液态玻璃浅色」时的整页扫过效果（2026-12-09，用户要求）。
    ⚠️ 只对这一档生效：触发点在 `composables/useAppTheme.ts` 的 `setThemeMode()`，那里只认 `glass-light`。
    两层：① 从点击处向外扩散的冷白光晕（clip-path 圆）；② 同心的玻璃边缘环（scale + 淡出）。
    浮层 `pointer-events: none`、有 `animationend` 自行摘除 ⇒ 不挡操作、不留残影。
  -->
  <Teleport v-if="current" to="body">
    <div
      :key="current.seq"
      class="theme-sweep"
      :style="{ '--sweep-x': `${current.x}px`, '--sweep-y': `${current.y}px` }"
      aria-hidden="true"
      @animationend="finish"
    >
      <span class="theme-sweep__wash" />
      <span class="theme-sweep__ring" />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { useAppTheme, type ThemeSweepEvent } from '~/composables/useAppTheme'

const { sweep } = useAppTheme()

/** 正在播放的那一次（`null` = 没在放）。`seq` 作 key ⇒ 连续切换会重新起动画而不是忽略 */
const current = ref<ThemeSweepEvent | null>(null)

watch(
  sweep,
  (ev) => {
    if (ev) current.value = ev
  },
  { immediate: true },
)

/**
 * 动画结束即摘掉浮层。两层时长相同，`animationend` 冒泡到容器，先到的那次就清。
 * ⚠️ 用事件而不是定时器：系统开了"减少动态效果"时动画不跑（CSS 里也 `display:none`），定时器会留下浮层。
 */
function finish(): void {
  current.value = null
}
</script>

<style scoped>
.theme-sweep {
  position: fixed;
  inset: 0;
  z-index: 2100;
  overflow: hidden;
  pointer-events: none;
}

/* ① 扩散光晕：从点击处"化开"一片冷白，读完就淡出 */
.theme-sweep__wash {
  position: absolute;
  inset: 0;
  background:
    radial-gradient(
      circle at var(--sweep-x, 50vw) var(--sweep-y, 50vh),
      rgba(255, 255, 255, 0.52) 0%,
      rgba(226, 244, 255, 0.3) 26%,
      rgba(255, 255, 255, 0.08) 52%,
      rgba(255, 255, 255, 0) 70%
    );
  clip-path: circle(0% at var(--sweep-x, 50vw) var(--sweep-y, 50vh));
  animation: theme-sweep-wash 760ms cubic-bezier(0.22, 0.61, 0.36, 1) both;
  will-change: clip-path, opacity;
}

/* ② 玻璃边缘环：同心地向外推开，像一层玻璃化开的边缘 */
.theme-sweep__ring {
  position: absolute;
  left: var(--sweep-x, 50vw);
  top: var(--sweep-y, 50vh);
  width: 60vmax;
  height: 60vmax;
  margin: -30vmax 0 0 -30vmax;
  border: 2px solid rgba(255, 255, 255, 0.55);
  border-radius: 50%;
  box-shadow:
    0 0 28px rgba(190, 235, 255, 0.55),
    inset 0 0 24px rgba(255, 255, 255, 0.35);
  opacity: 0;
  transform: scale(0.05);
  animation: theme-sweep-ring 760ms cubic-bezier(0.22, 0.61, 0.36, 1) both;
  will-change: transform, opacity;
}

@keyframes theme-sweep-wash {
  0% {
    clip-path: circle(0% at var(--sweep-x) var(--sweep-y));
    opacity: 0;
  }
  14% {
    opacity: 1;
  }
  70% {
    opacity: 0.85;
  }
  100% {
    clip-path: circle(150% at var(--sweep-x) var(--sweep-y));
    opacity: 0;
  }
}

@keyframes theme-sweep-ring {
  0% {
    opacity: 0;
    transform: scale(0.05);
  }
  12% {
    opacity: 0.9;
  }
  100% {
    opacity: 0;
    transform: scale(1.2);
  }
}

/* 系统"减少动态效果"：这类整页动画一律不放（与 `assets/css/main.css` 的页面过渡同一口径） */
@media (prefers-reduced-motion: reduce) {
  .theme-sweep {
    display: none;
  }
}
</style>
