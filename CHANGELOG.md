# Changelog

## 2.21.0 (2026-12-24)

> 适配 EasyTier v2.7.2：支持 DERP 组网与 DERP map 导入、端口转发备注；默认内核与 Android 内嵌内核升级至 v2.7.2（正式版）。

### 新功能

- 配置编辑（全端）：对等节点协议新增 `derp`（v2.7.2+），对等节点区新增「导入 DERP map」：支持粘贴 Tailscale 兼容 map JSON 或输入 HTTPS 地址（桌面/Android 走 Tauri plugin-http），自动跳过 STUNOnly 节点、按 `host:port` 去重后加入初始节点列表
- 配置编辑（全端）：端口转发支持备注（`port_forward[].comment`，v2.7.2+）；旧内核隐藏输入并原样保留原值
- 配置兼容：含 `derp://` 对端时按内核规则预检（网络名称 3–64 字符且非保留名、网络密钥 ≥16 UTF-8 字节且至少两类字符、不支持凭据模式、不可显式关闭安全模式），旧内核提示需要 v2.7.2；旧内核的端口转发备注给出忽略提示
- 监控展示：Android 进程内 RPC 的对等节点列表与 `easytier-cli` 2.7.2 对齐，DERP overlay 适配器显示为 `overlay-<id>`、本机 ring 路径 cost 显示 `ring`

### 优化与修复

- 修复内核版本检测的“检测中”状态被持久化到本地后，重启应用会一直停在“检测中…”且“重新检测”无效的问题（检测标记不再落盘，并发检测复用同一在途请求）

### 内核与平台

- 桌面内核列表：v2.7.2（stable）替换 v2.7.1 预览并成为默认下载/引导版本；信任清单保留 v2.7.1 摘要（已安装预览版仍可启动）；flags 仍 46 个、顶层字段无变化
- agent / Docker：Linux 内核清单与默认镜像内置切换至 v2.7.2（`DEFAULT_VERSION=v2.7.2`，sha256 与 manifest 一致），v2.6.4 保留为备选稳定版
- Android：内嵌内核 `easytier` / `easytier-core` 由 v2.7.1 升级到 v2.7.2（`Cargo.lock` 新增 argon2/crypto_box/boringtun 0.7.1 等）
- 文档（仓库外本地）：更新内核字段与 CLI 对照（v2.7.2 增量）、新增 `EasyTier-v2.7.2-适配评估.md` 与 `easytier-v2.7.2-full.toml`

### 验证

- 前端：105 个测试文件 / 980 条用例通过，`vue-tsc`、ESLint、Prettier、Stylelint 通过
- 浏览器 Mock 预览：DERP map 粘贴导入（跳过 STUNOnly、添加 2 个节点）、DERP 兼容提示、端口转发备注（宽屏/窄屏）经截图核对（`docs/local/preview/272-*.png`）
- Rust：宿主 `cargo check` 通过（workspace 含 version 2.21.0）；`lighttier-core` 6 项单测通过；`crates/agent` 在 WSL 共 242 项测试通过（lib 173 + 集成 69）；Android `aarch64-linux-android` 目标 `cargo check` 通过
- Android：`android/lt-android-repack.ps1 -Abi arm64` 构建 arm64 Release 签名 APK 成功（production dist 133 个资源内嵌）；`-Abi x86_64` 构建通过
- Android 模拟器实测（MuMu Android 15，x86_64 APK）：安装并启动 v2.21.0；设置页显示 EasyTier v2.7.2 / LightTier v2.21.0，内核管理页为 `2.7.2-2d5d1c9e-20261223`；完整表单显示「适配 v2.7.2」、端口转发备注输入与 DERP map 导入弹窗；新建配置启动成功（DHCP `10.126.126.56`、VpnService 前台、监控节点信息正常），停止后 VpnService 退出；截图见 `docs/local/preview/272-mumu-*.png`
- 真实内核（Windows v2.7.2，SHA-256 与官方 `SHA256SUMS` 一致）：`easytier-v2.7.2-full.toml`（含 DERP 对端、端口转发备注、合法示例密钥）`--check-config` 通过；v2.7.1 全字段配置（占位密钥除外）通过；DERP 弱密钥/短密钥/保留网络名/关闭安全模式/凭据模式按预期拒绝；`--no-tun` 6 秒冒烟中自定义 listener 与带备注端口转发启动成功
- 互通（WSL，Linux 内核）：v2.7.1 与 v2.7.2 同网络互连成功，双方 peer 列表互认 `p2p`（版本 2.7.1-0d9c52b1 / 2.7.2-2d5d1c9e，延迟约 0.5ms）
- WireGuard 门户（v2.7.2 Linux 内核）：portal 启动并导出客户端配置；使用导出客户端私钥完成真实 Noise IK 握手、响应 MAC 校验与空载荷解密（boringtun 0.7.1 正常）
- CLI `--derp-map`：本地 map JSON 展开为 `derp://relay.example.com:443` 并创建 overlay 对等节点（STUNOnly 节点被跳过）
- Android APK 内容核对：`versionName=2.21.0`，`lib/arm64-v8a/libapp_lib.so` 内含 `2.7.2-2d5d1c9e-20261223`
- 未覆盖：Android 真机回归；Windows 实机安装/TUN（当前非管理员）；真实 DERP 中继互通；fnOS 真机复测

## 2.20.3 (2026-12-18)

> 修复窗口隐藏或最小化到托盘后动画仍持续渲染的问题，降低空闲态 CPU 占用。

### 优化与修复

- 桌面窗口隐藏/最小化时由后端可见性事件通知前端暂停全局 CSS 动画，恢复可见后自动续播（WebView2 在隐藏/最小化时不派发 `visibilitychange`）
- 可见性监听注册后补读一次宿主窗口实际可见性，避免启动即隐藏（最小化启动、初始不可见窗口）时首帧事件丢失导致永不暂停
- 开屏加载层退场或移除时取消其全部 WebAnimations，消除脱离 DOM 的无限动画继续驱动渲染帧造成的空闲 CPU 空转

### 验证

- 前端：104 个测试文件 / 971 条用例通过，`vue-tsc` 通过
- 真机（Windows WebView2）：隐藏/最小化暂停动画、恢复可见续播，最小化启动场景同样生效
- 性能实测（Windows，单核占比）：隐藏静置约 13.5% → 1.88%，可见静置约 14–19% → 0.42%；隐藏态 12 秒 trace 渲染帧 1978 → 0
- 未覆盖：Android 真机安装包回归、fnOS 真机复测

## 2.20.2 (2026-12-16)

> 修复 Windows 配置编辑首次打开空表单/代码表单不同步与 agent 容器 Web 配置启动失败；降低最小化或后台驻留时的空闲渲染开销。

### 优化与修复

- 配置编辑：修复桌面端从其他页面进入后首次打开编辑弹窗时表单为空默认值、flags 与代码不一致、监听保存解析失败的问题（懒挂载首次打开立即完成初始化）
- agent / fnOS：Web 配置内核启动时传入可写 `XDG_DATA_HOME=<data>/xdg`，避免只读根文件系统下 machine_id 无法写入导致进程立即退出；Web 配置内核同步遵循全局 noTun 设置
- 页面不可见（最小化/托盘/后台标签）时暂停全局 CSS 动画，恢复可见后续播
- 灵动岛静置胶囊不再常驻表情动画，移除背景模糊，仅在通知/卡片/悬停/聚焦时动画
- agent 设置页内核安装轮询在页面隐藏时暂停，恢复可见立即补拉一次

### 验证

- 前端：103 个测试文件 / 967 条用例通过，`vue-tsc`、ESLint、Prettier 通过
- Rust agent：171 项 lib 测试通过；只读容器内复现并验证 `XDG_DATA_HOME` 修复内核启动
- 未覆盖：fnOS 真机 2.20.2 复测、Windows 桌面安装包真机回归

## 2.20.1 (2026-12-16)

> 修复 Android 引导配置保存成功后误弹“放弃未保存的修改？”确认框。

### 优化与修复

- Android：引导配置第 5 步“完成并保存”成功后清除未保存状态，返回配置列表时不再误弹放弃确认；配置本身始终已正常落盘
- 引导配置脏检查基线改为响应式，重置基线后 `isDirty` 立即刷新

### 验证

- 前端：101 个测试文件 / 959 条用例通过（新增引导配置保存基线 2 条），`vue-tsc` 通过
- 复现验证：浏览器 Mock（`?platform=android`）下“完成并保存”不再弹出确认框，“继续高级设置”路径保持正常
- 未覆盖：Android 真机安装包回归

## 2.20.0 (2026-12-15)

> Web 配置支持自定义设备标识与 ws/wss 等更多隧道协议；完成 12-14 安全与稳定性审查修复（Android VPN 生命周期、agent 鉴权/日志/网关边界、更新信任锚）；补齐移动端窄屏布局与触屏 44px 命中区，并修复 fnOS 卸载时数据目录残留。

### 新增

- Web 配置：可自定义主机名与机器 ID（直启、服务安装与 agent 三条链路传入内核，refs #7）
- Web 配置：隧道协议扩展为 tcp/udp/wg/quic/ws/wss，端口可留空并按协议默认端口连接（refs #8）；初始节点、监听、映射、引导模式与备份恢复同步支持
- agent / fnOS：容器内新建目录与既有条目属主对齐数据目录属主，fnOS compose 增加 CHOWN 能力，修复卸载“删除数据”时包用户无法删除日志目录的问题

### 优化与修复

- Android：VPN 生命周期加固——Service 复用时恢复实例引用、onRevoke 不置空、启停幂等且仅在活跃时回调、创建异常清理状态并停止前台服务、地址/前缀解析异常明确失败
- agent：认证/会话按文件签名热重载（先写 sessions 再写 auth、缺文件保留内存状态），CLI 改密无需重启即时生效并清旧会话；启动令牌不再写入日志
- agent：日志/审计/状态目录收紧为 0700、文件 0600，审计轮转失败告警并截断兜底；日志子目录移除继承的默认 ACL，确保新日志文件保持 0600
- agent 网关：反向代理拦截 `Sec-Fetch-Site: cross-site`，剥离客户端伪造的 `x-lighttier-gateway-prefix` 并注入内部前缀，Cookie Path 按网关前缀校验
- 桌面：更新镜像地址收回 Rust 常量白名单，单源确认弹窗展示 SHA-256；CLI 指纹改用首尾内容哈希；hostname 前后端校验对齐；监控、托盘与下载并发/中止处理加固
- 前端：设置页窄屏表单行上下排布、触屏目标补齐 44px（含折叠摘要/引导步骤/按钮热区）、空态卡片垂直居中、帮助正文移除重复 H1、离线图标与侧栏选中态修复、快捷菜单键盘焦点；同步清理审查低危项与 lint 告警
- Web/Agent：首屏静态资源添加内容哈希查询参数，避免升级后旧缓存错配

### 升级注意

- agent 升级后首次启动会把既有 `/data` 下目录与条目对齐为数据目录属主；独立 Docker 下 `/data` 属主为 root 时保持原行为
- fnOS fpk 需配合 `ghcr.io/beafjerky/lighttier-agent:2.20.0` 镜像使用；Android 正式包仍沿用 debug 证书签名
- Web 配置中省略端口的节点按协议默认端口连接

### 验证

- 前端：100 个测试文件 / 957 用例通过，`vue-tsc`、ESLint、Prettier、Stylelint 通过；生产构建 release bundle clean（152 文件）
- Rust：workspace 149 项测试、`cargo check`、clippy 通过；agent 239 项测试通过，clippy 仅保留既有告警
- fnOS 真机（fnOS-TEST）：fpk 安装与自动初始化、统一网关 iframe/登录/Cookie Path、跨站拦截与前缀防伪、启停会话持久化、CLI 改密热重载、缺 auth 文件内存保留、带删除数据卸载与属主对齐实测通过
- Android（MuMu Android 15 x86_64）：VPN 启动/停止、Service 复用、无配置重启保护、创建失败清理、多网络共享 TUN、网段重叠拒绝实测通过
- 未覆盖：Android 真机四边安全区与应用内更新正常链路、桌面安装包真机回归

## 2.19.0 (2026-12-10)

> Android 内嵌内核迁移至 EasyTier 2.7.1，支持多网络共享一个 VPN；全端界面重做图标、图表、字体与文案并统一动效，新增三套启动动画、应用内帮助与可选自定义机器 ID；更新检查补镜像双源校验，Android 接入四边安全区。

### 新增

- Android：进程内内核由 v2.6.4 迁移到 v2.7.1（`NativeInstanceManager` + Ring RPC + 移动端共享 TUN），`cfg(mobile)` 由内核构建脚本自动注入；桌面多版本选择不变
- Android：多网络并行，一个 VpnService 承载多个网络（共享 `tun0`，地址/路由由内核 claims 合并）；总览聚合、监控页运行实例切换、独立启停与停止全部
- Android：放开监听地址与端口转发表单限制，引导流程可选服务端；新增启动前端口冲突预检（TCP/UDP 分协议）
- Android：自动运行恢复会话结束时运行的全部网络（1.5 秒间隔），显式指定配置时仍单选；桌面保持单选语义
- Android：内核事件补全（DHCPv4 冲突、DHCPv6/公网 IPv6 变化、广播丢包兜底）统一触发 VPN 归一
- Android：接入 edge-to-edge 四边安全区，状态栏、手势条与挖孔尺寸由原生注入，外壳与启动画面共用
- 启动画面：三套可选风格（经典 / 精致 / 海报，默认精致）与节奏（完整播放 / 加速 / 不等完播），品牌 L 完整入退场；系统开启「减少动态效果」时回退静态画面
- 帮助：侧栏与设置新增入口，中英双语随包更新，含生活化示例、网络结构图与常用功能说明（子网代理、端口映射等），Mermaid 图示按需加载
- 机器标识：设置中可选自定义 machine-id 与 hostname，默认不修改（对齐官方 GUI），新建或导入配置时自动写入本机名
- 更新检查：GitHub 摘要接口返回 403 限流时改用镜像双源校验（至少两个独立源一致才放行，单源需用户确认），并提示恢复时间；检查请求跟随系统代理
- 页面隐藏时暂停运行态与监控轮询，窗口隐藏时放宽后台扫描与健康采样；编辑弹窗与 monaco 按需加载

### 优化与修复

- 界面：重做图标、图表、字体与文案，统一过渡曲线与时长；加载屏改为有完整入退场的品牌动画；toast 限制高度并使用卡片圆角；修复弹层底部圆角被滚动渐隐浮层覆盖
- 文案：移除各页面与弹窗的复述型副标题，精简设置项描述，仅保留生效时机、风险与后果类信息
- 主题：奶油主题表面层级与对比度调整；应用内文案统一为「可视化组网管理器」，不再使用平台限定称呼
- Android：启动失败实例在重试前自动清理（对齐 overwrite），解决同一 `instance_id` 重试报 AlreadyExists
- Android：VPN 停止/系统回收时按挂载代际解绑 TUN fd，避免误伤刚挂载的新连接
- Android：共享 TUN 网段重叠（如两个配置都代理 `192.168.5.0/24`）提示改为可读文案并指明冲突配置与网段；被拒成员在配置行常驻“VPN 未接入（网段冲突）”，hero 追加未接入数量并优先展示已接入实例
- 依赖：为满足 2.7.1 定向解锁 async-trait/chrono/zbus/socket2/quinn/reqwest 等，锁文件共约 143 包漂移；桌面 `cargo check` 与 `pnpm build:win64`（MSI+NSIS）均通过

