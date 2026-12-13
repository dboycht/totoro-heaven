<script setup lang="ts">
/**
 * **配速曲线图**（2026-11-30，用户口径「配速曲线可视化」）
 *
 * 只画、不算：数据与缩放全在纯模块 `utils/mp/paceCurveChart.ts`（有单测），
 * 本组件只把算好的点序投影成 SVG 元素 —— 保证"图上看到的就是引擎要跑的形状"。
 *
 * 口径（界面上也写了）：
 *   · 横轴 = 进度（左 = 起跑，右 = 终点；点按时间均分 ⇒ 时间进度）；
 *   · 纵轴 = **瞬时配速**，越往上越慢（数字越大）；
 *   · **亮线 = 按当前 σ/ρ 抽出来的一条痕迹**，并做了**轻度平滑**（用户 2026-11-30 两轮反馈：
 *     先是"太光滑"，改成原始抽样后又"全是毛刺"）⇒ 现在留"略带起伏"的慢漂，
 *     逐点抖动的真实幅度交给阴影带；「换一条」只换种子、不换参数；
 *   · 点线 = 计划形状（平滑包络，供对照）；阴影 = ±1σ；虚线 = 整场平均（= 所选档位）。
 */
import { computed, ref } from 'vue'
import { formatPace } from '~/utils/mp/runData'
import { buildPaceCurveSeries, projectPaceSeries } from '~/utils/mp/paceCurveChart'
import type { PaceCurveId } from '~/utils/mp/paceCurve'

/** 抽样种子：只影响"抽到哪一条"，不改任何参数（「换一条」按钮换它） */
const seed = ref(20261130)
const reroll = () => {
  seed.value = (Math.imul(seed.value, 1103515245) + 12345) >>> 0
}

const props = defineProps<{
  /** 基准配速（跑步页当前档位；秒/公里） */
  baseSecPerKm: number
  curve: PaceCurveId
  depth: number
  jitter: number
  /** 抖动自相关（与生成器同义；默认 0.88） */
  rho: number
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
    rho: props.rho,
    seed: seed.value,
    // 采样 121 点；再按约 11 点（≈ 全程 9%）做居中平滑 ⇒ "略带起伏"而不是满屏毛刺
    samples: 121,
    smooth: 11,
  }),
)

const projected = computed(() => projectPaceSeries(series.value, { width: W, height: H }))

const pointsAttr = computed(() => projected.value.line.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '))
const traceAttr = computed(() => projected.value.trace.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '))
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

      <!-- 计划形状（平滑包络）：细点线，供对照 -->
      <polyline :points="pointsAttr" class="pace-plan" />
      <!-- 抽样痕迹（含随机抖动）：图上那条有毛刺的亮线 -->
      <polyline :points="traceAttr" class="pace-line" />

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
      <v-spacer />
      <v-btn size="x-small" variant="text" prepend-icon="mdi-dice-multiple-outline" @click="reroll">换一条</v-btn>
    </div>
    <div class="text-caption text-medium-emphasis">
      纵轴是瞬时配速（<b>越往上越慢</b>）；<b>亮线</b> = 按当前抖动参数抽到的一条（略带起伏，已做轻度平滑），
      点线 = 计划形状，阴影 = 逐点抖动范围（±1σ），虚线 = 整场平均（= 滑杆上那个配速）。「换一条」只换种子，不改参数。
    </div>
  </div>
</template>

<style scoped>
.pace-chart {
  margin-top: 4px;
}
/*
 * ⚠️ 这套线条/刻度的颜色**必须跟主题走**，不能写死白色（2026-12-13 用户问"为什么没有坐标轴"）：
 *   原来全是 `rgba(255, 255, 255, …)` —— 深色皮肤下正常，浅色与液态玻璃浅色下就是白字画在白底上，
 *   坐标轴、网格、平均虚线、计划点线全都"看不见"（DOM 里其实一直都在，只是颜色等于背景）。
 *   现在统一用 `currentColor` + `*-opacity`：文字色由 light/dark 主题给（玻璃也遵守这条），
 *   所以两档都不用各写一份。SVG 的边框/底色用中性灰（两档都成立）。
 */
.pace-svg {
  width: 100%;
  height: auto;
  display: block;
  background: rgba(128, 128, 128, 0.05);
  border: 1px solid rgba(128, 128, 128, 0.28);
  border-radius: 6px;
}
.pace-band {
  fill: rgba(129, 199, 132, 0.16);
  stroke: none;
}
.pace-grid {
  stroke: currentColor;
  stroke-opacity: 0.12;
  stroke-width: 1;
}
.pace-mean {
  stroke: currentColor;
  stroke-opacity: 0.38;
  stroke-width: 1;
  stroke-dasharray: 4 4;
}
.pace-plan {
  fill: none;
  stroke: currentColor;
  stroke-opacity: 0.32;
  stroke-width: 1;
  stroke-dasharray: 2 3;
}
.pace-line {
  fill: none;
  stroke: #81c784;
  stroke-width: 1.6;
  stroke-linejoin: round;
  stroke-linecap: round;
}
.pace-axis-text {
  fill: currentColor;
  fill-opacity: 0.6;
  font-size: 10px;
}
</style>
