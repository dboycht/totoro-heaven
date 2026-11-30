<script setup lang="ts">
/**
 * **配速曲线图**（2026-11-30，用户口径「配速曲线可视化」）
 *
 * 只画、不算：数据与缩放全在纯模块 `utils/mp/paceCurveChart.ts`（有单测），
 * 本组件只把算好的点序投影成 SVG 元素 —— 保证"图上看到的就是引擎要跑的形状"。
 *
 * 口径（三句话，界面上也写了）：
 *   · 横轴 = 进度（左 = 起跑，右 = 终点；点按时间均分 ⇒ 时间进度）；
 *   · 纵轴 = **瞬时配速**，越往上越慢（数字越大）；
 *   · 阴影带 = 随机抖动的 ±1σ（约 68% 的采样落在带内）；开跑后会在这条线两侧起伏，均值仍回到基准配速。
 */
import { computed } from 'vue'
import { formatPace } from '~/utils/mp/runData'
import { buildPaceCurveSeries, projectPaceSeries } from '~/utils/mp/paceCurveChart'
import type { PaceCurveId } from '~/utils/mp/paceCurve'

const props = defineProps<{
  /** 基准配速（跑步页当前档位；秒/公里） */
  baseSecPerKm: number
  curve: PaceCurveId
  depth: number
  jitter: number
}>()

/** 画布尺寸（SVG 用户单位 = px） */
const W = 560
const H = 168

const series = computed(() =>
  buildPaceCurveSeries({
    baseSecPerKm: props.baseSecPerKm,
    curve: props.curve,
    depth: props.depth,
    jitter: props.jitter,
  }),
)

const projected = computed(() => projectPaceSeries(series.value, { width: W, height: H }))

const pointsAttr = computed(() => projected.value.line.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '))
const bandAttr = computed(() => projected.value.band.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '))

/** 基准配速那条虚线在纵轴上的位置（由投影反推：用同样的 yMin/yMax 比例） */
const meanLineY = computed(() => {
  const { yMin, yMax } = projected.value
  const padTop = 10
  const innerH = H - padTop - 20
  const pace = series.value.baseSecPerKm
  return padTop + ((yMax - pace) / (yMax - yMin)) * innerH
})

const xTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => ({
  x: 46 + t * (W - 46 - 10),
  label: t === 0 ? '起跑' : t === 1 ? '终点' : `${Math.round(t * 100)}%`,
}))

/** 三处配速（界面小字用） */
const keyPoints = computed(() => [
  { label: '起跑', pace: series.value.startSecPerKm },
  { label: '中段', pace: series.value.midSecPerKm },
  { label: '终点', pace: series.value.endSecPerKm },
])
</script>

<template>
  <div class="pace-chart">
    <svg :viewBox="`0 0 ${W} ${H}`" class="pace-svg" role="img" aria-label="配速曲线：横轴是进度，纵轴是瞬时配速（越往上越慢）">
      <!-- 抖动带（±2σ）：先画，压在曲线下面 -->
      <polygon :points="bandAttr" class="pace-band" />

      <!-- 纵轴刻度（配速，越往上越慢） -->
      <g v-for="(tick, i) in projected.yTicks" :key="`y-${i}`">
        <line :x1="44" :x2="W - 10" :y1="tick.y" :y2="tick.y" class="pace-grid" />
        <text :x="40" :y="tick.y + 4" class="pace-axis-text" text-anchor="end">{{ formatPace(tick.paceSecPerKm) }}</text>
      </g>

      <!-- 基准配速（= 整场平均）虚线 -->
      <line :x1="46" :x2="W - 10" :y1="meanLineY" :y2="meanLineY" class="pace-mean" />

      <!-- 曲线本体 -->
      <polyline :points="pointsAttr" class="pace-line" />

      <!-- 横轴刻度 -->
      <g v-for="(tick, i) in xTicks" :key="`x-${i}`">
        <text :x="tick.x" :y="H - 6" class="pace-axis-text" text-anchor="middle">{{ tick.label }}</text>
      </g>
    </svg>

    <div class="d-flex flex-wrap ga-3 text-caption text-medium-emphasis mt-1">
      <span v-for="k in keyPoints" :key="k.label">{{ k.label }} <b>{{ formatPace(k.pace) }}</b>/km</span>
      <span>
        全程幅度 <b>{{ Math.round(series.spreadPct) }}%</b>
        <span class="text-disabled">（最快 {{ formatPace(series.fastestSecPerKm) }} · 最慢 {{ formatPace(series.slowestSecPerKm) }}）</span>
      </span>
    </div>
    <div class="text-caption text-medium-emphasis">
      纵轴是瞬时配速（<b>越往上越慢</b>）；阴影 = 随机抖动 ±1σ（约 68% 的采样落在带内），虚线 = 整场平均（= 所选档位）。
    </div>
  </div>
</template>

<style scoped>
.pace-chart {
  margin-top: 4px;
}
.pace-svg {
  width: 100%;
  height: auto;
  display: block;
  background: rgba(255, 255, 255, 0.02);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 6px;
}
.pace-band {
  fill: rgba(129, 199, 132, 0.16);
  stroke: none;
}
.pace-grid {
  stroke: rgba(255, 255, 255, 0.08);
  stroke-width: 1;
}
.pace-mean {
  stroke: rgba(255, 255, 255, 0.35);
  stroke-width: 1;
  stroke-dasharray: 4 4;
}
.pace-line {
  fill: none;
  stroke: #81c784;
  stroke-width: 2;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.pace-axis-text {
  fill: rgba(255, 255, 255, 0.55);
  font-size: 10px;
}
</style>