### 升级注意

- Android 本地多网络下，同一 VPN 内多个配置声明相同/重叠网段时只会接入一个；请只保留一个负责该网段的配置，或调整其中一个的子网代理/路由
- 旧版 `vpn_portal_config`（含 `client_cidr`）在 2.7.x 会被内核拒绝启动，兼容检查会提示改用 `clients` 列表
- Android 正式包沿用 debug 证书签名，与 2.18.x 相同

### 验证

- 前端：98 个测试文件 / 938 用例通过；`vue-tsc`、ESLint 通过
- Rust：aarch64-linux-android / x86_64-linux-android / Windows 宿主 `cargo check` 通过
- MuMu Android 15：3 网络共享 tun0、DHCP 获取（桌面 no_tun 静态节点）、对端离线租约保持与恢复重连、失败启动重试、端口冲突预检、放开监听（39010/39011）、多网络自动运行恢复、网段重叠提示与持久状态、toast 形状均实测通过
- WebView2 桌面与 agent 浏览器：三套启动动画与节奏、帮助中心 7 张图示、更新摘要镜像校验链路实测通过
- 未覆盖：Android 真机 VpnService/厂商网络与四边安全区；正式 APK 签名

## 2.18.5 (2026-12-07)

> 修复托盘菜单造成的 Windows USER 对象泄漏；agent 会话与引导持久化优化；fnOS 商店包名对齐。

### 优化与修复

- 托盘：状态刷新不再重建原生菜单，改走菜单项原地 `setText`，修复长时挂机 USER 对象/HMENU 泄漏导致的桌面堆耗尽；页面重载时回收旧菜单资源
- agent：首次引导完成状态改服务端保存，换地址/浏览器只提示一次；本地已完成的老用户自动迁移，不再重复提示
- agent：会话有效期调整为滑动 1 天、绝对 7 天，登录 Cookie 过期时间与绝对上限对齐
- 安全性：改密页旧密码输入框补充占位提示
- 桌面：统一错误态与启停按钮语义，修复短横屏引导裁切，LtSelect 补齐校验样式与无障碍关联
- fnOS fpk：构建工具链默认升级到 fnpack 1.3.4，修复 1.3.3 Windows 打包 `Access is denied`；保留 1.3.3 / 1.2.3 选项与 WSL 回退
- fnOS fpk：商店包名使用 `lighttier`，启动项 ID 为 `lighttier.Gateway`；网关前缀 `/app/lighttier/` 与 appname 对齐
- agent 更新入口按部署环境区分：fnOS 网关部署不再请求 GitHub，只提示应用中心升级与 Release 说明；通用 Docker 保留检查更新

### 验证

- 前端：93 个测试文件 / 889 用例通过，`vue-tsc` 与 ESLint 通过
- 托盘泄漏真机对照（监控页每 3 秒写摘要）：2.18.4 90 秒 USER 76→131；修复构建同场景 100 秒恒为 47
- agent 会话与引导：`crates/agent` 全量测试通过（WSL docker），含新增接口用例与门禁纯函数单测
- agent 更新入口：本地容器分别以 `/app/lighttier/` 网关路径与根路径验证，fnOS 显示应用中心提示，通用 Docker 显示检查更新

## 2.18.4 (2026-12-03)

> 新建配置引导模式、托盘快捷入口与总览摘要优化；fnOS 包支持开发者签名。

### 新增

- 新建配置引导模式：5 步向导（用途 / 网络身份 / 连接 / 本机地址 / 确认），完成后可转完整编辑器；服务器角色默认静态 `10.126.126.1/24` 与私有模式，新建配置自动生成 `instance_id`，监听端口按现有配置自动避让
- 系统托盘：悬浮 tooltip 显示运行数 / 节点数 / 平均延迟；右键菜单增加状态行与总览、运行监控、配置、设置入口
- 完整表单网络密钥支持一键生成

### 优化与修复

- 总览摘要改为全局健康采样（约 10s 刷新全部运行实例），不再依赖监控页
- 配置页自动选中优先运行中配置；列表点击或总览 `?name=` 的显式选择跨页保持
- 引导模式响应式：对端行三列网格、角色卡按容器折行；480px 主页面抽查无横向溢出
- 托盘导航先关闭设置/主题弹窗；设置走 `SettingsDialog`；托盘版本号读取安装包实际版本
- fnOS fpk：构建统一走 fnpack 1.3.3，支持开发者证书签名；Windows 打包失败自动改用 WSL，签名包解包自检新增 `META-INF/` 断言

### 验证

- 前端：91 个测试文件 / 878 用例通过，`vue-tsc` 与 ESLint 通过
- 引导配置：EasyTier v2.6.4（Linux x86_64）双实例起网，服务器静态地址 + 客户端 DHCP，p2p 与互 ping 0% 丢包
- fnOS：签名构建由 `build.ps1` 完成解包自检（manifest/checksum/compose/签名 `META-INF`）

## 2.18.3 (2026-12-02)

> fnOS 应用包默认改用官方 GHCR 镜像，更新说明按 fpk 版本维护；并记录卸载重装会清空数据的平台行为。

### 变更

- fnOS fpk：镜像默认改为 `ghcr.io/beafjerky/lighttier-agent:<version>`；国内网络仍可用 `-Image` 切换加速站
- fnOS fpk：`manifest.changelog` 由 `deploy/fnos/changelog.json` 按版本注入，并在构建自检中断言
- fnOS fpk：构建统一走 `fnpack-run.ps1`，默认 fnpack 1.3.3 并支持开发者证书签名（`-Key`/`-Cert`）与 `-NoSign` 调试；可 `-FnpackVersion 1.2.3` 回退。Windows 版 1.3.3 打包报 `Access is denied` 时自动改用 WSL 构建，签名包自检新增 `META-INF/` 断言
- 文档：补充“卸载后重新安装会被应用中心清空数据”的实测说明

### 验证

- fpk：`build.ps1` 62 项断言通过（`-NoSign`，Windows 打包失败后自动经 WSL 完成）
- fpk（签名）：开发者证书（fnOS App Center CA 签发）完成签名构建，65 项断言通过，包内 `META-INF` 证书指纹与 `signature.json` 一致
- 全部 fnOS 打包工程（lighttier/bjanirss-fnpack/easytier/metacubex/newapi/qoderwake/qui/iptv）：`-NoSign` 回归通过；newapi 因 `1.0.0-rc.47` 版本格式暂用 fnpack 1.2.3
- 真机（fnOS 1.2.1011）：升级保留数据、TUN 通网、错误镜像 tag 失败提示、卸载保留数据

## 2.18.2 (2026-12-02)

> Android 启动首屏卡死修复：把启动期 IPC 延后到原生页面加载回调结束，避开 Tauri 插件锁与 onPageLoaded 的交叉死锁；同时保留返回键切后台与 VPN 调用加固。

### 修复

- Android 首启卡死（#2）：原生 `PageLoadEvent::Finished` 后向 WebView 发就绪信号，前端收到后才加载启动模块；避免启动期 `fs exists` 持插件锁等待主线程、主线程又在 `onPageLoaded` 等同一把锁（tauri#14694）。感谢 Nubfall 的诊断包符号解析与 PR #4
- Android 返回键：优先回退 WebView 历史，无历史时 `moveTaskToBack`，不再 finish Activity；避免 VPN 服务同进程存活时重建 Activity
- Android VPN：prepare/start/stop/status 改走应用命令并在阻塞线程池转发插件调用，不再持有插件锁；启动期状态同步延后到首帧；修正插件命令名 camelCase、`granted` 透传与 routes 的 JSONArray 序列化

### 验证

- 前端：`pnpm ts:check`、`pnpm test`（86 文件 / 847 例）通过
- 真机（小米 15，Android 17 / WebView 157）：冷启动、返回切后台重开、强停冷启动均通过，向导状态保留

## 2.18.1 (2026-11-30)

> 修复窄屏配置页残留详情占位与灵动岛启动误报质量下降；fnOS 桌面仅保留统一网关入口，不再重复出现两个 LightTier 条目。

### 修复

- 配置页：`ConfigDetail` 为多根组件，窄屏/Android 的 `.nw-right` 规则补 `:deep`；清单态不再显示“选择一个配置以查看详情”占位卡，Android 平板分栏同步生效
- 灵动岛：新启动/重启实例 30s 内不参与质量判定；质量事件需连续 poor 且跨度 ≥10s，采样断档 >15s 重置连续计数，避免建链瞬时高延迟误报“连接质量下降”
- 灵动岛减弱动效：眼部动画选择器补 `:deep`，兜底规则恢复生效

### 变更

- fnOS：`app/ui/config` 仅保留统一网关入口（`/app/lighttier/`），移除 17800 直连入口；桌面与应用设置不再重复出现两个 LightTier 条目；直连端口仍可手动访问，`desktop_applaunchname` 指向网关入口

### 验证

- 前端：`pnpm ts:check`、`pnpm test`（85 文件 / 845 例）通过
- Mock 430×900 实拍：配置 / Web 配置 / 监控 / 总览无残留占位；Android 详情路由正常
- fpk：`build.ps1` 61 项断言通过（单网关入口、桌面启动名对齐）

## 2.18.0 (2026-11-30)

> 飞牛官方统一网关接入：应用可从 fnOS 入口经 `/app/lighttier`（登录态校验 + Unix Socket 转发）访问，同时保留直连端口；另含空态统一、agent 检查更新与服务/数据链路加固。

### 新增

- fnOS 统一网关：`app/ui/config` 声明 `gatewayPrefix=/app/lighttier` + `gatewaySocket=app.sock`，`manifest` 置 `os_min_version=1.1.3100`；agent 在 `${TRIM_APPDEST}/app.sock` 监听并反代（剥前缀、Host/Origin/Referer 归一、无尾斜杠 308 跳转）；直连 17800 保留以兼容旧版 fnOS
- 相对基址：前端资源与 API 走相对路径，同一构建支持根 `/` 与任意子路径前缀
- 空态统一 `LtEmptyState`：列表为空时整块占满、右侧不再重复占位（配置 / Web 配置 / 概览 / 监控）
- agent 检查更新：先查询官方 Release 版本，仅在有新版本时提供前往 Release 入口
- 管理密码表单改三行；窄屏抽屉/遮罩顶部偏移按端计算

### 修复

- 服务强制清理精确校验内置 NSSM 路径并在结束前复核 PID 映像；迁移失败明确原服务已移除；删除官方 CLI 原生 SCM 回滚死代码
- agent：审计/事件日志轮转、NSSM per-service 串行锁、CLI 重置密码按文件 mtime 热重载、状态目录/敏感文件 0700/0600、启动前核验内核哈希、删除包门禁覆盖 web-config、改密要求当前密码
- 强制清理失败透传原因；agent 监控缓存随 catalog 收缩清理

### 验证

- 前端：`pnpm ts:check`、`pnpm test`（85 文件 / 842 例）、ESLint 通过
- Rust：desktop 单测、agent 167 lib + 66 集成；clippy(desktop) 0
- fnOS 真机：统一网关入口（桌面 / 标签页）经 `/app/lighttier/` 打开正常，直连端口正常

## 2.17.5 (2026-11-29)

> NSSM 宿主停止卡死兜底：过渡态提供“强制清理”，可选在超时后自动结束无响应的 nssm.exe 宿主。

### 新增

- 配置/Web 服务在“启动中/停止中/未知”时提供“强制清理”：校验服务确为内置 NSSM 托管后结束宿主进程，让 SCM 完成停止或删除；已标记删除的服务会随之消失
- 设置新增“服务卡住时自动清理”（默认关闭）：停止超时且仍为停止中时自动结束 NSSM 宿主；卸载卡住时同样兜底
- 旧 NSSM 服务建议继续使用“改用官方 CLI”；强制清理只处理宿主，不删除正常服务

### 验证

- Rust：`cargo test -p lighttier-desktop` 127 通过
- 前端：`pnpm ts:check`、`pnpm test`（85 文件 / 840 例）、ESLint 通过

## 2.17.4 (2026-11-29)

> Issue #1 服务治理收口：服务托管识别、冲突自动切换、全操作进度弹窗，新安装默认官方 CLI 原生 SCM；实例与 Web 服务支持迁移到官方 CLI；滚动渐隐、单滚动容器与主题三分组。

### 新增

- 服务操作进度弹窗：安装/启动/停止/卸载统一显示步骤，进行中禁止关闭；快操作至少可见约 1.3 秒；启动等到 runtime 确认服务内核真正运行后才算成功
- 服务托管识别：runtime 通过“运行中服务 PID → 进程祖先链”标记 NSSM 与原生 SCM 托管的内核；配置列表/详情/总览/监控显示“服务托管”，实例入口禁止停止
- 冲突处理：启动服务前实时检测同配置手动实例，确认后自动停止并显示切换进度；服务运行/启动/停止中禁止再从实例入口启动同配置
- 新安装默认使用官方 CLI 原生 SCM；NSSM 保留为可选方式，已有用户设置不变
- 存量服务迁移：NSSM 服务可在详情页“改用官方 CLI”，保留显示名/描述/开机自启并恢复原运行状态；自定义运行账户会中止迁移并提示
- Web 配置服务支持官方 CLI：安装时可选择 NSSM/官方 CLI，官方方式以 `--config-server <url>` 作为核心参数注册原生 SCM；启停/卸载按实际管理器分发，存量 NSSM Web 服务同样可迁移
- 滚动边缘渐隐：同底色浮层随滚动连续渐显/渐隐，flex/grid 滚动区不占位；弹窗内容、日志、表单、主题列表等统一接入
- 主题三分组：默认主题（奶油/暗色）→ 风格化主题 → 颜色主题，桌面/Android/Mock 一致；分组标题不再吸顶

### 修复

- NSSM 命令改为异步执行并加 30 秒超时，停止卡住时窗口不再无响应；启动/停止/继续以 SCM 最终状态判定成败
- 服务卡 StopPending 时进度弹窗直接说明原因并建议改用官方 CLI；卸载仍卡住时需管理员结束 nssm.exe
- 官方 CLI 安装强制要求 `--disable-autostart true` 导致默认自启安装失败；改为显式 true/false 均可
- start/stop 不再输出 NSSM 丢失为 `?` 的本地化消息；失败引导至服务诊断
- 服务诊断可识别非零的 NSSM `AppStopMethodSkip`（旧实验版本遗留），并提示修复；诊断设置与“修复配置”会显式清零，避免旧服务长期卡在停止中
- 编辑、主题弹窗改为单滚动容器，页脚/标签栏固定；服务诊断事件区并入整块滚动
- 配置页右栏滚动恢复，打开弹窗不再把整页滚走
- 桌面端屏蔽 WebView2 默认右键菜单（输入框/编辑器保留）
- 中文服务名读值与诊断误报修复（沿用 2.17.2）

