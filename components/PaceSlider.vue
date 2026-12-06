<script setup lang="ts">
/**
 * **配速滑杆**（2026-12-06 用户口径「配速换成一根拖动条」）
 *
 * 只画与转发事件，判据全在纯模块 `utils/mp/pacePick.ts`（有单测）：
 *   · 两端 = 本次任务允许区间（算不出区间时由父组件传入固定 4'00"~10'00"，`bounded=false`）；
 *   · 拖到哪就是哪 —— **结算不再抽签**，所以这里不提供"随机"语义，只有"换一个"（同桶内微调）；
 *   · 「换一个」是**同一个按钮**：两个页面分支共用本组件，避免复制出第二份同名按钮
 *     （`tests/mp/uiText.test.ts` 的模板守卫会抓重复按钮文案）。
 */
import { computed } from 'vue'
import { formatPace } from '~/utils/mp/runData'
import { PACE_SLIDER_STEP, clampPaceToBounds } from '~/utils/mp/pacePick'

const props = defineProps<{
  /** 当前配速（秒/公里） */
  modelValue: number
  /** 滑杆最快端（秒/公里，越小越快） */
  min: number
  /** 滑杆最慢端（秒/公里） */
  max: number
  /** `false` = 任务没下发配速要求，用的是固定范围 */
  bounded: boolean
  /** 忙碌时（正在跑/结算）禁用 */
  disabled?: boolean
  /** 「上次配速越界已取中点」这类提示（空串 = 不显示） */
  note?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', v: number): void
  /** 松手：父组件据此落盘记忆、并让真实路径的"拖动覆盖归档"生效 */
  (e: 'drag-end'): void
  /** 点了「换一个」 */
  (e: 'reroll'): void
}>()

/** 显示值始终夹在范围内（父组件传进来的值可能来自记忆或旧任务） */
const shown = computed(() => clampPaceToBounds(props.modelValue, { lo: props.min, hi: props.max }))

const onSlide = (v: unknown) => emit('update:modelValue', clampPaceToBounds(v, { lo: props.min, hi: props.max }))
</script>

<template>
  <div>
    <div class="d-flex align-center flex-wrap ga-3">
      <span class="text-body-2">配速</span>
      <v-slider
        :model-value="shown"
        :min="min"
        :max="max"
        :step="PACE_SLIDER_STEP"
        density="compact"
        hide-details
        thumb-label
        class="jitter-slider"
        style="min-width: 260px"
        :disabled="disabled"
        @update:model-value="onSlide"
        @end="emit('drag-end')"
      />
      <v-chip size="small" variant="tonal" color="secondary">{{ formatPace(shown) }} /km</v-chip>
      <v-btn size="x-small" variant="text" prepend-icon="mdi-dice-multiple" :disabled="disabled" @click="emit('reroll')">
        换一个
      </v-btn>
    </div>
    <div class="text-caption text-medium-emphasis">
      <slot name="prefix" />
      <template v-if="bounded">
        任务允许 <b>{{ formatPace(min) }}~{{ formatPace(max) }} /km</b>，拖到哪就用哪个值，结算不再抽签
      </template>
      <template v-else>
        任务没下发配速要求 ⇒ 按 <b>{{ formatPace(min) }}~{{ formatPace(max) }} /km</b> 自由选
      </template>
      <template v-if="note">　·　{{ note }}</template>
    </div>
  </div>
</template>
