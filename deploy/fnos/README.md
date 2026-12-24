# fnOS 应用包（fpk）

用 `fnpack` 把 `lighttier-agent` 打包为飞牛 NAS 的应用包。运行时只有容器：fpk 负责元数据、生命周期钩子与持久化目录，镜像本身与 `deploy/docker` 相同。

## 目录结构

```
deploy/fnos/
├── build.ps1                 # 构建 + 解包自检，产物在 out/
├── fnpack-run.ps1            # 共享 fnpack 调用（1.2.3/1.3.3/1.3.4、签名、WSL 回退）
├── changelog.json            # 每个 fpk 版本的更新说明（build.ps1 注入 manifest）
├── make-icon.ps1             # 从 src-tauri/icons/icon.png 生成 64/256 图标
└── lighttier/
    ├── manifest              # appname/version/port 等元数据
    ├── ICON.PNG, ICON_256.PNG
    ├── app/
    │   ├── docker/docker-compose.yaml
    │   └── ui/config         # 统一网关入口（iframe，/app/lighttier/）
    ├── cmd/                  # common.sh + 9 个生命周期脚本
    ├── config/{privilege,resource}
    └── wizard/{install,config,uninstall}
```

## 构建

前置：`fnpack`（[官方下载](https://developer.fnnas.com/docs/cli/fnpack/)）、Docker、PowerShell 5.1+。默认用 1.3.4，`-FnpackVersion 1.3.3` / `1.2.3` 可回退旧版；`-Fnpack <path>` 或环境变量 `FNPACK` 可指定二进制。Windows 版 fnpack 没有 `.exe` 后缀；1.3.3 在本机打包时会报 `Access is denied`，1.3.4 已修复。脚本统一经由 `fnpack-run.ps1` 调用：先试 Windows，旧版本仍失败时自动改用 WSL 里的 Linux 版（`-Runner Windows` / `-Runner Wsl` 可强制）。

```powershell
cd source\deploy\fnos
powershell -ExecutionPolicy Bypass -File .\make-icon.ps1   # 图标变更后执行
powershell -ExecutionPolicy Bypass -File .\build.ps1       # 默认按 1.3.4 构建
```

### 签名（商店提交必需）

fnOS 商店要求用 fnpack 1.3.x 签名的包。到 [开发者证书页](https://developer.fnnas.com/) 上传 CSR 并下载签发的证书后：

```powershell
powershell -ExecutionPolicy Bypass -File .\build.ps1 -Key ..\..\..\keys\developer.key -Cert ..\..\..\keys\developer.crt
```

- 也可以先把证书导入 fnpack（`fnpack cert import -key developer.key -crt developer.crt`），之后不带参数直接 build 即自动签名；`fnpack cert status` 可查看当前证书。
- `-NoSign` 只用于本地调试，产物不能提交商店；1.2.3 不支持签名，只能用 `-NoSign` 流程。
- 签名成功的包会含 `META-INF/signature.json`、`checksums.json`、`developer.crt`，`build.ps1` 解包自检会自动断言，输出行标注 `signed=True`。
- `developer.key` 绝不入库、不出现在日志或构建产物中，仅上传 `developer.csr`。

- 版本号唯一来源是 `source/package.json`；脚本把版本写入 `manifest.version` 与 compose 的镜像标签，两者不一致直接报错。发版时同步把 `crates/agent/Cargo.toml`（及其 `Cargo.lock`）的版本改成同一值，`lighttier-agent version` 才会与镜像标签一致。
- 镜像默认引用官方 `ghcr.io/beafjerky/lighttier-agent:<version>`。国内 NAS 直连 `ghcr.io` 常 TLS 握手超时，可用 `-Image ghcr.1ms.run/beafjerky/lighttier-agent:<version>`（或 `ghcr.nju.edu.cn` 等其他源）重新打包；`-Fnpack <path>` 或环境变量 `FNPACK` 可指定 fnpack。
- `changelog.json` 按 fpk 版本维护更新说明，`build.ps1` 会把它写入 `manifest.changelog` 并在解包自检时校验；缺少当前版本条目会直接构建失败。不要复用跨平台 CHANGELOG 的条目，避免把 Android/桌面内容带进 fnOS 商店。
- 产物：`out/lighttier_<version>_x86.fpk`。构建完成后会解包并断言 checksum、三处端口、JSON 合法性、TUN 回退行、setup 入口与图标尺寸，签名包另断言 `META-INF/`；任一不一致即失败。

### 商店发布

- 已上架飞牛官方应用商店，在「应用中心」搜索 **LightTier** 安装（包名 `lighttier`）；新版本经[开发者中心](https://developer.fnnas.com/)提交审核后随商店推送。
- 商店只发布稳定版；nightly 与内测包走 Releases + 「应用中心 → 手动安装」，不提交商店。
- 提交前确认：签名包（构建输出 `signed=True`）、`changelog.json` 含当前版本条目、`manifest.version` 与镜像标签一致。

## 安装与初始化

已在商店上架：在「应用中心」搜索 LightTier 安装，后续版本随应用中心升级。开发、内测或需要指定版本时，从 Releases 下载 fpk 后在「应用中心 → 手动安装」选择该文件；两种安装方式内容一致，均要求 fnOS ≥ 1.1.3100。

终端里执行 `docker` 命令需要 `sudo`，首次会要求输入当前管理员账号的密码（或直接用 root 终端）。这只影响你手动排障：应用自身的安装、启动、停止由生命周期脚本以 `lighttier` 用户完成（已在 `docker` 组），不需要任何密码。

- 向导里填写的管理员密码至少 10 位。填写后安装过程会拉取镜像并用一次性容器执行 `lighttier-agent setup`，装好即可用该密码登录 `http://<NAS>:17800`。
- 留空则跳过自动初始化，首次打开时按页面提示完成设置。初始化令牌可在设备终端执行：

  ```bash
  sudo docker exec lighttier lighttier-agent print-setup-token
  ```

- 密码只在安装脚本内经 stdin 传给容器，不写入磁盘、不出现在命令行参数或日志中。
- 忘记密码：

  ```bash
  sudo docker exec -it lighttier lighttier-agent reset-password
  ```

## 访问入口

- 桌面与应用设置里只注册统一网关入口（`/app/lighttier/`，走 fnOS 登录态，兼容 FN Connect / HTTPS 域名）。
- 商店包名（`manifest.appname`）为 `lighttier`，启动项 ID 为 `lighttier.Gateway`；网关访问前缀保持 `/app/lighttier/`。
- 直连 `http://<NAS>:17800` 仍然可用（手工访问、反代、排障），但不再单独注册为桌面图标或设置条目。
- 统一网关要求 fnOS ≥ 1.1.3100（见 `manifest` 的 `os_min_version`），低于该版本的 fnOS 无法安装本包。

## 升级 / 配置 / 卸载

- 升级：商店版在「应用中心」升级；手动安装包直接安装新 fpk 覆盖。两种情况 `${TRIM_PKGVAR}/data` 都原样保留，不会重做初始化；TUN 模式与日志设置会重新套用。
- 配置：应用中心「设置」可改日志级别（info/debug/warn/error）与内核加速前缀（需 `http(s)://`，留空使用官方源），保存后需重启应用生效。
- 卸载：默认保留数据目录；勾选删除后清理 `${TRIM_PKGVAR}/data`，并尝试移除已空的 `${TRIM_PKGVAR}`。注意：fnOS 的 `@appdata` 属于 root，包用户通常无权删除其下的空壳目录，因此空壳会保留——这是平台行为，不包含任何应用数据。
- 重新安装会清空数据：实测 fnOS 1.2.1011 中，卸载时保留的数据在再次安装同 `appname` 的包时会被应用中心清空（2026-12-02）。升级不受影响；需要跨重装保留请先备份 `${TRIM_PKGVAR}/data`（如 `/vol1/@appdata/lighttier/data`）。

## 故障排查

- **镜像拉取失败**：镜像默认从 `ghcr.io` 拉取；国内网络超时可用 `-Image ghcr.1ms.run/beafjerky/lighttier-agent:<version>` 重新打包（或 `ghcr.nju.edu.cn` 等其他源），或在 NAS 上先 `sudo docker pull` 任一可达源后 `sudo docker tag <拉到的镜像> ghcr.io/beafjerky/lighttier-agent:<version>` 再装。向导里的内核加速前缀只影响内核二进制下载，不影响镜像拉取。
- **容器起不来（`devices` 相关）**：宿主机没有 `/dev/net/tun` 时，安装脚本应把 compose 中 `devices` 与 `cap_add` 两行改为 `[]`。若手工改过 compose 导致设备行残留，重新安装或在应用目录把两行改成 `[]`。
- **无 TUN 的宿主机**：容器可以启动，但实例需在配置里关闭 TUN 才能组网。
- **开机后应用中心显示「启用」但 Docker 容器实际在运行**：fnOS 应用中心可能在 `docker.service` 就绪前尝试启动 Docker 应用并记为失败（例如 `trim_app_center` 先于 Docker 就绪），属于平台开机启动时序竞态，并非容器崩溃；compose 的 `restart: unless-stopped` 通常已把容器拉起。在应用中心点一次「启用」即可同步状态，无需重建容器。参考 issue #5 的 2026-12-16 日志时间线。
- **容器反复重启、日志只有 `Permission denied`**：`${TRIM_PKGVAR}/data` 属主是包用户，容器 root 在 `cap_drop: ALL` 下写不进去。compose 的 `cap_add` 必须保留 `DAC_OVERRIDE`，不要删。
- **安装时报 `permission denied ... /var/run/docker.sock`**：生命周期脚本以包用户（`config/privilege` 的 `run-as: package`）运行，靠 `join-groups: ["docker"]` 获得 socket 访问。设备上的 socket 必须是 `root:docker` 且 `docker` 组存在（`ls -l /var/run/docker.sock`、`getent group docker`）；组名不同时改 `config/privilege` 后重新打包，否则填了管理员密码的安装会失败，`cmd/main status` 也会始终判定为未运行。
- **卸载勾选“删除数据”后仍有残留**：容器内 agent 以 root 写入 `/data`，宿主机上这些文件属 root。安装/升级时会给数据目录设默认 ACL（包用户 rwx），并把旧版本留下的 root 属主文件收回给包用户，因此卸载时 `rm -rf` 不依赖镜像或应用目录（应用中心会在回调前先删掉它们）。若设备文件系统不支持 ACL 且未升级过，钩子会在日志提示手动清理路径。
- **端口占用**：Web 端口固定 17800（manifest、ui/config、compose 三处必须一致）；被占用时应用无法访问。
- **容器内 TUN 实际通网未做真机验证**：安装后请在 fnOS 上单独验证一次实例能否建立连接。
- 日志：应用日志写入安装日志与 `sudo docker logs lighttier`。终端登录的管理员账号不在 docker 组，docker 命令需要 `sudo`（首次输入当前账号密码，见“安装与初始化”）；应用自身的生命周期脚本以 `lighttier` 用户运行（已在 `docker` 组），不受影响。
