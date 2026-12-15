<template>
  <div class="nce-page">
    <GuidedWizard
      v-if="guidedMode"
      ref="guidedRef"
      v-model="visible"
      inline
      @saved="handleSaved"
      @advanced="handleGuidedAdvanced"
    />
    <EditDialog
      v-else
      ref="editRef"
      v-model="visible"
      :config-name="configName"
      :toml-content="tomlContent"
      :dialog-mode="dialogMode"
      :existing-config-names="configNameList"
      inline
      @saved="handleSaved"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * config-edit-view — 配置编辑/新增二级页面（Android 专属入口，等价于桌面端的编辑弹窗）
 *
 * 包装 EditDialog 的 inline 模式：进入页面时按路由参数（name）加载 TOML，
 * 关闭面板统一 goBack 回退（保存成功/取消均走同一出口），保持移动端返回语义一致。
 */
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import EditDialog from '@/features/configs/views/config-view/EditDialog.vue'
import GuidedWizard from '@/features/configs/views/config-view/guided/GuidedWizard.vue'
import { createNewConfigToml } from '@/features/configs/lib/newConfigDraft'
import { useEasyTierStore } from '@/shared/store/easytier'
import { useMockData } from '@/shared/platform/mockData'
import { useCreamToast } from '@/shared/ui/useCreamToast'
import { CONFIG_PATH } from '@/shared/constants/easytier'
import { getErrorMessage } from '@/shared/lib/error'
import { backendConfigs, backendMode, isApiError } from '@/shared/platform/backend'
import { ConfigBackupError, saveConfigToml } from './tomlSave'

defineOptions({ name: 'NewConfigEditView' })

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const easyTierStore = useEasyTierStore()
const { readFileContent, writeFileContent } = useMockData()
const { show: toast } = useCreamToast()
const editRef = ref<InstanceType<typeof EditDialog> | null>(null)
const guidedRef = ref<InstanceType<typeof GuidedWizard> | null>(null)

// 页面模式在挂载时捕获：路由回退后，在途异步流程（保存 toast）仍使用正确模式
const dialogMode: 'add' | 'edit' = route.name === 'NewConfigAddView' ? 'add' : 'edit'
// 引导模式：新增路由带 ?mode=guided 时渲染向导；转高级设置后在同一页面切换为编辑器
const guidedMode = ref(dialogMode === 'add' && route.query.mode === 'guided')
// 引导转高级时 v-model 会先置 false 再置 true，避免把这次内部关闭当成页面返回
let suppressBack = false

const configName = ref('')
const tomlContent = ref('')
// agent 模式：读取时记录的基线 hash，保存时用于冲突检测
const configHash = ref('')
const visible = ref(false)
// 配置名列表（新增模式查重，与列表页弹窗入口一致）
const configNameList = computed(() => easyTierStore.configList.map((c) => c.configFileName))

// 返回列表页；无历史记录（直达）时回退到配置列表路由
const goBack = () => {
  if (window.history.state?.back) router.back()
  else router.replace('/new/config')
}

onMounted(async () => {
  if (guidedMode.value) {
    // 引导模式不预置 TOML，由向导生成草稿
  } else if (dialogMode === 'add') {
    // 与列表页新增入口一致的初始草稿（含 instance_id，不写 rpc_portal）
    tomlContent.value = createNewConfigToml(easyTierStore.localHostname)
  } else {
    if (!easyTierStore.configListLoaded) await easyTierStore.loadConfigFiles()
    const name = String(route.query.name || '')
    const item = easyTierStore.configList.find((c) => c.configFileName === name)
    if (!item?.fileName) {
      goBack()
      return
    }
    try {
      if (backendMode() === 'agent') {
        const document = await backendConfigs().read(name)
        configHash.value = document.hash
        tomlContent.value = document.toml
      } else {
        tomlContent.value = (await readFileContent(`${CONFIG_PATH}/${item.fileName}`, {
          throwOnError: true
        })) as string
      }
      configName.value = name
    } catch {
      toast(t('newConfig.readFail'), 'error')
      goBack()
      return
    }
  }
  // 先关后开：触发 EditDialog 内部 watch(modelValue) 的打开初始化
  visible.value = true
})

// 面板请求关闭（取消按钮/保存后自动关闭）→ 统一回退入口
watch(visible, (v) => {
  if (v) return
  if (suppressBack) {
    suppressBack = false
    return
  }
  goBack()
})

