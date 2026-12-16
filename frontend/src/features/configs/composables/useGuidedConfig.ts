/**
 * 引导模式状态与保存编排
 *
 * 负责步骤前进/回跳、分步校验、服务器端口避让（读取现有配置 listeners）、
 * 生成归一化后的 TOML 并交给父级现有保存链路，或把草稿交接给完整编辑器。
 */
import { computed, reactive, ref } from 'vue'
import * as toml from 'smol-toml'
import { CONFIG_PATH } from '@/shared/constants/easytier'
import { useEasyTierStore } from '@/shared/store/easytier'
import { useMockData } from '@/shared/platform/mockData'
import { backendConfigs, backendMode } from '@/shared/platform/backend'
import { isAndroid, isWindows } from '@/shared/platform/platformUtil'
import {
  normalizeToml,
  serializeTomlPreservingUnchanged
} from '@/features/configs/lib/tomlNormalize'
import { randomConfigId } from '@/features/configs/lib/newConfigDraft'
import {
  applyGuidedRoleDefaults,
  buildGuidedToml,
  collectListenerPorts,
  createGuidedModel,
  findAvailableListenPort,
  GUIDED_DEFAULT_LISTEN_PORT,
  GUIDED_STEP_COUNT,
  validateGuidedAll,
  validateGuidedStep,
  type GuidedErrorCode,
  type GuidedErrors,
  type GuidedField,
  type GuidedModel,
  type GuidedRole
} from '@/features/configs/lib/guidedConfig'

const ERROR_KEYS: Record<GuidedErrorCode, string> = {
  roleRequired: 'newGuided.errRole',
  configNameEmpty: 'newGuided.errConfigNameEmpty',
  configNameInvalid: 'newGuided.errConfigNameInvalid',
  configNameExists: 'newGuided.errConfigNameExists',
  networkNameEmpty: 'newGuided.errNetworkName',
  networkSecretEmpty: 'newGuided.errNetworkSecret',
  peerEmpty: 'newGuided.errPeerEmpty',
  peerInvalid: 'newGuided.errPeerInvalid',
  portInvalid: 'newGuided.errPort',
  ipv4Invalid: 'newGuided.errIpv4'
}

const FIELD_STEP: Record<GuidedField, number> = {
  role: 1,
  configName: 1,
  networkName: 2,
  networkSecret: 2,
  peers: 3,
  listenPort: 3,
  ipv4: 4
}

export interface UseGuidedConfigOptions {
  emitSaved: (name: string, content: string, done: (ok: boolean) => void) => void
  onClose: () => void
  onAdvanced: (name: string, content: string) => void
}