### 验证

- Rust：`cargo test -p lighttier-desktop` 127 通过、`cargo test -p lighttier-runtime` 13 通过、`cargo check -p lighttier` 通过
- 前端：`pnpm ts:check`、`pnpm test`（85 文件 / 840 例）、`pnpm build` 通过
- 实机：NSSM 冲突切换/托管标记/停止 pending 提示；官方 CLI 原生 SCM 安装、启动、停止（直接 Stopped、无宿主残留）、卸载全部通过；NSSM→官方 CLI 迁移实测（PathName 改为 easytier-core.exe、保留 StartMode Auto、迁移入口消失）
- 实机（Web，管理员，内核 v2.6.4）：官方 CLI 以 `-- --config-server <url>` 安装后 ImagePath 含该参数、StartMode AUTO；启动 Running（内核命令行为同一参数）、停止 Stopped、卸载服务消失；同名 NSSM 服务（保留显示名/描述/手动启动）迁移等价流程通过并清理
- 实机（Web 页面链路）：安装弹窗安装方式切换（官方/NSSM）、官方安装→启动→停止→卸载、NSSM 安装后“改用官方 CLI”迁移（迁移后 PathName 为 core、StartMode 保持 Auto）、迁移后启动/停止/卸载均通过

## 2.17.2 (2026-11-28)

> 修复配置页整页滚动与中文服务名诊断误报；桌面端屏蔽 WebView2 默认右键菜单。

### 修复

- 配置页右栏滚动失效：`ConfigDetail` 为多根组件，父级 scoped id 不落到根元素，`.nw-right` 的 `overflow-y:auto` 从未生效；改用 `.nw-root :deep(.nw-right)` 命中，打开诊断弹窗不再把整页滚走、左侧配置列表不再移出视口
- 中文服务名读值乱码：`nssm get AppStdout/AppParameters/...` 对含中文的值输出 `??`，导致诊断误报“服务输出日志未启用”；改为 PowerShell 读取注册表参数与 `Win32_Service` 描述字段，按 GBK 输出解码

### 新增

- 桌面端右键菜单守卫：非编辑区域屏蔽 WebView2 默认上下文菜单（重新加载/另存为/检查等）；输入框、文本域与 Monaco 编辑器保留系统菜单，右键粘贴与编辑器菜单不受影响

### 验证

- 真实 Tauri 窗口逐页核对：总览、运行监控、配置、Web 配置、设置、编辑/新建配置、主题弹窗均正常；配置页右栏独立滚动、列表固定
- Rust：`cargo test -p lighttier-desktop` 127 通过；前端：`pnpm test` 83 文件 / 829 例、`pnpm ts:check`、`pnpm build` 通过

## 2.17.1 (2026-11-28)

> 官方 CLI 服务改为原生 SCM 支持，取代 2.17.0 中无效的 NSSM 重配置尝试。

### 修复

- 官方 CLI `service -n <name> install` 在 Windows 创建的是原生 SCM 服务（ImagePath 直接指向 `easytier-core.exe`），不再尝试 `nssm set` 改写启动器或走 NSSM 启动迁移
- 官方 CLI 服务启动改走 `easytier-cli service start` 并轮询 CLI 状态；停止/卸载/状态继续走官方 CLI
- 诊断新增原生 SCM 分支：读取 `Win32_Service` 的 State/ExitCode/PathName，结合 SCM 7000/7009/7031/7034/7045 事件；内核日志目录从 `--file-log-dir` 参数解析
- 原生服务不提供启动器 bootstrap/stdio，诊断面板隐藏 NSSM 专属动作（应用诊断设置、继续、修复配置）
- `ExitCode=1077`（ERROR_SERVICE_NEVER_STARTED）不再按异常退出处理

### 验证

- 实机：官方 CLI 安装原生服务 → CLI 启动 → 强制结束内核 → SCM 约 10 秒内自动重启 → CLI 停止/卸载；事件 7031/7045 可按服务名读取
- Rust：`cargo test -p lighttier-desktop` 127 通过；前端：`pnpm test` 83 文件 / 829 例、`pnpm ts:check`、`pnpm build` 通过

## 2.17.0 (2026-11-28)

> Windows 服务可观测性：接入 NSSM CLI 错误码、事件日志、启动器日志与服务 stdio；实例与 Web 配置服务新增诊断弹窗；修复官方 CLI 安装后未改写 LightTier 启动器。

### 新增

- 服务诊断弹窗（实例/Web）：结构化状态、最近退出码与含义、10 分钟退出次数、NSSM 节流延迟、事件时间线、bootstrap/stdio 日志路径
- NSSM 事件读取：1008/1013/1014/1023/1027/1034/1040/1077 与 SCM 7000/7045 等，按服务名过滤
- 业务判定：崩溃循环、NSSM 节流、启动失败、异常退出、强制结束，以及“宿主运行但应用已退出”（`app-exited`）
- 处理动作：`nssm continue` 立即继续；`app-exited` 提供“停止并重启”；应用诊断设置、修复配置、导出诊断、复制诊断、打开日志目录
- 启动器稳定退出码 10~14，按 `--file-log-dir` 写 `logs/service/<scope>/bootstrap.log`（2MB × 3）
- 服务 stdio 捕获：`AppStdout`/`AppStderr` 同路径、在线轮转 1MB；日志清理覆盖服务诊断日志
- 服务配置一致性检查与修复；异常诊断写入 `incidents.log`（去重）
- Rust 侧 NSSM 调用日志、退出码分类与密码脱敏；状态查询改用 `status` + `statuscode`

### 修复

- 官方 CLI 安装 `service -n <name> install` 后未执行启动器重配置（误用 `args[2]` 判断 install），服务仍直接运行内核；改为按安装参数解析并补回归测试
- 服务状态不再依赖本地化文本；`statuscode` 的 1~7 状态码不再被误记为失败

### 验证

- Rust：`cargo test -p lighttier-desktop` 124 通过；`cargo check -p lighttier --lib` 通过
- 前端：`pnpm ts:check`、`pnpm test`（83 文件 / 831 例）、`pnpm build`（release bundle clean）通过
- 实机：临时服务完成安装/配置/启停/删除；正常 `no_tun` 配置内核持续运行；异常阶段复现 NSSM 宿主 RUNNING 但应用退出且无重启事件，已由 `app-exited` 识别与处理
- 未实机验证：真实 Tauri 窗口内的诊断面板截图；NSSM 不重启原因不追上游

## 2.16.2 (2026-11-28)

> Windows 服务管理可靠性收口：区分启动/停止/暂停中间态，延长启停等待，未知状态提供重新检测与显式清理，卸载前先停止服务；实例与 Web 配置服务同步。

### 修复

- 服务状态：`START_PENDING` / `STOP_PENDING` / `PAUSED` 不再统一显示为“未知”，分别映射为启动中、停止中、已暂停；过渡态缓存缩短到 5 秒
- 启停等待：启动/停止轮询由 5 秒延长到约 20 秒；超时后按真实状态提示“仍在启动/停止，请稍后重新检测”
- 状态恢复：未知状态不再提供会必然失败的启动，改为重新检测或二次确认后清理；启动中/停止中也可重新检测或卸载
- 安全卸载：正常卸载先停止服务并确认停止；状态未知默认拒绝，显式清理才依次尝试 NSSM 与官方 CLI；成功后落定“未安装”并清理缓存与安装记录
- Web 配置服务：同步状态映射、等待、重新检测与强制清理；列表停止在服务状态未知时不再按 PID 结束，避免 SCM 自动拉起后被误判为已停止
- 删除配置：服务状态未知时提示先重新检测或清理，不再笼统提示服务占用

### 验证

- 前端：`pnpm ts:check`、`pnpm test`（82 文件 / 825 例）、`pnpm build`（release bundle clean）通过
- 新增覆盖：过渡态短 TTL、20 秒内慢启动成功、运行中服务先停止再删除、未知状态默认拒绝与 force 清理、启停/暂停映射、普通与 Web 服务 force 透传
- 未实机验证：真实管理员桌面环境的服务安装/启停/卸载仍待复现环境验证

## 2.16.1 (2026-11-28)

> 全端 UI 适配收口：平板竖屏启用宽度优先分栏，横屏空态与紧凑编辑器修正，底栏与内容限宽对齐；补齐触控热区和 11px 小字下限，修复桌面窗口拉宽后的遮罩残留。

### 修复

- 平板（Android）：设置页按宽度 768/1024 分为两列/三列；配置与 Web 配置在平板竖屏启用列表 + 详情主从，选中不再跳详情路由；首组补“基础”标题
- 平板（Android）：底栏入口限宽到 860dp 并与内容、工具栏对齐；全宽编辑器收敛到 720dp，底部操作按钮改为 140/180dp 右对齐
- 横屏（Android）：总览无配置时空态占满内容宽；监控无运行实例时只保留左栏空态；编辑器矮屏把名称/模板/导入合并一行并隐藏版本号，首屏可见基础字段
- 触控与字号（Android）：LtButton 透明热区复核为 40–44dp；补齐全自定义控件的 44dp 命中区（编辑器分段/模板/导入、主题紧凑工具、刷新、显示）；底栏与主题分组/计数/预览标签统一 11px，英文底栏使用 Configs
- 桌面：窗口从 ≤900 拉宽后抽屉遮罩自动隐藏；运行监控去掉重复的右侧空态
- 文案与状态：配置名占位文案中英缩短；Web 配置空态改“添加 Web 配置”；监控无配置标题统一；登录/初始化禁用按钮改中性表面
- 主题页：内联模式恢复默认入口、已安装主题计数与移动端紧凑字号/工具尺寸收口

### 验证

- 前端：`pnpm ts:check`、`pnpm test`（80 文件 / 808 例）、改动文件 ESLint/stylelint、`pnpm build`（release bundle clean）通过
- 浏览器多视口：桌面 900/1160/1280/1440；Android 390×844、800×1280、1280×800、844×390、800×360；中英双语
- 真机：MuMu x86_64 安装 2.16.0 构建产物复核手机/平板四向，空配置总览、两列/三列设置、底栏对齐、手机横屏紧凑编辑器通过
- 空态专项：清空 Mock 配置验证 800×360 总览/监控单列空态；引导分页点/下一步有效热区 44dp

## 2.16.0 (2026-11-27)

> 配置表单按 EasyTier 官方 2.7.1 GUI 全量对齐并按内核版本门控，补齐 WireGuard 门户、ACL、端口转发与子网代理；agent 启动时 RPC 控制端口被占用不再导致启动失败；修复 Android 导入名与入站配置相关问题。

### 新增

- 配置编辑（全端）：表单按官方 2.7.1 GUI 重组为「基础设置 / 网络 / WireGuard / ACL / 高级」，基础与网络合并，新增 `ipv4`、结构化协议与监听/对端、映射监听、端口转发、WireGuard 门户与 ACL 组/链/规则编辑
- 配置编辑：新增内核能力注册表（v2.4.5 / v2.5.0 / v2.6.4 / v2.7.1），按当前内核版本显示或隐藏顶层字段、特性与标志；WireGuard 门户自动区分旧版 `client_cidr` 与 2.7 的 `enabled/wireguard_listen/private_key/clients` 两种格式
- 配置编辑（全端）：新增「子网代理」区段，每行支持 `192.168.1.0/24` 与 `192.168.1.0/24->10.0.0.0/24`（同时填写 `mapped_cidr`）；`allow` 等表单未建模字段按行原样保留，空行与删行不落盘；CIDR 非法只提示不阻止保存
- 配置编辑：子网代理在 Android 进程内内核下不生效，按平台在表单内提示（agent 走 CLI 内核，不受影响）
- 配置编辑：路由区段补充说明——手动路由会覆盖内核从对等节点收集到的代理网段，共享本机子网应使用子网代理

### 修复

- agent：配置的 `rpc_portal` 被其他实例或进程占用时启动直接失败；现在与桌面 `findAvailableRpcPortal` 对齐，占用时从 15889 起回退到首个空闲回环端口，实例状态与 `lighttier-agent cli` 展示实际端口；监听端口仍按占用硬失败
- Android：文件选择器返回的 content URI 未解码，导入配置名变成 `raw%3A...`；现先解码再取 basename
- Android：进程内内核无法绑定入站监听，表单对监听、端口转发与 WireGuard 服务端入口按平台禁用并提示；新建配置默认 `bind_device=false`，客户端模式可正常组网

### 验证

- 前端：`pnpm ts:check`、`pnpm test`（808 例）、lint/format 通过；浏览器 Mock 实测子网代理增删行与生成 TOML
- 内核矩阵：v2.4.5 / v2.5.0 / v2.6.4 / v2.7.1 四版本 `--check-config` 与 6 秒运行（no_tun）通过；保存管线在 2.4.5 / 2.7.1 复验通过
- agent：WSL/Docker 下 v2.6.4 与派生 v2.7.1 配置保存/启动、端口、Web UI、WireGuard 握手与 ACL 动态放行/拦截（`acl set`）实测通过；容器内 `cargo test` 224 项通过（含 RPC 端口回退 2 例）
- Android：模拟器（x86_64）完成界面渲染、WireGuard/ACL 表单、客户端组网与三项修复复测

## 2.15.0 (2026-11-26)

> agent 功能补齐：Web 配置服务端托管、管理密码修改、内核加速源服务端持久化与代测速、服务端形态首次引导、备份与恢复跨端语义收口，以及灵动岛在 agent 下的健康采样。桌面与 Android 运行时行为不变。

### 新增

- Web 配置（agent）：`GET/PUT /api/v1/web-configs` 整表读写与 `POST /api/v1/web-configs/{configFileName}/start|stop` 启停；页面沿用桌面交互（运行中禁止删除、控制台新窗口打开），详情隐藏 Windows 服务安装区块，导航与路由按 `features.web` 能力位放行
- 管理密码（agent）：设置「安全」页签恢复可见，改用服务端管理密码卡片（`POST /api/v1/auth/password`）；改密成功清空全部会话并跳转登录页提示使用新密码
- 内核加速源（agent）：`settings.coreMirror` 服务端持久化、`LT_CORE_MIRROR` 环境变量锁定优先；新增 mirror-probe 由服务端代发 HEAD 延迟与 GET 吞吐采样（只接受归一化前缀并拼到自有 manifest 地址，防 SSRF），前端测速与选源接入 agent 分支，锁定态禁用编辑
- 首次引导（agent）：按服务端形态展示内核包、Web 配置等能力项并在登录后显示；桌面与 Android 的触发条件保持原样
- 备份与恢复（跨端）：偏好载荷新增可选 `server` 段（自动运行、noTun、日志级别、加速源），恢复失败按服务端完整快照回滚；锁屏密码在 agent 下标记为不支持；加速源被部署方锁定时跳过服务端写入并提示；服务端空串（官方直连）可在备份中精确表达并恢复
- 灵动岛（agent）：新增 `GET /api/v1/instances/health` 健康采样（口径镜像桌面的 quality_from_peers），前端按 10s 轮询并做可见性门控与失败静默

