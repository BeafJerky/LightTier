import type { InjectionKey } from 'vue'
import type { GuidedModel } from '@/features/configs/lib/guidedConfig'

/** 引导向导的共享草稿（步骤组件通过注入读写，避免直接修改 props） */
export const GUIDED_MODEL_KEY: InjectionKey<GuidedModel> = Symbol('guided-config-model')