export function useGuidedConfig(options: UseGuidedConfigOptions) {
  const store = useEasyTierStore()
  const { readFileContent } = useMockData()

  const isAndroidLocalKernel = isAndroid() && backendMode() !== 'agent'
  const model = reactive<GuidedModel>(createGuidedModel(isAndroidLocalKernel))
  const step = ref(1)
  const errors = ref<Record<string, string>>({})
  const saving = ref(false)
  const saveFailed = ref(false)
  const portScanFailed = ref(false)
  const portAutoAvoided = ref<{ from: number; to: number } | null>(null)

  let instanceId = randomConfigId()
  // 用 ref 保证重置基线时 isDirty 重新计算
  const baseline = ref(JSON.stringify(model))
  let scanToken = 0

  const snapshot = () => JSON.stringify(model)
  const isDirty = computed(() => snapshot() !== baseline.value)
  // 用户明确放弃修改：重置基线，避免关闭动画/路由跳转再次触发提示
  const commitDiscard = () => {
    baseline.value = snapshot()
  }

  const existingNames = () => store.configList.map((item) => item.configFileName)

  const setErrors = (next: GuidedErrors) => {
    const mapped: Record<string, string> = {}
    for (const [field, code] of Object.entries(next)) {
      mapped[field] = ERROR_KEYS[code as GuidedErrorCode]
    }
    errors.value = mapped
  }

  const reset = () => {
    scanToken += 1
    Object.assign(model, createGuidedModel(isAndroidLocalKernel))
    step.value = 1
    errors.value = {}
    saving.value = false
    saveFailed.value = false
    portScanFailed.value = false
    portAutoAvoided.value = null
    instanceId = randomConfigId()
    baseline.value = snapshot()
  }

  // 读取现有配置 TOML，收集监听端口；单个文件失败不影响其它文件
  const scanServerPorts = async () => {
    const token = ++scanToken
    const texts: string[] = []
    let failures = 0
    for (const item of store.configList) {
      try {
        if (backendMode() === 'agent') {
          texts.push((await backendConfigs().read(item.configFileName)).toml)
        } else if (item.fileName) {
          texts.push(
            (await readFileContent(`${CONFIG_PATH}/${item.fileName}`, {
              throwOnError: true
            })) as string
          )
        }
      } catch {
        failures += 1
      }
    }
    if (token !== scanToken || model.role !== 'server') return
    const usedPorts = collectListenerPorts(texts)
    portScanFailed.value = failures > 0
    // 用户已手动改过端口时不再覆盖
    if (model.listenPort !== String(GUIDED_DEFAULT_LISTEN_PORT)) return
    const next = findAvailableListenPort(usedPorts)
    portAutoAvoided.value =
      next !== GUIDED_DEFAULT_LISTEN_PORT ? { from: GUIDED_DEFAULT_LISTEN_PORT, to: next } : null
    model.listenPort = String(next)
  }

  const selectRole = (role: GuidedRole) => {
    applyGuidedRoleDefaults(model, role)
    errors.value = {}
    if (role === 'server') {
      model.listenPort = String(GUIDED_DEFAULT_LISTEN_PORT)
      void scanServerPorts()
    } else {
      scanToken += 1
      portScanFailed.value = false
      portAutoAvoided.value = null
    }
  }

  const validateCurrent = (): boolean => {
    const result = validateGuidedStep(step.value, model, {
      existingNames: existingNames(),
      caseInsensitive: isWindows()
    })
    setErrors(result)
    return Object.keys(result).length === 0
  }

  const validateAll = (): boolean => {
    const result = validateGuidedAll(model, {
      existingNames: existingNames(),
      caseInsensitive: isWindows()
    })
    setErrors(result)
    if (!Object.keys(result).length) return true
    const target = Math.min(
      ...Object.keys(result).map((field) => FIELD_STEP[field as GuidedField] ?? 1)
    )
    step.value = target
    return false
  }

  const next = () => {
    if (step.value >= GUIDED_STEP_COUNT) return
    if (!validateCurrent()) return
    step.value += 1
    errors.value = {}
  }

  const prev = () => {
    if (step.value <= 1) return
    step.value -= 1
    errors.value = {}
  }

  const goTo = (target: number) => {
    // 只允许回跳到已完成步骤，避免绕过校验
    if (target < 1 || target >= step.value) return
    step.value = target
    errors.value = {}
  }

  const buildContent = (): string => {
    const raw = buildGuidedToml(model, {
      instanceId,
      androidLocalKernel: isAndroidLocalKernel
    })
    const parsed = toml.parse(raw) as Record<string, unknown>
    const normalized = normalizeToml(parsed, { mergeDefaults: false })
    return serializeTomlPreservingUnchanged(raw, normalized)
  }

  const save = async () => {
    if (saving.value) return
    if (!validateAll()) return
    saving.value = true
    saveFailed.value = false
    try {
      const name = model.configName.trim()
      const content = buildContent()
      const ok = await new Promise<boolean>((resolve) => {
        options.emitSaved(name, content, resolve)
      })
      if (ok) {
        // 保存成功后已落盘，重置基线避免关闭/路由离开时被当成未保存修改
        baseline.value = snapshot()
        options.onClose()
      } else {
        saveFailed.value = true
      }
    } finally {
      saving.value = false
    }
  }

  const openAdvanced = () => {
    if (!validateAll()) return
    options.onAdvanced(model.configName.trim(), buildContent())
    options.onClose()
  }

  return {
    model,
    step,
    errors,
    saving,
    saveFailed,
    portScanFailed,
    portAutoAvoided,
    isDirty,
    isAndroidLocalKernel,
    reset,
    commitDiscard,
    selectRole,
    next,
    prev,
    goTo,
    save,
    openAdvanced
  }
}