### 修复

- 灵动岛设置页签在 agent 下被误按 tray 能力位隐藏：灵动岛是纯 DOM 浮层，页签不再受服务端 tray 能力控制
- agent 备份遗漏服务端设置与“官方直连”加速源选择：补齐 server 段，采集时把空串落为官方地址，恢复时再归一为服务端空串
- Web 配置页在 agent 下仍扫描本机进程与服务缓存、删除会被未定义的服务状态卡住：改为服务端状态与启停，删除保留运行态拦截并跳过本机服务判定

### 验证

- 前端：`pnpm ts:check`、`pnpm test`（79 文件 / 784 例）、`pnpm build`（含发布包演示数据守卫）通过
- agent：容器内 `cargo test` 224 项通过（含新增 web-config 9 例、monitor 3 例及 settings/mirror/auth 用例）；`cargo clippy --all-targets` 无新增告警；`cargo fmt` 已统一
- 桌面与 Android：仅版本号与共用前端改动，未新增 Tauri 命令或权限；Windows、Android、fnOS 与镜像产物按 2.15.0 重建并冒烟

## 2.14.2 (2026-11-26)

> agent 补丁：修复 NAS 网页端缺失已适配主题与主题指南的问题，并收口 agent 下三个无效入口。桌面与 Android 运行时行为不变。

### 修复

- Docker 构建的 web 阶段未包含 `src-tauri/resource/themes`（`.dockerignore` 未放行，`import.meta.glob` 命中为空），agent 主题列表只剩内置奶油/深色：补齐白名单与 `COPY src-tauri/resource/themes`，13 个预置主题与主题编写指南随镜像发布
- agent 设置页仍展示“安全 → 锁定密码”，但浏览器端没有锁屏遮罩，设置不会生效：agent 下隐藏“安全”分类（`settings/security` 直达时回退到“通用”）
- 悬浮快捷菜单在 agent 下仍展示“检查更新”与“打开配置目录”：前者无更新入口、后者无本地文件系统，按能力位与运行环境隐藏

### 验证

- 镜像内 web 包检索到全部 13 个预置主题 CSS 与 `THEME_GUIDE.md`
- 前端：`pnpm ts:check`、`pnpm test`（75 文件 / 707 项）通过

## 2.14.1 (2026-11-26)

> fnOS 应用包（M6）与 agent 功能补全（M4）：lighttier-agent 以 fpk 形式安装到飞牛 NAS，向导里填管理员密码即可自动完成初始化；镜像经 GHCR 分发（默认走 `ghcr.1ms.run` 加速），升级保留数据。agent 补上服务端主题存储与错误码收口，正式包剔除演示数据。桌面与 Android 零改动。

### 新增

- agent CLI：`lighttier-agent setup` 从 stdin 读取密码，在无 HTTP 会话的情况下完成首次初始化（令牌文件同步删除、会话清零）；已初始化时幂等返回
- `deploy/fnos`：`fnpack` 1.2.3 工程（manifest、compose、`cmd/` 9 个生命周期脚本、三份 wizard、图标生成脚本）
  - 安装向导的管理员密码为可选项：填写则安装时用一次性容器执行 `setup`，留空则保留初始化令牌流程；密码只经 stdin 传递，不落盘、不进命令行
  - 自动化适配：无 `/dev/net/tun` 时把 compose 的 `devices` 与 `cap_add` 整行改为 `[]`；日志级别与内核加速前缀经向导写回 compose
  - 升级保留 `${TRIM_PKGVAR}/data`，卸载仅在勾选时删除该目录；容器名、端口、镜像标签在构建期断言一致
- `build.ps1`：版本号从 `package.json` 同步到 manifest 与镜像标签，统一 LF，调用 `fnpack build`，解包后校验 checksum、三处端口、JSON 合法性、TUN 回退行、setup 入口、图标尺寸，产物输出到 `deploy/fnos/out/`

- agent 主题（M4）：`GET/POST /api/v1/themes`、`GET/DELETE /api/v1/themes/<name>`，CSS 存到 `data/themes/<name>.css`，跨浏览器一致；名称/大小/变量数在服务端校验，导入与删除写入审计（不含 CSS 内容）
- 前端能力位改由 `/meta.features` 驱动，agent 不再维护第二份硬编码能力表；主题导入失败按服务端错误码显示精确文案（`invalid_theme` / `invalid_id` 等）
- 正式包剔除演示数据：`--mode pro` 构建摇掉“东京中继节点”等样例配置，`pnpm build` 追加 `scripts/check-release-bundle.mjs` 守卫，命中即失败
- agent 模式隐藏“Web 配置”入口与直达路由，配置列表不再回落到浏览器 Mock；错误码映射补齐 `invalid_toml`、`invalid_theme`、`conflict_hash`、`permission_denied` 等

### 修复

- 飞牛安装阶段拉取 `ghcr.io` 镜像 TLS 握手超时（应用中心在生命周期钩子之前就会 `docker compose up`）：fpk 内 compose 默认改用 `ghcr.1ms.run` 加速地址，`-Image` 可切换官方或其他镜像源；三个源实测镜像 digest 一致
- 飞牛安装钩子以包用户运行时无权访问 `/var/run/docker.sock`，向导里填写管理员密码会直接安装失败、`status` 也始终判定未运行：生命周期脚本改为 root 运行（`run-as: root`），并在本地已有镜像时跳过重复 `docker pull`，避免慢速链路上白等一轮
- Docker 构建的 web 阶段缺少发布守卫脚本（`.dockerignore` 未放行、Dockerfile 未复制），`pnpm build` 直接报 `MODULE_NOT_FOUND`：补齐白名单与 `COPY scripts/check-release-bundle.mjs`，镜像内已确认不含演示数据

### 验证

- agent：容器内 `cargo test` 177 项通过（含新增主题单元与 HTTP 用例），`cargo fmt -- --check` 干净
- 前端：`pnpm ts:check`、`pnpm build`（含发布包演示数据守卫）与 `pnpm test`（75 文件 / 707 项）通过
- 桌面与 Android：仅改版本号与共用前端；未新增 Tauri 命令、权限或平台配置，本机 release 构建产物已确认不含演示数据

## 2.13.0 (2026-11-26)

> 前端接入 agent 模式（M3）：同一套 Vue 界面可在浏览器中管理 Linux/fnOS 上运行的 lighttier-agent，并支持内核包在线安装；桌面与 Android 代码零改动。

### 新增

- 前端 agent 模式：启动时探测 `/api/v1/meta`，浏览器直连 agent 时启用会话门禁（登录 / 初始化页）以及配置、实例、监控、日志、设置、内核包适配器；`pnpm dev` 与 Tauri/Android 仍走原 mock / native 分支
- 内核包安装（设置 → 内核）：列出 manifest 的 4 个官方版本，下载、校验、解压任务化执行，1 秒轮询进度并支持取消；镜像内置版本标记 `builtin` 且不可删除；`LT_CORE_DIR` 覆盖时安装入口只读
- 日志页：agent 模式下列出 `agent.log`、各配置内核日志与 `audit.log`，可清空（保留审计）
- 监控页补齐配置投影字段（实例名、网络名称、DHCP、出口节点、端口转发），与桌面运行态一致
- Docker：镜像内置前端产物与一个内核版本，`smoke.sh` 覆盖 healthz、meta、登录、配置、实例、设置、内核包与日志；README 增加 WSL 注意事项（mirrored 网络下的 RPC 门户、DrvFs 挂载限制）

### 修复

- 配置名与 agent 后端 id 规则对齐：支持中文与空格（≤64 字符），拒绝 Windows 保留设备名与 `import` 保留 id；失败提示走 i18n
- agent 模式隐藏仅桌面可用的界面（窗口控制、服务管理、内核路径等），并修正配置日志的默认文件
- 配置覆盖保存改用原子备份，规避 WSL DrvFs 不支持 `copy_file_range` 导致的 `Operation not permitted`
- 取消内核安装：服务端应答只表示已受理，界面继续轮询到终态并显示“正在取消”，不再卡在安装中
- agent 模式的路由（登录 / 初始化 / 兜底）仅在探测到 agent 后注册，桌面与 mock 的路由表保持原样

### 验证

- 前端：`pnpm ts:check`、`pnpm lint:eslint`、`pnpm build` 通过；`pnpm test` 74 文件 / 702 项
- agent：容器内 `cargo test` 169 项通过（122 lib + 47 集成），宿主机 `cargo fmt -- --check` 干净
- Docker：镜像构建与 `smoke.sh` 通过；浏览器实测登录、配置、内核安装 / 取消、日志、监控与未知路由回落
- 桌面与 Android：未改动 `src-tauri/`、`crates/core|desktop|runtime|android`，无新增 Tauri 命令与权限

## 2.12.0 (2026-11-25)

### 新增

- `lighttier-agent`（Linux/fnOS）M2：TOML 配置增删改查（哈希乐观锁、导入导出、重命名）、实例启停/重启、node/peers/monitor 查询（1 秒缓存、失败返回 stale 数据）、设置读写（自动拉起、no-Tun、日志级别）、端口冲突检查与 `core_missing` 诊断、审计日志。
- Docker 部署：内核版本目录放置说明、TUN 可用性与降级、自动拉起、备份与 curl 示例。

### 边界

- 内核包安装、主题、路由与前端 agent 模式仍属后续里程碑；桌面与 Android 代码无改动。

## 2.11.0 (2026-11-25)

> 新增独立 Linux/fnOS 服务端 lighttier-agent（M1）与 Docker 部署：浏览器可访问健康检查、元信息与鉴权接口，无前端包时提供诊断页；桌面与移动端行为不变。

- 服务端（M1）
  - 新增独立 Cargo 工程 `crates/agent`（空 `[workspace]`，不参与根 workspace 构建），axum 0.8 单进程服务，默认监听 `0.0.0.0:17800`、数据目录 `/data`，可用 `LT_BIND` / `LT_DATA_DIR` 覆盖
  - 单管理员鉴权：Argon2id 密码（不少于 10 位）；8 位初始化令牌只写入日志与 `state/setup-token`；5 次/60 秒按 IP 限流（先占配额再校验）；会话令牌仅以 SHA-256 落盘；Cookie 为 HttpOnly + SameSite=Strict，30 天绝对 / 7 天滑动过期，`LT_COOKIE_SECURE=1` 时加 Secure
  - 非 GET 请求强制同源校验：Origin 的 authority 与 Host 不区分 ASCII 大小写比较，不做默认端口归一；未配置反向代理时跨源请求返回 403 `permission_denied`
  - 接口：`/api/v1/healthz`、`/readyz`、`/meta`、`/auth/setup`、`/auth/login`、`/auth/logout`、`/auth/session`、`/auth/password`；未知 `/api/v1/*` 统一返回 `{"error":{"code","message"}}`，无前端包时 `/` 提供中英双语诊断页
  - CLI：`serve`、`version`、`healthcheck`、`print-setup-token`、`reset-password`
- 部署
  - `deploy/docker`：多阶段 Dockerfile（rust 1.90 构建 / debian-slim 运行）、host 网络 + 只读根文件系统 + `cap_drop: ALL` + NET_ADMIN/NET_RAW + `/dev/net/tun` 的 compose、冒烟脚本与含反向代理 Origin 说明的 README
- 边界
  - 本次仅 M1：配置/实例 CRUD、监控、内核包、主题/路由与前端 agent 模式留给后续里程碑，Web 管理界面尚不可用
  - Windows 与 Android 代码零改动（仅同步版本号）；agent 测试全部在 WSL/Docker Linux 环境执行
- 验证
  - agent 27 项测试通过（含并发登录限流、会话持久化与过期、原子写并发、同源 403、未知 API 404），`cargo fmt -- --check` 干净
  - WSL 冒烟两轮通过（初始化 → 登录），容器内 health / meta / session 与 404 契约实测，浏览器诊断页确认
  - 桌面与 Android 基线复验：`pnpm ts:check`、`pnpm test`（62 文件 / 578 项）、`cargo check --workspace` 通过

## 2.10.5 (2026-11-25)

> 第二轮审查与两轮独立复审修复：收紧可执行文件与更新包信任边界，补强配置、内核、服务和备份恢复的数据完整性及并发安全。

- 安全
  - 应用更新包按官方 Release `digest` 强制校验 SHA-256，镜像仅提供下载字节；桌面安装使用只读共享锁暂存文件，在锁内复读比对已校验字节并按锁句柄解析最终启动路径，避免 Windows 因可写句柄拒绝启动安装器且封住暂存路径重解析替换窗口；Android 由原生层获取官方摘要并复核完整 APK
  - 官方摘要接口区分响应读取失败与内容解析失败，传输中断或超时自动重试一次，最终错误带真实原因与尝试次数，不再把网络断流误报为摘要格式错误
  - 内核 core/cli 每次执行前重新流式校验真实文件，取消路径/大小/mtime 哈希缓存；Windows 持有文件句柄跨越启动窗口，阻止校验后替换
  - sysops 路径拒绝 `..`、解析已有祖先目录并检查直属子目录与符号链接/目录联接逃逸；NSSM 自身按固定哈希校验，不再由 SCM 直接启动 core
  - Windows 服务统一经 LightTier 安全启动器；启动迁移、重装和官方 CLI 转换加入快照、失败恢复与回读验证，入口参数只按 ASCII 空格/制表符识别
  - Web 配置 host 支持合法 IPv4/域名/IPv6，拒绝空白、控制字符及可注入内核参数的字符
- 数据完整性
  - 文件写入使用唯一临时文件与原子替换；内核每次安装使用独立备份目录，备份、解压或恢复失败按事务回滚，回滚失败保留现场并在界面与日志中给出恢复路径
  - TOML 语义未变化时保留原文并跳过写盘；详情旧标记迁移、Android 保存/导入与退出路由标记写入先备份并纳入共享写队列
  - Web 配置新增、编辑、删除、启动写 PID 与备份恢复共享串行事务；恢复前重新校验本地快照，读取失败保留上一份列表并提示 `data.json.bak`
  - 备份恢复精确保存相关 localStorage 原值、空串、缺失状态及服务记录全集；任一项部分写入后失败也会回滚该项
  - 配置读取严格报错，不再把 I/O 失败当成空配置；卡片内按钮键盘事件不再冒泡到外层卡片
- 生命周期
  - 下载使用唯一暂存文件，旧下载或旧检查结果不再覆盖新版本状态；Web 启动与进程扫描使用代际隔离，过期结果不会写入新会话
  - Android 安装器仅在摘要校验且安装 Intent 实际启动成功后返回成功；失败删除本次文件，成功后延迟清理共享 APK