// 物理返回键与页面返回都会经过路由守卫：有未保存修改时复用向导/弹窗自身的放弃确认
onBeforeRouteLeave(async () => {
  if (guidedMode.value) {
    const guided = guidedRef.value
    if (!guided || !guided.isDirty()) return true
    return guided.confirmDiscardOnLeave()
  }
  const edit = editRef.value
  if (!edit || !edit.isDirty()) return true
  return edit.confirmDiscardOnLeave()
})

// 引导完成但选择继续高级设置：切到编辑器并载入草稿（未落盘）
const handleGuidedAdvanced = async (name: string, content: string) => {
  configName.value = name
  tomlContent.value = content
  guidedMode.value = false
  suppressBack = true
  visible.value = false
  await nextTick()
  visible.value = true
}

// 保存回调：写盘后按模式提示成功/失败（移动端由本页直接完成落盘）
// 覆盖前先备份；写盘成功才让 EditDialog 关闭，失败时保留内容
const handleSaved = async (name: string, content: string, done: (ok: boolean) => void) => {
  const isAdd = dialogMode === 'add'
  try {
    await saveConfigToml(
      name,
      content,
      dialogMode,
      { readFileContent, writeFileContent },
      configHash.value || undefined
    )
    // 写盘后必须等写盘前启动的在途加载结束再重读，否则新文件可能不在列表里
    await easyTierStore.reloadConfigFiles()
    if (easyTierStore.configList.some((c) => c.configFileName === name)) {
      toast(isAdd ? t('newCommon.addSuccess') : t('newCommon.saveSuccess'), 'success')
    } else {
      // 文件写入成功但列表没读到：单独提示，避免和写盘失败混淆
      console.warn('[config] saved but missing from list:', `${CONFIG_PATH}/${name}.toml`)
      toast(t('newCommon.savedButUnlisted'), 'warning')
    }
    done(true)
  } catch (e) {
    const backupFailed = !isAdd && e instanceof ConfigBackupError
    console.error('[config] save failed:', `${CONFIG_PATH}/${name}.toml`, e)
    const detail = getErrorMessage(e)
    if (isApiError(e) && e.code === 'conflict_hash') {
      // agent 模式并发修改：提示刷新后重试，并同步列表与基线 hash，
      // 否则重试会一直撞同一个 409（用户已被明确告知内容已被他人修改）
      toast(t('newConfig.hashConflict'), 'warning', 5000)
      await easyTierStore.reloadConfigFiles()
      try {
        configHash.value = (await backendConfigs().read(name)).hash
      } catch {
        /* 读取失败则保留旧 hash，下次保存仍会提示冲突 */
      }
    } else if (!isAdd && backupFailed) {
      toast(t('newConfig.backupFailed'), 'error')
    } else if (detail) {
      toast(
        t(isAdd ? 'newCommon.addFailDetail' : 'newCommon.saveFailDetail', { msg: detail }),
        'error',
        5000
      )
    } else {
      toast(t(isAdd ? 'newCommon.addFail' : 'newCommon.saveFail'), 'error')
    }
    done(false)
  }
}
</script>

<style scoped>
.nce-page {
  display: flex;
  height: 100%;
  flex-direction: column;
}

/* 全屏编辑页：去掉内联卡片的外框，页面本身即编辑容器 */
.nce-page :deep(.cd-dialog-inline) {
  background: var(--theme-bg);
  border: none;
  border-radius: 0;
}

.nce-page :deep(.cd-body) {
  padding: var(--theme-space-3) var(--theme-space-4) var(--theme-space-2);
}

/* --- 顶部配置名与模板区 --- */
.nce-page :deep(.ed-name-bar) {
  display: grid;
  padding: 14px;
  margin-bottom: var(--theme-space-3);
  background: var(--theme-bg-card);
  border: 1px solid var(--theme-border);
  border-radius: var(--theme-radius-lg, 14px);
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: center;
  gap: 8px;
}

.nce-page :deep(.ed-name-bar .ed-form-label) {
  grid-column: 1 / -1;
}

.nce-page :deep(.ed-name-bar .ed-name-input) {
  height: 44px;
  grid-column: 1 / -1;
}

.nce-page :deep(.ed-name-error) {
  width: auto;
  font-size: 11.5px;
  grid-column: 1 / -1;
}

.nce-page :deep(.ed-template-select) {
  min-width: 0;
}

.nce-page :deep(.ed-template-trigger) {
  width: 100%;
  height: 44px;
  padding: 0 12px;
  font-size: 12.5px;
  border: 1px solid var(--theme-border);
  border-radius: 10px;
  box-sizing: border-box;
  justify-content: space-between;
}

.nce-page :deep(.ed-import-btn) {
  width: 100%;
  height: 44px;
  padding: 0 12px;
  font-size: 12.5px;
  border: 1px dashed var(--theme-border);
  border-radius: 10px;
  box-sizing: border-box;
  justify-content: center;
}

