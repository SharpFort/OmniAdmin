<!-- 通用审核/驳回二次确认弹窗组件（阶段 D1）
  统一封装顶部警告提示、目标摘要、常用话术预设与自由编辑输入及必填校验，
  替代零散的 ElMessageBox.prompt -->
<template>
  <ElDialog
    :model-value="modelValue"
    :title="title"
    :width="width"
    :close-on-click-modal="!loading"
    :close-on-press-escape="!loading"
    :show-close="!loading"
    align-center
    @update:model-value="handleVisibleChange"
  >
    <div class="reject-reason-dialog">
      <ElAlert
        v-if="warningText"
        :title="warningText"
        type="warning"
        show-icon
        :closable="false"
        class="reject-reason-dialog__alert"
      />

      <div v-if="targetSummary" class="reject-reason-dialog__summary">
        {{ targetSummary }}
      </div>

      <ElForm
        ref="formRef"
        :model="formModel"
        :rules="formRules"
        label-position="top"
        @submit.prevent
      >
        <ElFormItem :label="label" prop="remark" class="reject-reason-dialog__form-item">
          <DictRemarkInput
            ref="remarkInputRef"
            v-model="formModel.remark"
            :dict-name="dictName"
            :preset-layout="presetLayout"
            :auto-fill-default="autoFillDefault"
            :append-mode="appendMode"
            :rows="rows"
            :maxlength="maxlength"
            :placeholder="placeholder"
            :disabled="loading"
          />
        </ElFormItem>
      </ElForm>
    </div>

    <template #footer>
      <div class="reject-reason-dialog__footer">
        <ElButton :disabled="loading" @click="handleCancel">
          {{ cancelText }}
        </ElButton>
        <ElButton type="danger" :loading="loading" @click="handleConfirm">
          {{ confirmText }}
        </ElButton>
      </div>
    </template>
  </ElDialog>
</template>

<script setup lang="ts">
  import { computed, nextTick, reactive, ref, watch } from 'vue'
  import type { FormInstance, FormRules } from 'element-plus'
  import DictRemarkInput, { type DictPresetLayout } from '@/components/DictRemarkInput/index.vue'

  defineOptions({ name: 'RejectReasonDialog' })

  export interface RejectReasonDialogProps {
    modelValue: boolean
    title?: string
    dictName: string
    targetSummary?: string
    warningText?: string
    autoFillDefault?: boolean
    required?: boolean
    placeholder?: string
    confirmText?: string
    cancelText?: string
    loading?: boolean
    width?: string | number
    label?: string
    rows?: number
    maxlength?: number
    appendMode?: boolean
    presetLayout?: DictPresetLayout
  }

  const props = withDefaults(defineProps<RejectReasonDialogProps>(), {
    title: '确认驳回',
    targetSummary: '',
    warningText: '',
    autoFillDefault: true,
    required: false,
    placeholder: '请输入驳回原因或备注',
    confirmText: '确认驳回',
    cancelText: '取消',
    loading: false,
    width: '520px',
    label: '驳回原因',
    rows: 3,
    maxlength: 500,
    appendMode: false,
    presetLayout: 'auto'
  })

  const emit = defineEmits<{
    (e: 'update:modelValue', visible: boolean): void
    (e: 'confirm', remark: string): void
  }>()

  const formRef = ref<FormInstance>()
  const remarkInputRef = ref<InstanceType<typeof DictRemarkInput>>()

  const formModel = reactive({
    remark: ''
  })

  const formRules = computed<FormRules>(() => {
    if (!props.required) return {}
    return {
      remark: [
        {
          required: true,
          validator: (_rule, value: string, callback) => {
            if (!value || value.trim().length === 0) {
              callback(new Error(`请输入${props.label || '驳回原因'}`))
              return
            }
            callback()
          },
          trigger: 'blur'
        }
      ]
    }
  })

  watch(
    () => props.modelValue,
    (visible, prevVisible) => {
      if (!visible || prevVisible) return
      formModel.remark = ''
      void nextTick(() => {
        formRef.value?.clearValidate()
        remarkInputRef.value?.resetAutoFillState()
      })
    },
    { immediate: true }
  )

  const handleVisibleChange = (visible: boolean): void => {
    if (props.loading && !visible) return
    emit('update:modelValue', visible)
  }

  const handleCancel = (): void => {
    if (props.loading) return
    emit('update:modelValue', false)
  }

  const handleConfirm = async (): Promise<void> => {
    if (props.loading) return
    if (formRef.value) {
      try {
        await formRef.value.validate()
      } catch {
        return
      }
    }
    emit('confirm', formModel.remark.trim())
  }
</script>

<style scoped lang="scss">
  .reject-reason-dialog {
    display: flex;
    flex-direction: column;
    gap: 12px;

    &__alert {
      margin-bottom: 0;
    }

    &__summary {
      padding: 8px 12px;
      font-size: 13px;
      line-height: 1.5;
      color: var(--el-text-color-regular);
      background-color: var(--el-fill-color-light);
      border: 1px solid var(--el-border-color-lighter);
      border-radius: var(--el-border-radius-base);
    }

    &__form-item {
      margin-bottom: 0;
    }

    &__footer {
      display: flex;
      gap: 8px;
      justify-content: flex-end;
    }
  }
</style>