- 验证边界
  - Windows 管理员更新安装、SCM 后续启动复核、服务重装真机、Unix 执行 TOCTOU 与 Android 真机安装仍待实机验证
  - 真实 TOML 编辑仍可能重排键并丢失注释；本轮保证的是“无语义变化不重写”
- 灵动岛生命周期与交互
  - 初次运行态扫描失败后按 5s / 15s / 30s 上限退避重试，切回前台立即重试，仅在首次成功后建立基线
  - 后台与设置页更新检查共享代际隔离，过期请求不再回写版本或安装包；同一版本本次会话只主动提醒一次
  - 悬停、键盘焦点或卡片展开期间暂停退场计时，离开后继续剩余时长；反馈通知自动退场，灵动岛与悬浮菜单互斥
  - 停止配置失败时取消“预期停止”标记，真实掉线不再被误抑制；备份恢复灵动岛设置时清理旧通知、质量事件与展开状态
  - 监控深链精确定位指定配置，已停止配置也可打开并显示空运行态，不再被自动选中其他实例覆盖
- 灵动岛动画与可访问性
  - 标准档弹簧改向保留位移与速度，减弱档使用可中断的 160ms 补间；收起过程保留胶囊最小尺寸与实际卡片挂载，消除黑灰残片和透明度缺口
  - 收起不再被目标尺寸钳制，按同一弹簧越过目标后可见回弹；收缩下限改由常驻内容右缘决定，触底按 0.4 系数反弹，短胶囊（dot/窄屏）不裁切表情与计数也不停顿
  - 卡片圆角跟随主题，内容透明度与外形进度同步；减弱档重新展开不再出现首帧双重内容
  - Escape、关闭和外部点击收起后恢复胶囊焦点；延迟恢复前检查外部焦点，避免抢走用户刚点击的其他控件
- 验证
  - vitest（62 文件 / 578 项）、`vue-tsc`、生产构建、变更范围 ESLint / Stylelint / Prettier 与 `git diff --check` 通过
  - `lighttier-desktop` 98 项通过，新增官方摘要接口截断响应、重试成功、非 JSON 与 HTTP 状态不重试用例
  - 单测覆盖标准档 120/160/180/200/240/280ms 与减弱档 20/80/180ms 反向中断；浏览器实测奶油/暗色、完整/减弱动效、自定义 32px 圆角及展开后 180ms 反向收起，最小尺寸、卡片连续性与透明度误差均通过
  - 悬停/焦点暂停、窄屏浮层互斥及外部焦点竞争场景通过；Android Phase C 尚未实现，生产灵动岛入口仍仅在桌面启用

## 2.10.4 (2026-11-22)

> 拉开灵动岛布局间距，缓解闲置胶囊拥挤与贴近快捷按钮的问题。

- 优化
  - 闲置胶囊宽度 118→132、窄屏 74→80
  - 灵动岛与右下角快捷按钮间距 12→18（窄屏 10→14）
  - 岛内左右内边距 12→14、元素间距 7→9、计数与表情间距 1→2；箭头同步内收
- 验证
  - 132px 闲置宽度下内容右边界 603 < 容器 636，FAB 间距 18px
  - 80px 窄屏下表情/计数/箭头均在容器内
  - vitest（43 文件 / 388 项）、`vue-tsc`、ESLint、Stylelint、Rust 31 项通过

## 2.10.3 (2026-11-21)

> 修复停止配置时 taskkill/route 闪窗，以及灵动岛操作按钮在窄卡片或长文案下溢出。

- 修复
  - `taskkill.exe` 与 `route.exe` 统一使用 `CREATE_NO_WINDOW`，停止配置、清理路由不再闪 shell 窗口
  - 灵动岛 footer 允许换行，操作区与队列文本可收缩，按钮在窄卡片/长文案下省略而不是撑出卡片
- 验证
  - 注入后实测：280px + 长英文按钮 `scrollWidth` 287→280，按钮换行收在卡片内；352px 中文仍单行
  - `cargo test -p lighttier-desktop`（31 项）、`cargo check -p lighttier`、vitest（43 文件 / 388 项）、`vue-tsc`、ESLint、Stylelint 通过

## 2.10.2 (2026-11-21)

> 修复 Windows `\\?\` 长路径导致“内核包不在 resource/core 目录”，并记录哈希不匹配的实际值。

- 修复
  - `is_under` 统一去除 Windows verbatim 前缀后再比较，安装校验不再误判路径
  - 哈希不匹配时在日志写入 `path` / `actual` / `kind`，便于定位是文件版本还是清单问题
- 验证
  - `cargo test -p lighttier-desktop`（31 项）、`cargo check -p lighttier` 通过
  - 本机对已安装 CLI 直接调用 `verify_exe` 返回 `Ok`

## 2.10.1 (2026-11-21)

> 修复内核校验回归与 PowerShell 闪窗，并把内核安装失败原因显示到界面/日志。

- 修复
  - 内核启动路径不带 `.exe` 时，哈希校验按原路径读文件报“找不到文件”；现与 `Command::new` 一致自动解析 `.exe`
  - 网卡/路由/进程扫描的 PowerShell 子进程统一隐藏窗口，不再闪黑框
  - 内核安装失败时 toast 显示具体原因，并写入 `lighttier.log`
- 验证
  - `cargo test -p lighttier-desktop`（30 项）、`cargo check -p lighttier`、vitest（43 文件 / 388 项）、`vue-tsc`、ESLint 通过

## 2.10.0 (2026-11-21)

> 内核包与可执行文件增加 SHA-256 校验，下载只允许 HTTPS，阻断镜像替换与资源目录篡改链。

- 新增
  - 内置 v2.7.1 / v2.6.4 / v2.5.0 / v2.4.5 Windows x86_64 内核包与 core/cli 两个 exe 的 SHA-256 清单
  - 安装前校验 zip；启动内核与执行 easytier-cli 前校验 exe，只接受清单内的官方文件（按路径+大小+mtime 缓存，避免每次查询重复哈希）
- 优化
  - 内核与安装包下载只允许 `https://`；自定义 HTTP 镜像被忽略
- 说明
  - v2.7.1 包哈希已与官方 `SHA256SUMS` 核对；本机已安装 v2.7.1 的两个 exe 哈希与清单一致
  - `fs:allow-resource-write*` 暂未收窄：内核解压仍在 WebView 侧，且 exe 哈希校验已阻断“替换后启动”链路；资源目录迁移到 AppData 单独立项
- 验证
  - `cargo test -p lighttier-desktop`（29 项）、`cargo check -p lighttier`、vitest（43 文件 / 388 项）、`vue-tsc`、ESLint、生产构建通过
  - 真实内核下载/安装/启动需管理员环境，本机未重新安装；已安装 v2.7.1 的 exe 哈希核对通过

## 2.9.0 (2026-11-21)

> 服务管理与内核 CLI 改由 Rust 受控执行，前端 shell 插件权限、JS 依赖与 `open: "*"` 通配配置全部移除。

- 新增
  - `sysops_nssm_run` / `sysops_cli_run`：Rust 校验服务动词、`nssm set` 键白名单、内核路径、RPC 地址、core 参数与 service 子命令
  - Unix 进程扫描/终止下沉 Rust；`chmod +x` 与打开本地路径改走 Rust 命令
  - 输出统一按 GBK 解码，中文服务名/路径/错误信息保持可读
- 优化
  - capability 删除全部 `shell:*` 权限；`tauri.conf` 删除 `plugins.shell.open: "*"`；移除前端 `@tauri-apps/plugin-shell` 依赖
  - Rust 侧仅保留 plugin-shell 用于系统浏览器打开外链，不再向 WebView 暴露执行能力
- 验证
  - `cargo test -p lighttier-desktop`（26 项）、`cargo check -p lighttier`、vitest（43 文件 / 387 项）、`vue-tsc`、ESLint、生产构建通过
  - 服务安装/启停/卸载需要真实内核与管理员环境，本机未执行；参数白名单由单测覆盖

## 2.8.0 (2026-11-21)

> 收口管理员命令面：路由、网卡跃点、进程扫描与终止改由 Rust 固定模板执行，前端不再持有 powershell / route / taskkill 权限。

- 新增
  - `lighttier-desktop::sysops`：PID / IPv4 / 掩码 / 网卡名 / 配置名校验，路由增删改查，网卡枚举与跃点，进程扫描与终止
  - Tauri 命令 `sysops_*` 与前端 `shared/platform/systemOps.ts`；PowerShell 只执行静态脚本，网卡名/过滤词通过环境变量传入
  - 系统命令输出按 Windows OEM 代码页（GBK）解码，中文网卡名与错误信息不再乱码
- 修复
  - 路由列表改用 `Get-NetRoute` 的真实 `RouteMetric`，避免把“路由 metric + 接口 metric”的合计值当原值回写（默认路由 30→60 的问题）
  - `route delete` 补回 `mask` 关键字；关闭自动跃点时补回 `-InterfaceMetric 1`
- 优化
  - capability 删除 `powershell`、`taskkill`、`route`；`kill` / `sh` / `nssm` / `easytier-*` 与 shell 插件留待阶段 B
- 验证
  - DevTools 调用 `plugin:shell|execute(powershell)` 被拒绝（program not allowed on the configured shell scope）
  - 路由探针：TEST-NET-2 添加、查询、删除均成功；网卡跃点探针：`Disabled/metric=1` 后恢复 `Enabled/metric=30`
  - Web 配置停止时进程被新路径终止，无残留
  - `cargo test -p lighttier-desktop`（19 项）、`cargo check -p lighttier`、vitest（43 文件 / 395 项）、`vue-tsc`、ESLint、生产构建通过
  - App 内“手动出口路由开关”因内核会自动接管出口路由，未覆盖；命令层与单测已覆盖，留待有手动接管场景时补验

## 2.7.0 (2026-11-21)

> 灵动岛新增后台全实例健康采样：监控页关闭后仍按 10s 节奏跟踪连接质量。

- 新增
  - runtime 健康采样订阅 `health_subscribe` / `health_unsubscribe`：实例去重后最多 8 个，默认 10s、下限 5s，单实例 2s 超时
  - 事件 `health:snapshot` 推送每个实例的 `ok` / 平均延迟 / 丢包率 / 远端 peer 数；失败按 3/6/12/30s 退避且不低于订阅间隔
  - 前端灵动岛桥接在桌面、灵动岛与质量提醒均开启时自动订阅，运行列表或设置变化时重建订阅；Android 不订阅
- 修复
  - 订阅代际保护：切换或取消订阅后，旧采样任务结果直接丢弃，不覆盖新订阅状态
- 验证
  - Rust 单测覆盖间隔下限、实例上限与去重、退避档位、Local 过滤与延迟/丢包解析；cargo check 通过
  - 前端 vitest（42 文件 / 391 项）、vue-tsc、ESLint、生产构建通过；浏览器 Mock 冒烟无控制台错误
  - 桌面真实内核采样、监控页互斥切换与灵动岛提醒链路待在桌面环境实测

## 2.6.0 (2026-11-21)

> 备份恢复改为可回滚事务，灵动岛设置纳入备份；代码编辑器不再打包 4 个未使用的 Monaco 语言 worker。

- 新增
  - 灵动岛设置随应用偏好一起备份与恢复；旧备份缺少该字段时保留本地设置
  - DHCP / DHCPv6 网段前端轻校验：IPv4 前缀 ≤30，IPv6 限 `fc00::/7` 或 `2000::/3`、前缀 ≤126；非法输入显示无障碍提示，不阻断保存与原值透传
- 修复
  - 备份恢复改为“先采集全部快照、逐项应用、失败逆序回滚”：配置文件、Web 配置、偏好（含服务安装记录）、外观、锁屏密码与加速源均恢复至操作前状态；回滚自身失败时如实提示
  - 清理 `@ts-ignore` / `@ts-nocheck`，恢复编辑器与工具函数的类型检查
- 优化
  - Monaco 只引入编辑器 API 与功能，不再打包 json/css/html/ts 语言 worker；`dist` 由 15MB 降至 5.6MB
  - ESLint 回收 `no-useless-escape`、`vue/no-reserved-component-names`、`@typescript-eslint/ban-ts-comment`、`vue/no-v-html`，并为暂不启用项写明原因
- 验证
  - vitest（42 文件 / 389 项）、vue-tsc、ESLint、Stylelint、生产构建通过
  - 浏览器 Mock 实拍：代码编辑器 TOML 高亮正常；DHCP 前缀与 DHCPv6 范围提示正常，合法值提示消失
  - 恢复回滚由单测覆盖；Mock 无法制造写入失败，未做 UI 级故障注入

## 2.5.0 (2026-11-16)

> 适配 EasyTier v2.7.1（新增 DHCP 网段、DHCPv6、Magic DNS、UDP FEC 与 LZO 压缩），修正红白机主题的圆形按钮残留，并按 Claude 官方视觉规范校准 Claude 主题的配色与排版。

- 新增
  - 主题列表按「颜色主题 / 风格化主题」分组展示（10 / 5），滚动时分组标题吸顶；内置奶油、暗色归入颜色主题
  - 主题 CSS 支持 `@theme-category: color|style` 元数据；缺省时按是否含 `html[data-theme]` 覆盖规则自动推断，导入的第三方主题同样适用
  - 主题编写指南新增「主题分类」「主题预览钩子」「覆盖优先级」三节，说明两类主题的写法差异、预览作用域改写与同名主题的取用顺序，并修正 `[data-theme]` 选择器与预览限制的描述
  - 内核：可下载列表的 v2.7.0 预览替换为 v2.7.1（官方仍标记预览版）；兼容注册表收录 3 个 UDP FEC flags（累计 46 个）与 `dns` / `dhcpv6` 顶层字段，旧内核下导入这些字段会提示升级并原样保留
  - 配置表单适配 EasyTier v2.7.1 全部新字段：DHCP 支持网段写法（`dhcp = "10.0.0.0/24"`，与开关并存）、新增 DHCPv6 开关与网段、Magic DNS 分区（默认域名 + 静态区域与记录，20 种 RR 类型下拉）、高级选项新增“压缩算法”下拉（None / Zstd / Lzo，Lzo 仅 v2.7.1+）与 UDP FEC / FEC（KCP）/ FEC（QUIC）三档开关
  - 新字段全部按内核版本门控：旧内核隐藏对应输入；配置中已有的 `dhcp` 网段、`dhcpv6`、`dns` 与 FEC flags 归入“当前内核不支持”栏并原样写回；`dhcp` 网段写法与 Lzo 在旧内核给出 error 级提示
  - 配置详情展示 DHCP 网段、DHCPv6 与 Magic DNS 域名
- 修复
  - 红白机：悬浮快捷按钮、工具栏圆形返回键、空态图标、锁图标等改为直角；FAB 改用主题墨黑描边与不透明底色，硬投影保留用于区分悬浮层级；状态点、分隔点、加载环保留圆形
  - 开关关闭态轨道补 1px 内描边，在边框与卡片仅 1.26–1.45:1 的主题里也能看清「关」状态
  - 外部主题补齐 `--theme-color-error`（取各自危险色）与 `--theme-overlay`（浅色 32%、暗色 55%），错误提示与弹窗遮罩不再回退奶油的浅红与 30% 黑遮罩；`--theme-color-error-rgb` 随主题同步派生
  - 主题预览：`html[data-theme='<主题 ID>']` 覆盖规则改写为预览宿主作用域，风格化主题针对骨架公共类或元素的规则（含 `:host .pv-d-*` / `:host .pv-m-*` 钩子）可在预览中生效；主题编写指南新增「主题预览钩子」一节
