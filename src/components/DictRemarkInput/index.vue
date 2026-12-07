<!-- 通用「预设选择 + 自由输入」组件（阶段 D1）
  - combo 模式：上方快捷预设（<=5 条胶囊标签，>5 条可搜索下拉）+ 下方自由文本域
  - select-creatable 模式：单行可搜索可创建下拉（短文本表单复用）
  - 支持默认项自动预填、用户输入防覆盖守卫、刷新同步与跳转字典数据维护 -->
<template>
  <div class="dict-remark-input">
    <div class="dict-remark-input__header">
      <span v-if="mode === 'combo' && items.length > 0" class="dict-remark-input__title">
        常用意见
      </span>
      <div class="dict-remark-input__actions">
        <ElTooltip content="刷新常用选项" placement="top">
          <ElButton
            link
            type="primary"
            size="small"
            class="dict-remark-input__action-btn"
            :disabled="disabled || !dictName"
            :loading="loading"
            aria-label="刷新常用选项"
            @click="refreshDict"
          >
            <template #icon>
              <ElIcon :class="{ 'is-loading': loading }">
                <Refresh />
              </ElIcon>
            </template>
          </ElButton>
        </ElTooltip>
        <ElButton
          v-perm="'platform:dict:update'"
          link
          type="primary"
          size="small"
          class="dict-remark-input__action-btn"
          :disabled="disabled || !dictName"
          @click="openDictManage"
        >
          自定义话术
          <ElIcon class="ml-0.5">
            <TopRight />
          </ElIcon>
        </ElButton>
      </div>
    </div>

    <template v-if="mode === 'combo'">
      <div v-if="items.length > 0" class="dict-remark-input__presets">
        <div v-if="resolvedPresetLayout === 'tags'" class="dict-remark-input__tags">
          <template v-for="item in items" :key="item.id || `${item.label}-${item.value}`">
            <ElTooltip
              v-if="item.value !== item.label"
              :content="item.value"
              placement="top"
              :show-after="300"
            >
              <ElTag
                :type="mapTagType(item.type)"
                :effect="isPresetSelected(item) ? 'dark' : 'plain'"
                class="dict-remark-input__tag"
                :class="{ 'is-disabled': disabled }"
                @click="handleTagClick(item)"
              >
                {{ item.label }}
              </ElTag>
            </ElTooltip>
            <ElTag
              v-else
              :type="mapTagType(item.type)"
              :effect="isPresetSelected(item) ? 'dark' : 'plain'"
              class="dict-remark-input__tag"
              :class="{ 'is-disabled': disabled }"
              @click="handleTagClick(item)"
            >
              {{ item.label }}
            </ElTag>
          </template>
        </div>

        <ElSelect
          v-else
          v-model="selectedPresetValue"
          filterable
          clearable
          :disabled="disabled"
          placeholder="搜索并选择常用意见（选择后可在下方继续编辑）"
          class="w-full"
          @change="handleSelectPresetChange"
        >
          <ElOption
            v-for="item in items"
            :key="item.id || `${item.label}-${item.value}`"
            :label="item.label"
            :value="item.value"
          >
            <div class="dict-remark-input__option" :title="item.value">
              <span class="dict-remark-input__option-label">{{ item.label }}</span>
              <span v-if="item.value !== item.label" class="dict-remark-input__option-value">
                {{ item.value }}
              </span>
            </div>
          </ElOption>
        </ElSelect>
      </div>

      <ElInput
        type="textarea"
        :model-value="modelValue"
        :rows="rows"
        :maxlength="maxlength"
        :placeholder="placeholder"
        :disabled="disabled"
        show-word-limit
        @update:model-value="handleManualInput"
      />
    </template>

    <ElSelect
      v-else
      :model-value="modelValue"
      filterable
      allow-create
      default-first-option
      clearable
      :disabled="disabled"
      :placeholder="placeholder"
      class="w-full"
      @update:model-value="handleSelectCreatableChange"
    >
      <ElOption
        v-for="item in items"
        :key="item.id || `${item.label}-${item.value}`"
        :label="item.label"
        :value="item.value"
      >
        <div class="dict-remark-input__option" :title="item.value">
          <span class="dict-remark-input__option-label">{{ item.label }}</span>
          <span v-if="item.value !== item.label" class="dict-remark-input__option-value">
            {{ item.value }}
          </span>
        </div>
      </ElOption>
    </ElSelect>
  </div>
</template>

