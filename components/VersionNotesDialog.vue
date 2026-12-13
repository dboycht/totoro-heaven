<template>
  <!--
    「版本更新」弹窗（2026-11-28，用户口径）
    · 启动新版本时弹一次，说明这一版更新了什么；文案由用户用独立小编辑器写进
      `public/version-notes/<版本>.md`（解析规则见 `utils/mp/versionNotes.ts`）；
    · 组件本身不管状态：开关/版本/解析结果全由 `layouts/default.vue` 传进来（哑组件，好测）。
    · ⚠️ 文案渲染只用文本节点（`{{ }}` / `<strong>`），不碰 `v-html` —— 文案里写 HTML 也只是字面文字。
  -->
  <!-- 玻璃档挂上游 `GlassDialog`（面板/遮罩/焦点/Esc 归它）；浅色/深色仍是原来的 `v-dialog` -->
  <GlassDialog
    :model-value="modelValue"
    :title="`v${version} 更新了什么`"
    :max-width="620"
    scrollable
    primary-label="知道了"
    secondary-label="看完整版本说明"
    :on-primary="close"
    :on-secondary="goVersionPage"
    @update:model-value="(v: boolean) => emit('update:modelValue', v)"
  >
    <template #title>
      <v-card-title class="d-flex align-center ga-2 pt-4">
        <v-icon color="primary">mdi-party-popper</v-icon>
        <span>v{{ version }} 更新了什么</span>
      </v-card-title>
    </template>

    <v-card-subtitle class="text-caption">
      这一版的具体改动（整理自本机版本说明；完整历史见「版本」页）
    </v-card-subtitle>
    <v-card-text class="pt-2">
      <div v-if="notes.isEmpty" class="text-body-2 text-medium-emphasis">
        本版没有填写更新说明。
      </div>
      <template v-else>
        <template v-for="(block, i) in notes.blocks" :key="`b-${i}`">
          <ul v-if="block.kind === 'ul'" class="pl-5 mb-3">
            <li v-for="(item, j) in block.items" :key="`i-${j}`" class="text-body-2 mb-1">
              <template v-for="(seg, k) in item" :key="`s-${k}`">
                <strong v-if="seg.bold">{{ seg.text }}</strong>
                <template v-else>{{ seg.text }}</template>
              </template>
            </li>
          </ul>
          <component
            :is="block.kind === 'h' ? `h${block.level ?? 2}` : 'p'"
            v-else
            :class="block.kind === 'h' ? headingClass(block.level) : 'text-body-2 mb-3'"
          >
            <template v-for="(seg, k) in block.text" :key="`s-${k}`">
              <strong v-if="seg.bold">{{ seg.text }}</strong>
              <template v-else>{{ seg.text }}</template>
            </template>
          </component>
        </template>
      </template>
    </v-card-text>
    <template #actions>
      <v-card-actions class="px-4 pb-4">
        <v-btn variant="text" prepend-icon="mdi-history" @click="goVersionPage">看完整版本说明</v-btn>
        <v-spacer />
        <v-btn color="primary" variant="flat" @click="close">知道了</v-btn>
      </v-card-actions>
    </template>
  </GlassDialog>
</template>

<script setup lang="ts">
/**
 * 哑组件：只负责画。状态在 `useVersionNotes()`（被 `layouts/default.vue` 调用）。
 * 关闭有多条路径（点「知道了」/ 点「看完整版本说明」/ 按 Esc / 点遮罩 / 玻璃档上游的 Close）——
 * **都要标记已读**，否则下次启动还会弹同一版（用户会以为弹窗坏了）。统一点：`modelValue` 变 false。
 */
import type { ParsedVersionNotes } from '~/utils/mp/versionNotes'

const props = defineProps<{
  modelValue: boolean
  version: string
  notes: ParsedVersionNotes
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'seen'): void
}>()

/**
 * 关掉对话框。玻璃档与 `v-dialog` 都走这里 —— 把 `modelValue` 弄成 false，
 * "已读"由下面的 watcher 统一记（别在每个按钮里各记一次，漏一条就是"下次启动又弹"）。
 */
const close = () => emit('update:modelValue', false)

/**
 * 任何关闭路径（点「知道了」/ 点「看完整版本说明」/ Esc / 点遮罩 / 玻璃档上游的 Close）
 * 都会让 `modelValue` 变 false ⇒ 在这里统一记"看过"。
 */
watch(
  () => props.modelValue,
  (open) => {
    if (!open) emit('seen')
  },
)

/**
 * 小标题的三档字号（2026-12-07 用户指出「标题与小标题一样大」）：
 * 原先三级都套 `text-subtitle-2` ⇒ 编辑器的「H 标题 / h 小标题」两个按钮在弹窗里**长得一模一样**，
 * 级别只剩一个没人看的 HTML 标签。现在按级别分档：`#` = h6（20px）/ `##` = subtitle-1（16px）/
 * `###` = subtitle-2（14px）。编辑器预览（`tools/version-notes-editor/index.html` 的 `.dialog-body h*`）
 * 必须同步这三档字号，否则又变成"编辑时一样大、弹出来不一样"。
 */
const headingClass = (level: number | undefined): string => {
  const base = 'text-primary mb-2 mt-4'
  if (level === 1) return `text-h6 ${base}`
  if (level === 3) return `text-subtitle-2 ${base}`
  return `text-subtitle-1 ${base}`
}

const goVersionPage = () => {
  emit('update:modelValue', false)
  void navigateTo('/version-info')
}
</script>