- 优化
  - Claude：强调色改为官方陶土橙 `#D97757`（悬停 `#C96442`），正文 Ink `#141413`，次级/弱化文字与边框转为暖中立灰，标签用 Sand `#E3DACC`
  - Claude：侧栏由渐变改为纯色 Oat，阴影收敛为细描边观感，圆角 lg/xxl 收至 12/18px，正文西文改为系统无衬线，标题保留衬线
  - 可读性：奶油炫彩弱文字 2.00→2.64、成功 2.13→2.88、警告 2.02→2.91；清爽亮色弱文字 2.36→2.71、警告 2.19→2.93；拟态成功 2.47→2.96、警告 2.19→2.79；赛博朋克弱文字随卡片调亮补偿到 2.69
  - 卡片分层：赛博朋克 1.07→1.14、赛博朋克 2077 1.07→1.14、极昼 1.00→1.13（极昼改为下沉页面底色，卡片保持纯白）
- 说明
  - Claude 强调文字对比度 4.31→2.96、弱化文字 5.03→3.47、实心按钮白字 4.54→3.12，按“还原度优先”接受
- 验证
  - vitest（40 个文件 / 372 项）、vue-tsc、ESLint、Prettier 通过；桌面总览/配置/设置与安卓实拍，落地效果与批准预览逐像素一致（mean ≤0.03）
  - 主题分组：桌面弹窗（奶油 / 红白机 / 拟态）与安卓主题页实拍，计数、吸顶、选中态、默认徽标与预览正常
  - 本轮主题修复：9 个受影响主题的开关关态、设置页与弹窗实拍（桌面 + 安卓），计算样式核对 error/overlay/error-rgb 生效，对比度复测达标；主题预览改写后 7 个主题的弹窗预览前后像素对比无回归
  - 内核注册表：v2.7.1 白名单 46 个 flags 与 `dns` / `dhcpv6` 版本提示由单测覆盖；真实内核下载、安装与启动验证待执行（安装需管理员权限）
  - v2.7.1 表单（浏览器 Mock）：DHCP 网段、DHCPv6、Lzo、UDP FEC 与 Magic DNS 可编辑并生成对应 TOML；表单 → 代码 → 表单往返保留域名、区域与记录全部字段；切到 v2.6.4 后新字段隐藏、5 项锁入“当前内核不支持”且再次生成与原值一致
  - 全字段示例 `docs/design/easytier-v2.7.1-full.toml` 解析通过：33 个顶层键、46 个 flags，键名与 v2.7.1 `common.proto` 一致

## 2.4.0 (2026-11-15)

> 新增内置拟态主题“拟态”，并把奶油主题的对比度调成更轻的“轻量档”。

- 新增
  - 内置拟态主题“拟态”（奶油暖灰）：随包主题，无需导入；同色材质 + 双向光源阴影，输入、选中项、列表容器、底栏等用凹槽，按钮、卡片、弹层用凸起
  - 覆盖桌面、移动与安卓：总览、配置、监控、Web 配置、主题设置，以及配置编辑、设置与备份弹窗、空态、开关、下拉、字段网格等 30+ 表面
- 优化
  - 奶油主题对比度“轻量档”：弱文字 1.75→2.75、强调 2.00→2.72、成功 2.14→2.78、警告 2.07→2.96、危险 2.00→3.22、信息 2.00→2.86；边框接缝略加深；正文、次级文字与背景不变
  - 暗色主题与外部主题不受影响；主题选择器的奶油迷你预览同步新色板，并修正 `--theme-text-secondary` 旧偏差
- 说明
  - 实心按钮白字仍偏浅（强调底 2.87、成功底 2.72），按“轻盈优先”保留
- 验证
  - Stylelint、vue-tsc、vitest（39 个文件 / 355 项）、pnpm build 通过
  - 真实主题列表/应用链路、桌面与移动布局、安卓竖屏实拍；拟态主题随包发现，无需 localStorage 导入

## 2.3.1 (2026-11-14)

> 修复应用内更新与内核下载测速后仍选中“HEAD 快但 GET 不动”的加速源，导致长时间卡在 0% 或极慢的问题。

- 修复
  - 加速源排序改为真实吞吐：下载前 GET 采样 1.8s（单源最多 256KB），按实测速度排序；HEAD 延迟徽标仅用于展示，不再决定下载源
  - 下载失败自动换源：响应 15s 超时、读取停滞 15s、均速低于 40KB/s（10s 宽限）即中止当前源并顺序尝试下一个；半包或非 zip 内容同样触发换源，最后一个候选不再限制低速
  - 显式选择的源仅在其吞吐不低于最快源 50% 时优先，否则仍按实测速度排序，避免旧选择长期占用失效源
  - 应用内更新（桌面/Android）、设置页内核下载与引导页快速安装共用同一套测速与重试逻辑；切换源时提示“当前加速源响应过慢，正在切换其他源…”
- 验证
  - vitest 39 个文件 / 355 项、vue-tsc、ESLint、Stylelint、pnpm build 通过
  - 实测同一夜间 APK：github.boki.moe HEAD 1.2s 但 GET 15s 零字节；gh-proxy.org 356.6KB/s、gh-proxy.com 264.4KB/s、官方 46.6KB/s；新逻辑能跳过零字节源并按吞吐排序
  - Android 真机下载与安装流程待本夜间包验收

## 2.3.0 (2026-11-14)

> 新增右下角常驻灵动岛 LightPulse：把实例启停、掉线、连接质量与版本更新收进一个可展开的胶囊。

- 新增
  - 灵动岛：闲置时显示运行实例数与健康状态，通知到达自动展开为紧凑条/卡片；支持错误、更新、连接质量、操作反馈四类提醒，带队列、角标与逐条忽略
  - 设置新增“灵动岛”分类：显示开关、常驻内容（运行数/点状）、提醒类型、静默模式、动效（标准/减弱/跟随系统）、表情动画
  - 运行概览卡：展开查看运行实例、平均延迟与监控/总览入口；桌面布局右下角常驻，跟随主题
  - 通知分流：启动/停止成功由灵动岛确认，失败类保留 toast 详情并在岛上补角标；手动检查更新以 toast 为即时结果，后台发现更新主动展开
  - 更新检查与设置共用版本筛选；实例异常掉线与连接质量分级（含滞回）纳入灵动岛
- 优化
  - 形态切换使用可中断弹簧，展开/收起连续无跳变；减弱动效改为 160ms 等速补间，消除圆角与尺寸不同步
  - 灵动岛圆角改用主题 token，红白机等直角主题下不再出现圆角
  - 展开卡内容边距 12/14 → 16/18px，三行详情与运行概览均不裁切
  - 移除从未生效的“运行出错提示”设置，实例异常统一由灵动岛提醒类型控制
- 说明
  - 灵动岛当前仅挂载在桌面布局，Android 保留原有 toast
- 验证
  - vue-tsc、ESLint、Stylelint、vitest（39 个文件 / 346 项）、pnpm build 通过
  - 浏览器 Mock 实拍：浅色/深色、窄屏、quiet 角标与单通道回退 toast；桌面 WebView2 与 Android 真机待验收

## 2.2.1 (2026-11-14)

> 修复安全设置里“显示密码”眼睛图标在触屏设备上被挤出密码框的问题。

- 修复
  - 安全设置：触屏下 LtButton 为扩展点击热区会把按钮改成相对定位，覆盖了眼睛图标的绝对定位，导致图标掉到密码框右侧、输入框被压窄；改用更高权重的父级选择器固定绝对定位，并以 top 居中，避免按压态缩放导致图标跳动
- 验证
  - vue-tsc、ESLint、Stylelint、vitest（33 个文件 / 307 项）通过
  - 浏览器 Mock 触屏模拟（hover: none / pointer: coarse）实测：眼睛回到密码框内、与输入框垂直居中对齐，输入框恢复全宽；浅色与深色主题一致

## 2.2.0 (2026-11-14)

> 安卓端支持在应用内用加速源下载更新包并直接拉起系统安装器；下载链路新增包体长度校验，避免半包交给安装器。

- 新增
  - 安卓应用内更新：检查更新后按所选加速源下载 arm64 APK 到应用数据目录，完成后一键拉起系统安装器（FileProvider + ACTION_VIEW）；缺少“安装未知应用”授权时先打开系统设置页，授权后重试即可
  - 关于页在 Android 展示应用内更新入口与流程文案，文案中英同步
- 修复
  - 安卓安装包提示“解析软件包时出现问题。(33) packageInfo is null”：定位为手机侧下载不完整（发布包本身的 zip、签名、对齐与远端哈希均校验通过）；应用内下载对实际字节数与 GitHub 资产 size 比对，半包/截断不落盘
- 优化
  - 更新下载在原有 PK/MZ 魔数校验之外增加长度校验，镜像异常内容双重拦截
  - 安装包资产选取支持 android 平台（正式版 `_arm64-release-signed.apk`、nightly `_arm64.apk`）
- 验证
  - vue-tsc、ESLint、vitest（33 个文件 / 307 项）、pnpm build 通过
  - Android Kotlin 编译（`:app:compileArm64ReleaseKotlin`，含清单与资源合并）通过
  - 未在实体安卓设备实测（本机 adb 无设备）：应用内下载 → 系统安装器链路待真机验证

## 2.1.2 (2026-11-14)

> 修复安卓主题设置页预览窗格样式异常与预览不固定，并让手机/平板按屏幕方向与尺寸自适应上下或左右布局。

- 修复
  - 安卓主题设置：预览窗格样式缺失（外部主题异步扫描未完成时注入了空样式，预览内 SVG 按 300×150 原生尺寸撑开）
  - 安卓主题设置：需要下滑到列表底部才能看到预览——页面改为占满内容区，主题列表独立滚动，预览与底部按钮固定可见
- 优化
  - 主题设置响应式：宽度 ≤640px（手机竖屏）保持上下布局；≥641px（平板/横屏）改为左右布局，左侧 220px 主题列表、右侧预览占满剩余高度；横屏矮屏（高 ≤520px）侧栏放宽到 300px 并恢复导入/指南双列
  - 矮屏（高 ≤720px）预览自动压缩至 200px，为主题列表保留可滚动空间
- 验证
  - vue-tsc、ESLint、Stylelint、vitest（33 个文件 / 305 项）通过
  - 浏览器 Mock（安卓渲染分支）实测 400×870、400×600、1024×768、800×400 四种视口：预览固定可见、底栏贴底、无横向溢出
  - 未在实体安卓设备实测（本机 adb 不可用）

## 2.1.1 (2026-11-10)

> 统一品牌图标接入，修复引导卡片窄屏溢出，并完成前端状态与组合式函数的结构整理。

- 优化
  - NSIS 安装器图标改为品牌图标（此前回退为 NSIS 默认图标）
  - 引导欢迎页图形改为品牌 logo
  - 安卓自适应图标背景改为奶油底色（`#fdf8f4`）并补充圆形图标（roundIcon）
  - ICO 图标补齐 128px 帧（16/24/32/48/64/128/256 七档）；移除未使用的 icon-inactive.ico
  - 自动运行设置改为读取单一真源，设置页与 store 不再维护两份状态
  - 监控页路由 query 变化时同步当前查看的实例，不再残留上一次的目标
- 修复
  - 引导卡片窄屏（含安卓）横向溢出：卡片补 border-box 使宽度约束包含内边距，≤640px 时收窄内边距、功能改单列、底栏允许换行
- 重构
  - 全局 store 按配置、内核、远端、偏好、页面刷新五个领域拆分，对外 API 与持久化行为不变
  - 配置页列表逻辑拆出详情解析与服务管理组合式函数（useConfigDetail / useConfigServices）
  - 三处删除确认弹窗统一由 usePageConfirm 提供
  - 依赖注入移除非空断言，缺少 provider 时抛出明确错误
  - 收窄可确定的 any：Web 配置列表、更新检查 Release、服务安装参数改用具体类型，EasyTierConfig 改类型别名后移除多处断言
- 验证
  - vue-tsc、ESLint、Stylelint、vitest（33 个文件 / 305 项）通过；引导卡片 320–1280px 七档视口 × 四步实测无溢出；浏览器 Mock 实测总览、配置详情与删除确认、设置、数据备份、监控 query 清理与两处服务安装弹窗

## 2.1.0 (2026-11-09)

> 运行态与监控采样下沉常驻服务，新增红白机、Claude 内置主题与快捷菜单；修复更新识别、关于页外链双开与总览跳转。

- 新增
  - 新增 lighttier-runtime 常驻服务：后台按固定周期扫描运行实例、按订阅采样监控并通过事件推送，前端只做投影，页面切换不再各自启动 PowerShell/CLI；监控首屏复用上一份快照，采样失败保留旧数据并退避重试
  - 新增红白机与 Claude 内置主题
  - 快捷菜单新增刷新、检查更新与打开配置目录；检查更新直达设置-关于并自动检查一次
- 优化
  - 配置页与 Web 配置页的服务状态检测改为 TTL 缓存与限流并发，并在跨页面切换时复用检测结果
- 修复
  - 外部主题显示名改为读取主题 CSS 内的 `@theme-label`（如「青瓷」），未声明时回退主题 ID；内置主题仍走界面文案
  - 红白机主题标题字体移除 MS Gothic，避免同一标题混用两套中文字体造成的粗细跳变
  - 总览卡片点击详情/监控时按平台跳转并携带目标配置，不再回退到上次运行配置
  - 关于页外链一次点击打开两个网页
  - 同日夜间构建按版本序号识别更新：`compareVersions` 预发布段按数值比较，夜间脚本支持 `-Build`
- 验证
  - vue-tsc、Stylelint、vitest（29 个文件 / 288 项）通过

## 2.0.1 (2026-11-05)

> 双端视觉一致性收尾：信息文本对比度分层、列表选中与停用态语义统一，安卓底栏对齐桌面，并兼容旧版 Android WebView 的主题色渲染。

- 优化
  - 信息文本按可读性分层：字段名、状态、说明与空态改用次级文本色，文件名、PID、计数、时间戳等重复元信息保持 muted；奶油主题次级色调整为 `#756a5b`，保证卡片与标签底色上仍可读
  - 配置、运行监控、Web 配置三处列表选中态统一为左侧竖条 + 淡强调底色，停用态表面改用中性色，避免与危险色混淆
  - 安卓底栏顺序与文案对齐桌面侧栏：总览 / 运行监控 / 配置 / Web 配置 / 设置
  - 桌面设置弹窗标题下补充副标题
  - 配置页与 Web 配置页空态统一：空列表仅保留空态卡片上的唯一「新建配置」入口；安卓横屏空列表收起详情栏
  - 趋势图延迟刻度仅保留上限与零，缓解左边缘拥挤