<script setup lang="ts">
  import { computed, nextTick, ref, watch } from 'vue'
  import { useRouter } from 'vue-router'
  import { Refresh, TopRight } from '@element-plus/icons-vue'
  import { useDict, type DictItem } from '@/composables/useDict'

  defineOptions({ name: 'DictRemarkInput' })

  export type DictRemarkMode = 'combo' | 'select-creatable'
  export type DictPresetLayout = 'auto' | 'tags' | 'select'
  type ElTagType = 'primary' | 'success' | 'warning' | 'danger' | 'info'

  export interface DictRemarkInputProps {
    modelValue: string
    dictName: string
    mode?: DictRemarkMode
    presetLayout?: DictPresetLayout
    autoFillDefault?: boolean
    appendMode?: boolean
    rows?: number
    maxlength?: number
    placeholder?: string
    disabled?: boolean
  }

  const props = withDefaults(defineProps<DictRemarkInputProps>(), {
    mode: 'combo',
    presetLayout: 'auto',
    autoFillDefault: true,
    appendMode: false,
    rows: 3,
    maxlength: 500,
    placeholder: '请输入说明或意见',
    disabled: false
  })

  const emit = defineEmits<{
    (e: 'update:modelValue', value: string): void
    (e: 'select-preset', item: DictItem): void
  }>()

  const router = useRouter()
  const { items, defaultItem, loading, refresh, ensureLoaded } = useDict(() => props.dictName)

  const hasUserEdited = ref(false)
  const hasAutoFilled = ref(false)
  const selectedPresetValue = ref('')

  const resolvedPresetLayout = computed<'tags' | 'select'>(() => {
    if (props.presetLayout === 'tags' || props.presetLayout === 'select') {
      return props.presetLayout
    }
    return items.value.length <= 5 ? 'tags' : 'select'
  })

  const mapTagType = (rawType?: string): ElTagType => {
    switch (rawType) {
      case 'primary':
      case 'success':
      case 'warning':
      case 'danger':
      case 'info':
        return rawType
      default:
        return 'info'
    }
  }

  const applyMaxLength = (text: string): string => {
    if (props.maxlength > 0 && text.length > props.maxlength) {
      return text.slice(0, props.maxlength)
    }
    return text
  }

  const isPresetSelected = (item: DictItem): boolean => {
    return props.modelValue.trim() !== '' && props.modelValue.trim() === item.value.trim()
  }

  const tryAutoFillDefault = (): void => {
    if (!props.autoFillDefault) return
    if (hasUserEdited.value || hasAutoFilled.value) return
    if (props.modelValue.trim() !== '') return
    if (!defaultItem.value) return

    hasAutoFilled.value = true
    emit('update:modelValue', applyMaxLength(defaultItem.value.value))
  }

  watch(
    [defaultItem, () => props.autoFillDefault],
    () => {
      tryAutoFillDefault()
    },
    { immediate: true }
  )

  watch(
    () => props.dictName,
    () => {
      hasAutoFilled.value = false
      selectedPresetValue.value = ''
      tryAutoFillDefault()
    }
  )

  watch(
    [() => props.modelValue, items],
    ([val]) => {
      const trimmed = val.trim()
      if (!trimmed) {
        selectedPresetValue.value = ''
        return
      }
      const matched = items.value.find((item) => item.value.trim() === trimmed)
      selectedPresetValue.value = matched ? matched.value : ''
    },
    { immediate: true }
  )

  const handleManualInput = (val: string): void => {
    hasUserEdited.value = true
    emit('update:modelValue', val)
  }

  const applyPresetItem = (item: DictItem): void => {
    hasUserEdited.value = true
    let nextValue = item.value
    if (props.appendMode && props.modelValue.trim() !== '') {
      nextValue = `${props.modelValue.replace(/\s+$/, '')}\n${item.value}`
    }
    emit('update:modelValue', applyMaxLength(nextValue))
    emit('select-preset', item)
  }

  const handleTagClick = (item: DictItem): void => {
    if (props.disabled) return
    applyPresetItem(item)
  }

  const handleSelectPresetChange = (val: string | undefined): void => {
    if (!val) {
      selectedPresetValue.value = ''
      return
    }
    const matched = items.value.find((item) => item.value === val)
    if (matched) {
      applyPresetItem(matched)
    }
  }

  const handleSelectCreatableChange = (val: string | undefined): void => {
    hasUserEdited.value = true
    const nextValue = typeof val === 'string' ? applyMaxLength(val) : ''
    emit('update:modelValue', nextValue)
    const matched = items.value.find((item) => item.value === nextValue)
    if (matched) {
      emit('select-preset', matched)
    }
  }

  const refreshDict = async (): Promise<void> => {
    if (props.disabled || !props.dictName) return
    await refresh()
    tryAutoFillDefault()
  }

  const resetAutoFillState = (): void => {
    hasUserEdited.value = false
    hasAutoFilled.value = false
    selectedPresetValue.value = ''
    void nextTick(async () => {
      await ensureLoaded()
      tryAutoFillDefault()
    })
  }

  const openDictManage = (): void => {
    if (!props.dictName) return
    const target = router.resolve({
      path: '/system/dict-data',
      query: { dict_name: props.dictName }
    })
    window.open(target.href, '_blank', 'noopener,noreferrer')
  }

  defineExpose({
    refreshDict,
    resetAutoFillState
  })
</script>

<style scoped lang="scss">
  .dict-remark-input {
    display: flex;
    flex-direction: column;
    gap: 8px;
    width: 100%;

    &__header {
      display: flex;
      gap: 8px;
      align-items: center;
      justify-content: space-between;
      min-height: 22px;
    }

    &__title {
      font-size: 12px;
      font-weight: 500;
      color: var(--el-text-color-secondary);
    }

    &__actions {
      display: flex;
      gap: 8px;
      align-items: center;
      margin-left: auto;
    }

    &__action-btn {
      padding: 0 2px;
      font-size: 12px;
    }

    &__presets {
      width: 100%;
    }

    &__tags {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
    }

    &__tag {
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      cursor: pointer;
      user-select: none;
      transition: transform 0.15s ease;

      &:hover:not(.is-disabled) {
        transform: translateY(-1px);
      }

      &.is-disabled {
        cursor: not-allowed;
        opacity: 0.6;
      }
    }

    &__option {
      display: flex;
      gap: 12px;
      align-items: center;
      justify-content: space-between;
      width: 100%;
    }

    &__option-label {
      flex-shrink: 0;
      font-weight: 500;
    }

    &__option-value {
      overflow: hidden;
      font-size: 12px;
      color: var(--el-text-color-secondary);
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }
</style>
