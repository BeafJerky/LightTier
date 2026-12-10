const routeChildren: AppRouteRecordRaw[] = [
  {
    path: '',
    component: () => import('@/features/instances/views/overview/index.vue'),
    name: 'NewOverview',
    meta: {
      title: '总览',
      titleKey: 'newLayout.overview',
      icon: 'clarity:dashboard-line',
      tabRoot: true
    }
  },
  {
    path: 'monitor',
    component: () => import('@/features/instances/views/monitor/index.vue'),
    name: 'NewMonitor',
    meta: {
      title: '运行监控',
      titleKey: 'newLayout.monitor',
      icon: 'ep:monitor',
      tabRoot: true
    }
  },
  {
    path: 'config',
    component: () => import('@/features/configs/views/config-view/index.vue'),
    name: 'NewConfigView',
    meta: {
      title: '配置',
      titleKey: 'newLayout.config',
      icon: 'hugeicons:google-doc',
      tabRoot: true
    }
  },
  {
    // Android 二级页面：配置详情（系统返回键回列表）
    path: 'config/detail',
    component: () => import('@/features/configs/views/config-view/index.vue'),
    name: 'NewConfigDetailView',
    meta: {
      titleKey: 'newLayout.configDetail',
      subPage: true
    }
  },
  {
    path: 'web-config',
    component: () => import('@/features/web-configs/views/web-config-view/index.vue'),
    name: 'NewWebConfigView',
    meta: {
      title: 'Web配置',
      titleKey: 'newLayout.webConfig',
      icon: 'mdi:web',
      tabRoot: true
    }
  },
  {
    // Android 二级页面：Web 配置详情（系统返回键回列表）
    path: 'web-config/detail',
    component: () => import('@/features/web-configs/views/web-config-view/index.vue'),
    name: 'NewWebConfigDetailView',
    meta: {
      titleKey: 'newLayout.webConfigDetail',
      subPage: true
    }
  },
  {
    // 设置首页：Android 底栏一级入口（分组列表）；桌面端仍以弹窗承载
    path: 'settings',
    component: () => import('@/features/settings/views/settings-view/index.vue'),
    name: 'NewSettingsView',
    meta: {
      titleKey: 'newSettings.settings',
      tabRoot: true
    }
  },
  {
    path: 'settings/general',
    component: () => import('@/features/settings/views/settings-view/SectionView.vue'),
    name: 'NewSettingsGeneral',
    meta: {
      titleKey: 'newSettings.general',
      section: 'general',
      subPage: true
    }
  },
  {
    path: 'settings/core',
    component: () => import('@/features/settings/views/settings-view/SectionView.vue'),
    name: 'NewSettingsCore',
    meta: {
      titleKey: 'newSettings.coreMgmt',
      section: 'core',
      subPage: true
    }
  },
  {
    path: 'settings/data',
    component: () => import('@/features/settings/views/settings-view/SectionView.vue'),
    name: 'NewSettingsData',
    meta: {
      titleKey: 'newSettings.dataMgmt',
      section: 'data',
      subPage: true
    }
  },
  {
    path: 'settings/security',
    component: () => import('@/features/settings/views/settings-view/SectionView.vue'),
    name: 'NewSettingsSecurity',
    meta: {
      titleKey: 'newSettings.security',
      section: 'security',
      subPage: true
    }
  },
  {
    path: 'settings/about',
    component: () => import('@/features/settings/views/settings-view/SectionView.vue'),
    name: 'NewSettingsAbout',
    meta: {
      titleKey: 'newSettings.about',
      section: 'about',
      subPage: true
    }
  },
  {
    // 主题并入设置：Android 从设置首页进入全屏子页，桌面端仍走弹窗
    path: 'settings/theme',
    component: () => import('@/features/themes/views/theme-view/index.vue'),
    name: 'NewThemeView',
    meta: {
      titleKey: 'newLayout.theme',
      subPage: true,
      // 占满内容区：主题列表滚动，预览与底部按钮固定可见
      fillHeight: true
    }
  },
  {
    // 二级页面：配置新增（移动端替代 EditDialog 弹窗）
    path: 'config-add',
    component: () => import('@/features/configs/views/config-edit-view/index.vue'),
    name: 'NewConfigAddView',
    meta: {
      titleKey: 'newEdit.addTitle',
      subPage: true,
      fullBleed: true
    }
  },
  {
    // 二级页面：配置编辑（移动端替代 EditDialog 弹窗）
    path: 'config-edit',
    component: () => import('@/features/configs/views/config-edit-view/index.vue'),
    name: 'NewConfigEditView',
    meta: {
      titleKey: 'newEdit.editTitle',
      subPage: true,
      fullBleed: true
    }
  }
]

const newLayoutRouterMap: AppRouteRecordRaw[] = [
  {
    path: '/new',
    component: () => import('@/app/layout/NewLayout.vue'),
    name: 'NewLayout',
    meta: {},
    // Android 仅提供 Web 配置管理；本机启动与服务管理依赖桌面端能力
    children: routeChildren
  }
]

export default newLayoutRouterMap