- 修复
  - 统一安卓一级页与二级页应用栏背景，消除标题栏与内容区同色
  - 兼容 Android WebView <111 的主题色渲染：改用 `rgb(var(--theme-*-rgb), a)` 与渐变叠层，修复浅色底纹丢失与边框回落为 `currentColor`

## 2.0.0 (2026-11-04)

> 源码结构与 1.x 不兼容（仓库布局、Cargo workspace、构建入口全部重排），功能行为保持连续；1.x 的完整变更记录保留在下方。

- 重构
  - 仓库按 `frontend/`（Vue 前端）、`src-tauri/`（Tauri 壳与命令注册）、`crates/{core,desktop,android}`（Rust 实现）、`android/`、`scripts/` 重组
  - Rust 侧改为 Cargo workspace：`src-tauri` 只保留 `#[tauri::command]` 薄包装，进程、更新安装与进程内内核分别下沉到 `lighttier-core` / `lighttier-desktop` / `lighttier-android`
  - 前端按 `app/features/entities/shared` 切片分层，feature 之间禁止互相引用（ESLint 强制）
- 变更
  - 重构：重写配置读写、服务与路由检测、STUN 抓取等实现，清理旧管理器兼容逻辑与脚手架残留
  - 仓库与发布地址统一为 `BeafJerky/LightTier`；1.x 旧仓库归档保留，历史版本可继续查阅
- 兼容
  - 应用标识（`com.lighttier.app`）、配置格式与 `[lighttier]` 自定义段保持不变，升级后配置与数据目录可直接沿用

## 1.9.2 (2026-10-26)

> 安卓端补齐横屏、平板与折叠屏布局，统一监控与 Web 配置页；新增编辑器剪贴板工具条与稳定版更新通道，修复图标裁切与关于页外链。

- 新增
  - 安卓横屏/宽屏分栏：配置与 Web 配置列表常驻左侧、右侧展示详情；监控单实例仪表盘双栏独立滚动；设置页三组卡片并排并补齐“基础”分组标题
  - 安卓代码编辑页新增全选/复制/粘贴工具条（clipboard-manager 插件）
  - 设置-关于新增“只更新稳定版”开关，默认忽略 nightly 等预发布版本；新增 nightly 打包与发布脚本
- 优化
  - 安卓监控页直接展示当前运行配置的单实例详情；Web 配置列表改为总览式分组行，详情改独立子路由
  - 平板内容限宽、横屏紧凑壳层与折叠屏总览双列；横屏断点统一为 700px，平板总览主卡吸顶
  - 指针交互后不再残留焦点环与悬停态，修复按钮“一直按下”的观感；触屏悬停样式仅在支持悬停的设备生效
  - 内核日志行首 RFC3339 时间戳按本地时区展示，正文与毫秒保持不变
- 修复
  - 安卓自适应图标前景改为 56% 居中绘制，修复图标显示不全
  - 安卓关于页 GitHub 与 EasyTier 链接无法跳转，改由系统浏览器打开并在失败时提示
  - 安卓配置保存失败时展示底层错误并写入控制台；写盘后等待在途加载结束再重读列表，避免新配置在列表中消失
  - 删除 Web 配置后因 history.back 造成的重复提示；表单构建与 TOML 归一化异常不再静默中止
  - 恢复安卓总览页外层卡片背景
- 验证
  - vue-tsc、ESLint、Stylelint、Prettier、cargo fmt、cargo check 通过；19 个测试文件 222 项用例通过；生产构建通过
  - MuMu 12 模拟器（1600×900）实测图标显示与关于页外链打开；浏览器多视口截图回归

## 1.9.1 (2026-10-24)

> 完成全量代码质量审查与稳定性修复，新增主题导入与编写指南下载，Android 端开放 Web 配置管理。

- 新增
  - 主题设置支持导入自定义主题（写入 AppData，桌面与 Android 均可用，优先级高于资源与内置主题），并提供主题编写指南下载
  - Android 底栏与路由开放 Web 配置管理（仅管理配置，启动仍限桌面端）；列表页收敛重复标题并重构工具栏
  - 桌面总览页重构统计卡与配置卡：整卡进入详情、运行中可直达监控、摘要行固定高度防跳动
  - 新增出口路由残留分类、服务启停轮询与日志作用域冲突测试，测试规模增至 19 个文件 218 项
- 优化
  - 内核日志按配置隔离目录，清洗后的重名追加哈希后缀，避免不同配置共用日志目录
  - 服务安装/启停改为状态轮询并逐项校验 NSSM 设置，命令行密码参数脱敏；安装失败不再静默继续
  - 停止全部节点时若有进程未能结束则跳过出口路由清理，避免误删仍在使用中的路由
  - 配置详情、监控、总览与 Web 配置列表增加请求序号、查询超时与失败保留上一份快照
  - 编辑器显式创建与释放 Monaco 模型，只读格式化后恢复只读；移除 ConfigGlobal 冗余 size 注入
  - 仅键盘导航显示焦点环，触摸端不再残留方形焦点框；高级选项开关改行式布局，统一双端间距
- 修复
  - 配置详情日志面板始终提示“暂无可读取的日志文件”（内核写入旧绝对路径日志目录）
  - 出口路由残留误判：精确比对网关与度量，并识别默认路由已恢复的情况
  - 持久化 PID 可能被系统复用导致误杀进程；停止时按配置名重新扫描定位真实进程
  - 冷启动自动运行因持久化 isFirstLoad 失效；主题弹窗“恢复默认”改为仅在应用后生效
  - 删除配置、切换详情、刷新运行态等操作之间的竞态覆盖；日志刷新频率调整后立即生效
  - 备份恢复语言值解析（兼容 JSON 字符串与旧裸值）；打开目录失败时给出明确提示
- 验证
  - vue-tsc、ESLint、Stylelint 通过；19 个测试文件 218 项用例通过；生产构建通过
  - 浏览器桌面与 390×844 触屏模式完成截图回归；系统服务、真实进程、桌面日志读取与 Android 真机行为未实测

## 1.9.0 (2026-10-23)

> 全端 UI 基于 Naive UI 完成二次封装与主题全覆盖，修复控件变形并统一双端视觉；外部主题在 Android 端可用。

- 新增
  - 新增 LtButton / LtInput / LtSelect / LtSwitch / LtTag 封装组件层，页面、弹窗与锁屏统一迁移，规范尺寸、圆角、状态与触摸反馈
  - 主题选择器改为结构化预览，新增当前主题选中标记；Android 主题设置改为独立二级页，支持应用与恢复默认
  - 内置外部主题在构建期内联进前端包，Android 端可直接使用全部 10 套外部主题
- 优化
  - Naive UI 控件覆盖扩展至按钮、输入框、选择器、开关、标签与弹窗，内置及外部主题均按 --theme-\* 令牌渲染
  - 主题切换后重新解析 Naive 派生色，修复部分控件颜色不跟随主题的问题
  - 统一桌面与窄屏下的列表、卡片、设置项、编辑器及底部操作栏间距，收敛各处对齐偏差
- 修复
  - 按钮被 flex 拉伸变形、新增按钮加号不居中、图标与文字错位
  - Android 端主题选择器中看不到外部主题；应用外部主题后重启或从备份恢复外观失效
  - 设置项、语言面板等位置的对齐与留白偏差
- 验证
  - vue-tsc、ESLint 通过，18 个测试文件 208 项用例通过，生产构建通过
  - 浏览器桌面与 390×844 触屏模式完成多轮截图回归；外部主题列表、应用与刷新恢复实测通过，安卓真机需安装后复核

## 1.8.1 (2026-10-23)

> 安卓总览页改为连接优先布局，全端启用新图标，并修复状态栏安全区与多处触控操作细节。

- 新增
  - 安卓总览页重构为连接状态优先：顶部展示当前连接或推荐配置、虚拟 IP、节点数与平均延迟，主按钮直接连接/断开，并可一键进入运行监控
  - 配置切换列表并入总览页，展示运行/停止状态与上次使用标记，点击进入配置详情
  - 设置开关支持整行点击；配置搜索框回车/搜索键自动收起软键盘
- 优化
  - 应用图标全端替换为新版实心几何 L 标识，覆盖 Windows/macOS/Linux/Android/iOS 与 favicon
  - 安卓底栏再次点击当前标签回到列表顶部；底栏、应用栏按钮、监控卡片补齐触摸按压反馈
  - 安卓从后台返回超过 5 秒自动静默刷新运行态；配置列表底部为新增按钮预留空间，监控卡片增加进入详情箭头
  - Toast 在安卓全页面抬高到底栏与编辑器操作栏之上
- 修复
  - 安卓 edge-to-edge 下状态栏/导航栏安全区未传入 WebView，顶部标题被状态栏遮挡；改为从 Decor 根节点读取 insets，并通过 JS 桥与文档启动脚本在整页刷新后立即恢复
  - 直达或刷新后进入二级页时，返回按钮会重复压入历史，系统返回需多次才能退出一级页
- 验证
  - vue-tsc、18 个测试文件 205 项用例通过，生产构建通过
  - 浏览器 390×844 触屏模拟实测标签回顶、直达返回、设置整行点击、搜索收起键盘、Toast 避让底栏与后台恢复刷新；安卓真机交互与状态栏安全区需安装后复核

## 1.8.0 (2026-10-23)

> 安卓端按移动端习惯重构界面结构：应用栏 + 底部导航，设置、配置与监控详情改为独立路由页面。

- 新增
  - Android 底部导航（总览/配置/运行监控/设置）替代侧边抽屉；一级页显示大标题与刷新入口，二级页显示返回按钮与小标题
  - 设置首页改为分组列表（内核/主题/通用/数据/安全/语言/关于），各分类进入全屏子页；语言切换使用底部面板
  - 配置详情与节点监控详情改为独立路由，系统返回键可正常回退；配置列表新增右下角新增按钮
  - 浏览器预览支持 `?platform=android` 覆盖平台判断，便于移动端布局验收
- 优化
  - 底栏选中态背景同时包裹图标与文字
  - 全局按钮文案不再换行；运行监控统计卡片在窄屏改为 2×2；日志工具栏在窄屏上下堆叠
  - 配置编辑器改为全屏页面，编辑区占满剩余高度，底部操作栏固定
- 修复
  - Android 检查更新缺少 HTTP 权限，联网请求被系统拒绝
  - 详情页深链打开时列表尚未加载，误报“配置不存在”
  - 编辑页返回时放弃确认面板与路由返回冲突，可能误关面板或丢失返回记录
- 验证
  - vue-tsc、Stylelint、Prettier、18 个测试文件 205 项用例通过
  - 浏览器 Mock 在 320/360/390/1280 宽度实测布局与按钮溢出；Android 真机行为需安装后验证

## 1.7.11 (2026-10-22)

> 首屏加载屏完整跟随主题色，内核管理支持删除安装包。

- 优化
  - 加载屏背景、标题、加载环颜色改为读取当前主题的实际色值，内置主题与外部主题（`resource/themes/*.css`）均生效
  - 主题应用后持久化调色板，启动脚本在应用打包前恢复，避免首屏先闪默认配色
  - 移除加载屏默认 body 边距造成的白边，标题与 Logo 合并为完整品牌区
- 新增
  - 内核管理：已下载的安装包可删除，删除前二次确认；已安装的内核文件与运行状态不受影响
- 验证
  - vue-tsc、18 个测试文件 205 项用例通过
  - 浏览器 Mock 实测外部主题调色板写入与刷新后加载屏取色；内核删除需在桌面端进一步验证

## 1.7.10 (2026-10-22)

> 卸载清理补上旧版遗留的 `log/` 目录。

- 修复
  - 旧版内核日志默认目录为相对路径 `./log`，会在安装根目录留下 `log/`；当前版本已改用 `resource/logs/` 下的绝对路径，该目录不再使用
  - 卸载钩子在勾选“删除应用数据”时一并清理 `$INSTDIR\log`
- 验证
  - 生成 NSIS 脚本确认卸载宏已包含该目录；残留空目录已手动删除

## 1.7.9 (2026-10-22)

> 修复卸载时勾选“删除应用数据”后仍残留配置、日志与内核的问题。

- 修复
  - NSIS 卸载器只删除安装时写入的文件，运行期生成的 `config/`、`logs/`、`resource/core/` 会留在安装目录
  - 新增卸载钩子：勾选“删除应用数据”时一并删除上述运行数据；更新流程跳过，避免升级丢失配置
- 验证
  - 生成 NSIS 脚本确认钩子已插入卸载段；实际清理效果需安装后卸载验证

## 1.7.8 (2026-10-22)

> 精简内核相关文案，移除“内核不再内置”一类说明。

- 文案
  - 引导屏内核获取说明直接描述一键安装与设置页入口，不再强调安装包是否内置
  - 设置页内核下载说明改为直接提示选择版本下载与安装前置操作
- 验证
  - vue-tsc、ESLint、Prettier 通过

## 1.7.7 (2026-10-22)

> 引导屏支持一键安装内核，并修正未安装时误报“内核已就绪”的问题。

- 修复
  - 完成页的内核状态只以 Tauri 桌面真实探测结果为准，浏览器预览不再因 Mock 版本误报“内核已就绪”
- 引导屏
  - 第 3 步新增“一键安装内核”：桌面端自动测速并选用最快加速源，下载并安装默认内核版本，下载进度与安装状态就地展示，失败可直接重试
  - 已检测到内核时，第 3 步直接展示“内核已就绪”与当前版本；浏览器预览提示前往桌面应用安装
  - 安装成功后完成页状态实时更新，并恢复自动运行循环的停止标记，可直接启动实例
- 验证
  - vue-tsc、18 个测试文件 205 项用例、ESLint、Stylelint、Prettier 通过
  - 浏览器 Mock 实测第 3/4 步状态、浏览器提示及安装区排版；真实下载与解压安装需在 Tauri 桌面环境验证

## 1.7.6 (2026-10-22)

> 修复弹窗内点击开关时的异常滚动，并校正引导屏中与实际功能不符的文案。

- 修复
  - 新建/编辑配置、主题、备份恢复、设置与 Web 配置弹窗中的开关与单选项：隐藏输入元素不再撑大弹窗滚动区域，点击时不再突然滚动
  - 日志查看器的自动滚动开关同步修复同类定位问题
- 引导屏
  - 去掉不存在的“网络拓扑”描述，运行监控改为节点状态、流量与延迟；组网配置补充模板
  - Web 配置改为“管理远程配置服务器连接”，与实际 config-server 客户端定位一致
  - Android 不再展示 Web 配置与 Windows 服务功能卡，改为主题外观、锁屏保护；完成页不再提示下载或更换内核
- 验证
  - vue-tsc、ESLint、Prettier 通过
  - 浏览器 Mock 实测弹窗滚动修复，以及引导屏中英文文案与布局

## 1.7.5 (2026-10-22)