/* --- 编辑模式分段控件 --- */
.nce-page :deep(.ed-tabs) {
  gap: 8px;
  margin-bottom: var(--theme-space-3);
  flex-flow: row wrap;
}

.nce-page :deep(.ed-tabs-track) {
  display: flex;
  width: 100%;
  padding: 4px;
  background: var(--theme-bg-hover);
  border: 1px solid var(--theme-border-light);
  border-radius: var(--theme-radius-pill);
  box-sizing: border-box;
  gap: 4px;
}

.nce-page :deep(.ed-tab) {
  height: 44px;
  padding: 0 12px;
  font-size: 12.5px;
  font-weight: 600;
  background: transparent;
  border: 1px solid transparent;
  border-radius: var(--theme-radius-pill);
  flex: 1;
}

.nce-page :deep(.ed-tab.active) {
  color: var(--theme-text-primary);
  background: var(--theme-bg-card);
  border-color: var(--theme-border);
  box-shadow: var(--theme-shadow-sm);
}

.nce-page :deep(.ed-core-target) {
  width: 100%;
  padding: 0 2px;
  margin-left: 0;
  font-size: 11px;
  line-height: 1.4;
  color: var(--theme-text-secondary);
  text-align: right;
  background: transparent;
  border-radius: 0;
}

/* --- 表单卡片 --- */
.nce-page :deep(.ed-form-scroll) {
  padding-right: 0;
  padding-bottom: 8px;
}

.nce-page :deep(.ed-form-section),
.nce-page :deep(.ed-adv-collapse) {
  padding: 14px;
  margin-bottom: var(--theme-space-3);
  background: var(--theme-bg-card);
  border: 1px solid var(--theme-border);
  border-radius: var(--theme-radius-lg, 14px);
}

.nce-page :deep(.ed-form-section-title) {
  padding: 0;
  margin-bottom: 10px;
  font-family: var(--theme-font-body);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 1.4px;
  color: var(--theme-text-secondary);
  text-transform: uppercase;
  border-bottom: none;
}

.nce-page :deep(.ed-form-grid) {
  grid-template-columns: 1fr;
  gap: 12px;
}

.nce-page :deep(.ed-form-field) {
  gap: 6px;
}

/* 开关型字段：标签左、开关右的行式布局，连续开关用细分隔线分组 */
.nce-page :deep(.ed-adv-collapse .ed-form-grid) {
  gap: 0;
}

.nce-page :deep(.ed-form-field--switch) {
  flex-direction: row;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  min-height: 46px;
  padding: 4px 0;
}

.nce-page :deep(.ed-form-field--switch + .ed-form-field--switch) {
  border-top: 1px solid var(--theme-border-light);
}

.nce-page :deep(.ed-form-field--switch + .ed-form-field:not(.ed-form-field--switch)) {
  margin-top: 12px;
}

.nce-page :deep(.ed-form-field--switch .ed-form-label) {
  flex: 1;
  min-width: 0;
}

.nce-page :deep(.ed-form-field--switch .ed-form-switch-wrap) {
  padding: 0;
  flex-shrink: 0;
}

.nce-page :deep(.ed-form-label) {
  font-size: 11.5px;
  font-weight: 500;
  letter-spacing: 0;
  color: var(--theme-text-secondary);
  text-transform: none;
}

.nce-page :deep(.ed-form-input) {
  height: 42px;
  padding: 0 12px;
  font-size: 13.5px;
  background: var(--theme-bg);
  border: 1px solid var(--theme-border);
  border-radius: 10px;
}

.nce-page :deep(.ed-form-input:focus) {
  background: var(--theme-bg-card);
  border-color: var(--theme-accent-primary);
  box-shadow: 0 0 0 3px rgb(var(--theme-accent-primary-rgb, 232, 160, 160), 0.12);
}

.nce-page :deep(.ed-form-switch) {
  height: 34px;
  padding: 0 14px;
  font-size: 12px;
  background: var(--theme-bg-hover);
  border: 1px solid var(--theme-border-light);
}

.nce-page :deep(.ed-form-switch.on) {
  border-color: rgb(var(--theme-color-success-rgb, 127, 186, 138), 0.26);
}

/* 标签型字段行 */
.nce-page :deep(.ed-tag-row) {
  gap: 8px;
}

.nce-page :deep(.ed-tag-del) {
  width: 40px;
  height: 40px;
  background: var(--theme-bg);
  border: 1px solid var(--theme-border);
  border-radius: 10px;
  flex-shrink: 0;
}

