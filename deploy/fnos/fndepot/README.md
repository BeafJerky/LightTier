# FnDepot 外部源（第三方商店）

`fnpack.json` 是 FnDepot 外部应用源 V2 索引，客户端需 > 0.0.7。添加方式：在 FnDepot 中填 JSON 直链

```
https://raw.githubusercontent.com/BeafJerky/LightTier/main/deploy/fnos/fndepot/fnpack.json
```

或 GitHub 仓库地址 `https://github.com/BeafJerky/LightTier`（要求仓库根目录有 `fnpack.json`，本仓不满足，因此用直链）。

## 每个版本更新

1. 按 `deploy/fnos` 的流程构建并发布 GitHub Release（资产名 `lighttier_<version>_x86.fpk`）。
2. 取实际资产的字节数与 SHA256：

   ```bash
   sha256sum lighttier_<version>_x86.fpk
   stat -c '%s' lighttier_<version>_x86.fpk
   ```

3. 在 `releases` 下新增版本节点，填 `download_url`、`sha256`、`size`、`changelog`、`updated_at`；同步 `changelog.json` 供 fpk manifest 使用。
4. 用 `jq empty fnpack.json` 验 JSON，并确认 `appname`（`lighttier`）、manifest 的 `version`/`platform` 与条目一致。

## 约束

- `schema_version` 必须是字符串 `"2"`；`categories` 只能取固定九类，`platform` 只能取 `all/x86/arm`。
- 同一“版本号 + 架构”的 fpk 不可变；内容变化必须发新版本或新地址。
- `sha256` 存在时客户端强制校验；`size` 单位为字节。
- 预览图位于 `previews/`，已在 `fnpack.json` 的 `preview_urls` 中引用；更新截图时保持文件名不变，或同步改 JSON。
- 当前 `2.18.2` 条目指向 GitHub Release 资产（安装时拉加速站镜像）；仓库默认镜像已改为 `ghcr.io`，下一个 fpk 版本发布后按同样格式追加条目即可。