> 配置编辑改为表单模式优先，应用模板更实用且不再覆盖已填内容；内核版本选择器统一为主题化下拉。

- 配置编辑
  - 新增/编辑配置默认以表单模式打开，每次打开按传入 TOML 重新解析，避免沿用上次残留值；TOML 解析失败时回退代码模式并提示
  - 表单模式下导入 TOML 会同步重解析，避免保存时用旧表单值覆盖导入内容
- 配置模板
  - 服务器模板改为 `dhcp = true`（原预设无静态 IP 不可用），客户端模板自动获取虚拟 IP；两者开启低延迟与多线程，并补充用途说明
  - 模板选择器改为与设置页一致的带说明主题化下拉，支持方向键/Home/End/Esc 与移动端自适应
  - 应用模板改为增量更新：只替换模板接管字段，保留已填写的 hostname、网络身份、Peer 等
- 设置
  - 内核版本选择器由原生 `<select>` 改为主题下拉，渠道、已下载、已安装标记保持可见
- 验证
  - vue-tsc、18 个测试文件 205 项用例、ESLint、Stylelint、Prettier 通过
  - 浏览器 Mock 实测表单模式、三种模板的应用与保留行为、键盘操作及 390px 移动端布局，并完成端到端保存验证

## 1.7.4 (2026-10-22)

> 品牌标识统一与侧边栏精简：对齐应用 logo，移除无意义的伪用户卡片，并修复主题弹窗按钮间距。

- 品牌统一
  - 侧边栏左上角占位 “ET” 与设置「关于」的字母色块统一替换为应用 logo（`public/logo.png`），与启动画面、桌面图标一致
- 侧边栏
  - 移除底部无实际功能的伪用户卡片，语言、主题、设置合并为一行图标入口
  - 删除不再使用的 `managerLabel` i18n 文案与对应自适应字号选择器
- 修复
  - 主题弹窗底部「取消 / 应用主题」按钮补回间距（Naive UI 不会自动为相邻按钮加左间距）
- 验证
  - vue-tsc、ESLint、Stylelint、Prettier 通过
  - 浏览器 Mock 实测侧边栏、设置「关于」与主题弹窗布局

## 1.7.3 (2026-10-22)

> 仓库整理与代码质量清理：归档历史文档、移除冗余资源，统一 Rust 排版并清零 clippy 告警。

- 文档
  - 将 `docs/` 与 `fnPack/` 并入文档中心 `doc/`：UI 审查报告与修复规划归档到 `doc/archive/ui-review-v1.5.0/`，`bind_device` 根因报告与 fnOS fpk 调研归档到 `doc/archive/`，v2.7.0 全字段 TOML 示例移到 `doc/design/`
  - 移除 18 张历史截图（约 1.1MB），归档报告中的图片改为文字说明
  - README 技术栈更新为 Naive UI、构建命令改为 `pnpm build`、移除已下线的快照导出说明，并补充文档入口
  - README 与 `package.json` 的 Node.js 要求同步为 Vite 7 的 `^20.19.0 || >=22.12.0`
- 清理
  - 删除无引用的 `src-tauri/icons/icon.rgba`（约 1MB）
- Rust
  - 清理 3 个 clippy 告警（`is_ok`、多余 `return`、无意义 `let _`）
  - 对 `src-tauri/src` 执行 rustfmt，统一代码排版
- 验证
  - vue-tsc、18 个测试文件 205 项用例、ESLint、Stylelint、Prettier 通过
  - `cargo clippy --all-targets` 0 告警，`cargo fmt --check` 通过

## 1.7.2 (2026-10-22)

> 修复 Web 配置运行态首帧闪变与 Windows 任务栏窗口标题回退。

- Web 配置
  - 首帧丢弃持久化运行态，进程与服务扫描完成前统一显示“检测中”，不再先显示“运行中”再跳回真实状态
  - 并发加载共享同一任务，修复加载与运行态扫描的竞态；扫描后清理过期 PID，选中项重新绑定新列表对象
  - 检测未完成时禁用启停与删除，服务状态未判定前不再误显示“未安装”
  - 浏览器 Mock 补齐 Web 进程启动参数匹配与停止逻辑
- Windows 窗口
  - 移除平台覆盖配置中的 `app.windows`：平台配置按 JSON Merge Patch 合并，数组整体替换会丢失基础窗口配置
  - 修复任务栏悬停预览标题回退为“Tauri App”，同时恢复 1000×650、minWidth 900/minHeight 600、`visible:false` 等窗口设置
- 验证
  - vue-tsc、18 个测试文件 205 项用例、ESLint 通过，浏览器 Mock 实测状态流转
  - 重新编译 dev 实例实测窗口标题为 LightTier

## 1.7.1 (2026-10-22)

> 趋势图与动效优化：固定点距右对齐、精简快照入口，并统一全应用过渡节奏。

- 趋势图
  - 横轴固定点距并右对齐，采样不足时数据只占右侧；容量随容器宽度回写，画不出的历史点不再保留
  - 时间刻度跟随真实采样点，点数过少时隐藏首/中刻度；移除快照导出入口
  - 整理趋势标题与指标行层级，与监控页其他区块保持一致
- 动效
  - 统一 150/200/280ms 三档时长与 ease-out/ease-in 曲线，新增按属性拆分的过渡令牌
  - 全项目替换 `transition: all`，移除未使用的 animate.css；修复弹窗内容瞬移
  - 语言下拉、Toast、FAB 菜单、引导页改用统一过渡
  - 配置列表启停排序、搜索过滤与删除使用 Vue TransitionGroup FLIP 过渡
- 验证
  - vue-tsc、18 个测试文件 205 项用例、stylelint、Prettier 与生产构建通过

## 1.5.0 (2026-10-21)

> 主题系统增强：外部主题支持中文显示名，并新增六套国风与现代配色。

- 主题显示名
  - 外部主题可通过 CSS 顶部的 `/* @theme-label: 中文名 */` 元数据声明显示名，未声明或为空时回退文件名
  - 文件名继续作为稳定 ID，保持 ASCII 白名单校验，不参与显示名拼接；标签仅用于界面展示
  - 新增丹青水墨、黛山、青瓷、茶烟、雾灰、极昼六套主题，原有四套外部主题补齐中文标签
- 文档
  - 更新 `THEME_GUIDE.md`：主题 ID 与显示名规则、对比度建议、模板示例
  - 新增 EasyTier v2.7.0 全字段示例配置与 `bind_device` 连接超时问题报告
- 测试
  - 新增主题显示名提取、空值回退与超长截断单测，单测增至 133 例

## 1.4.0 (2026-10-21)

> 配置表单高级开关全量化：补齐内核布尔 flags，并将当前内核不支持的存量配置项集中到只读“当前内核未兼容”栏。

- 高级开关
  - 高级选项扩充为 31 个布尔 flags，新增 `bind_device`（仅使用物理网卡）、加密、IPv6、延迟优先、多线程、打洞/中继/代理等开关
  - 开关按内核默认值显示（`bind_device`、`enable_encryption`、`enable_ipv6`、`multi_thread` 默认开启），切回默认值时不落盘冗余键
  - 按已安装内核版本过滤开关；非布尔 flags（MTU、协议、端口等）仍由“自定义 Flags”编辑
- 版本兼容
  - 配置文件中有、但当前内核不支持/已移除的 flags 与顶层字段，统一在表单末尾“当前内核未兼容”栏只读展示，默认收起
  - 这些配置项在表单保存时最后原样写回，清洗后再次补写，确保编辑过程不修改其值；`rpc_portal` 例外，仍由桌面端转 CLI 参数
- 测试
  - 新增未兼容配置项收集、锁定写回与 flags 归属测试，单测增至 130 例

## 1.3.0 (2026-10-20)

> 内核包管理优化：修复加速源测速与镜像地址，安装前清理旧内核文件，保留各版本安装包并展示下载状态。

- 加速源
  - 测速改用 Tauri plugin-http（与下载同链路），绕过 WebView CORS 预检；单源超时由 3s 调整为 8s
  - 探测目标改为所选版本的真实内核压缩包，不再请求镜像首页
  - 修复镜像下载地址遗漏 GitHub 仓库路径的问题（镜像前缀需拼接完整 GitHub URL）
  - 移除实测失效的镜像源（gh.monlor.com / down.npee.cn / ghproxy.1888866.xyz）
- 内核安装
  - 安装前保留 `resource/core` 下各版本 `.zip`，清理旧可执行文件、DLL 与下载临时文件，避免跨版本残留
  - 先完成压缩包读取与安全校验再清理旧文件；压缩包缺失、损坏或含非法条目时不会破坏现有内核
  - 安装后保留内核压缩包，设置页展示各版本“已下载”状态；未下载时禁用安装
  - 任一条目写入失败即判定安装失败，避免出现新旧版本混合运行
- 测试
  - 新增镜像 URL 拼接与内核目录清理规则测试，单测增至 124 例

## 1.2.0 (2026-10-20)

> 内核版本适配发布：配置表单、校验与服务管理按已安装内核版本切换，并修复安装包资源缺失与严格 CSP 下的内核下载问题。

- 内核版本适配
  - 固定可下载版本：v2.4.5 / v2.5.0 / v2.6.4（内置）/ v2.7.0（预发布），标注渠道与内置/已安装状态
  - 新建配置隐藏低版本不支持的字段；存量配置保留字段并给出引入版本、已移除字段与未知 flags 警告
  - 按版本校验 flags、secure_mode、VPN portal 结构；v2.7.0 的未知 flags 键与缺失必填项阻断启动
  - 内核服务安装/启停/卸载按版本切换官方 CLI 参数；rpc_portal 由桌面端转为 `--rpc-portal`
  - 切换内核版本前停止全部实例与服务并清理运行态，安装完成后重新探测版本
- 配置兼容
  - LightTier 私有退出路由标记迁移到 `[lighttier]` 表，兼容读取旧标记并在校验前自动回写
  - 修复 network_name 为空时写出空 `[network_identity]` 表导致内核解析失败
- 构建与修复
  - 恢复 `resource/core` 与 `resource/themes` 的显式打包，修复 1.1.x 安装包缺失内置内核与外部主题
  - 内核压缩包文件名改为纯字符串拼接，修复严格 CSP 拦截 lodash.template 导致下载/安装内核失效
  - 首屏加载样式改为外部样式表，避免内联 style 使 CSP 的 `unsafe-inline` 失效并波及 Monaco
  - 单测增至 117 例

## 1.1.1 (2026-10-20)

> 综合审查修复发布：安全边界收口、日志与命令链路修复、平台兼容与交互优化，无新增用户功能。

- 安全
  - 启用严格 CSP（禁内联/远程脚本），关闭 `withGlobalTauri` 并清理 `window.__TAURI__` 直用
  - fs 权限由全盘读写收窄到 resource/app 域；移除 wmic，补 whoami；新增 fs:allow-rename
  - `run_cli` / `run_command` 增加 Rust 侧白名单（仅 resource/core 下的内核与 CLI）
  - 锁屏密码改为加盐 SHA-256（`sha256$salt$hash`），启动时自动迁移旧明文
  - 下载增加协议/大小/PK 魔数校验与临时文件原子替换；解压增加路径穿越防护、容量门限与 Unix 可执行位
- 功能与可靠性
  - 内核日志统一到 `<resource>/logs` 绝对路径，日志查看、清理与出口路由恢复可用
  - `executeCmd` 以退出码为唯一成功判据；修复 Windows 单条进程结果与 Unix `ps` 文本解析
  - 配置编辑修复表单切代码模式丢失改动；密文字段掩码显示与显隐切换
  - 网卡过滤 `et*` → `et_*`，不再误排 Ethernet；Web 配置按 `--config-server` 精确匹配
  - 启动编排收敛单入口，删除不可达的 autorun 与误接线；内核安装前增加停止节点确认
  - 内置内核支持 Unix 可执行位回填；CreamDialog 增加焦点陷阱与焦点还原
- Android 与工程
  - VpnService 补前台服务与常驻通知，空 Intent 重建不再创建默认 TUN；清单补 allowBackup=false
  - gradle.properties 移除入库 JDK 路径，改由 JAVA_HOME 或用户级配置提供
  - 单测由 7 例扩充至 62 例（新增 coreLog / configForm / shell / file / lock / sys 六组）

## 1.1.0 (2026-10-09)

> 工程质量发布：集中清理历史“打补丁”式配置、恢复类型严格性、收敛权限，无新增用户功能。

- 构建与配置
  - vite.config.ts 移除 `defineModel`（Vue 3.5 默认开启）、`undefined` 占位插件、冗余 `resolve.extensions` 与无用 `/api` proxy、`hmr.overlay`
  - `.env.*` 删除未使用变量（`VITE_API_BASE_PATH` / `VITE_USE_MOCK` / `VITE_USE_ONLINE_ICON` / `VITE_HIDE_GLOBAL_SETTING`），标题统一为 LightTier
  - package.json 移除未使用依赖（`@element-plus/icons-vue`、`mitt`、`rollup`、`vite-plugin-eslint` 等）与重复脚本
  - eslint 扁平配置将 `ignores` 拆为独立全局段（修复忽略未全局生效），禁用规则补 TODO 说明
  - 启用 Cargo `[profile.release]`（`lto` / `codegen-units=1` / `opt-level=s` / `strip`），减小体积并优化产物
- 类型与代码质量
  - tsconfig 恢复 `noImplicitAny` / `strictFunctionTypes`，补全 store / utils / plugins 显式类型标注
  - `types/*.d.ts` 移除 `declare global` 内冗余 `declare`、补 `export {}` 保持模块身份、裁剪未使用全局类型
  - 删除 elementPlus 插件注释死代码（101 行）；`lib.rs` 提取公共 `log_format` 并将 `println!` 改为 `log` 宏
- 安全
  - 移除 `src/constants/easytier.ts` 中硬编码的 `COOKIE_VALUE` 密钥
  - 收敛 Tauri capabilities：移除 `fs:read-all` / `fs:write-all` / `shell:allow-execute` / `shell:allow-spawn` 等过宽权限与未使用命令白名单，删除冗余 `desktop.json`
- 工程脚本与插件
  - 新增 `src-tauri/android-env.ps1` 集中 Android 构建环境，`lt-android-*.ps1` 改为引用去重
  - vpnservice 插件移除 `ping` / `registerListener` 脚手架示例（重命名为 `register_listener`），统一 pnpm 与 `@tauri-apps/api` 版本

## 1.0.0 (2026-08-26)

- 全新仓库与全新提交历史，保留新版控制台全部功能
  - 移除老版控制台全部代码（旧视图 / 旧布局 / 旧组件 / axios 等），不再与老版项目产生任何构建期或运行时依赖
  - 保留全部新版功能：配置管理、运行监控、Web 配置、服务安装、退出路由、内核下载、主题系统、多语言、托盘、锁屏
  - 品牌化：产品名 LightTier、全新应用图标、`com.lighttier.app` 标识符
  - 精简 store（app.ts 从 349 行减至 104 行）、依赖瘦身、locales 裁剪（仅保留 `new*` 键）