.nce-page :deep(.ed-tag-input-short) {
  width: 108px;
}

.nce-page :deep(.ed-tag-add) {
  width: 100%;
  height: 40px;
  font-size: 12.5px;
  border: 1px dashed var(--theme-border);
  border-radius: 10px;
  align-self: stretch;
}

/* 高级选项折叠卡 */
.nce-page :deep(.ed-adv-summary) {
  margin-bottom: 0;
}

.nce-page :deep(.ed-adv-collapse[open] .ed-adv-summary) {
  margin-bottom: 12px;
}

.nce-page :deep(.ed-adv-collapse .ed-compat-note) {
  margin-top: 12px;
}

@media (hover: none) {
  .nce-page :deep(.ed-adv-summary) {
    display: flex;
    align-items: center;
    min-height: 44px;
    box-sizing: border-box;
  }

  .nce-page :deep(.ed-acl-rule-summary) {
    min-height: 44px;
    box-sizing: border-box;
  }
}

/* 安全模式卡 */
.nce-page :deep(.ed-secure-section) {
  padding-top: 14px;
  border-top: 1px solid var(--theme-border);
}

.nce-page :deep(.ed-secure-head) {
  padding-bottom: 0;
  margin-bottom: 12px;
  border-bottom: none;
}

.nce-page :deep(.ed-secure-title) {
  font-family: var(--theme-font-body);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 1.4px;
  color: var(--theme-text-secondary);
  text-transform: uppercase;
}

.nce-page :deep(.ed-locked-collapse) {
  padding: 14px;
  border-radius: var(--theme-radius-lg, 14px);
}

/* 兼容提示与代码模式 */
.nce-page :deep(.ed-compat-banner),
.nce-page :deep(.ed-code-error) {
  padding: 11px 13px;
  border-radius: var(--theme-radius-lg, 14px);
}

.nce-page :deep(.ed-code-wrap) {
  border: 1px solid var(--theme-border);
  border-radius: var(--theme-radius-lg, 14px);
}

/* --- 固定底部操作栏 --- */
.nce-page :deep(.cd-footer) {
  padding: 10px var(--theme-space-4) calc(10px + var(--lt-safe-area-bottom, 0px));
  background: var(--theme-bg);
  border-top: 1px solid var(--theme-border-light);
}

.nce-page :deep(.ed-footer-info) {
  display: none;
}

.nce-page :deep(.ed-footer-btns) {
  display: grid;
  width: 100%;
  grid-template-columns: 1fr 1.35fr;
  gap: 10px;
}

/* 平板：操作按钮不再随 800+dp 内容拉伸，右对齐固定宽度 */
@media (width >= 768px) {
  .nce-page :deep(.ed-footer-btns) {
    width: auto;
    margin-left: auto;
    grid-template-columns: 140px 180px;
  }
}

.nce-page :deep(.ed-btn) {
  height: 44px;
  padding: 0 12px;
  font-size: 13.5px;
  font-weight: 600;
  border-radius: var(--theme-radius-pill);
}

.nce-page :deep(.ed-btn-cancel) {
  color: var(--theme-text-secondary);
  background: var(--theme-bg-card);
  border: 1px solid var(--theme-border);
}

.nce-page :deep(.ed-btn-primary) {
  color: var(--theme-text-on-accent, #fff);
  background: var(--theme-accent-primary);
  border: none;
}

/* 横屏矮窗口：名称/模板/导入合并成一行，隐藏版本号，首屏至少露出“基础设置”与第一个字段 */
@media (orientation: landscape) and (height <= 520px) {
  .nce-page :deep(.ed-name-bar) {
    display: flex;
    padding: 8px 10px;
    margin-bottom: 8px;
    gap: 8px;
    flex-wrap: nowrap;
  }

  .nce-page :deep(.ed-name-bar .ed-form-label) {
    display: none;
  }

  .nce-page :deep(.ed-name-bar .ed-name-input) {
    height: 44px;
    min-width: 0;
    flex: 1 1 40%;
  }

  .nce-page :deep(.ed-name-error) {
    width: auto;
    flex: 0 0 auto;
  }

  .nce-page :deep(.ed-template-select) {
    min-width: 0;
    flex: 1 1 28%;
  }

  .nce-page :deep(.ed-import-btn) {
    width: auto;
    flex: 0 0 auto;
  }

  .nce-page :deep(.ed-tabs) {
    margin-bottom: 8px;
  }

  .nce-page :deep(.ed-tabs-track) {
    padding: 3px;
  }

  .nce-page :deep(.ed-core-target) {
    display: none;
  }
}
</style>
