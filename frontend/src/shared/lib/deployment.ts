/**
 * 部署环境判定（前端可见信号）。
 *
 * fnOS 应用中心安装后只通过官方统一网关访问，路径固定为 `/app/lighttier/`；
 * 通用 Docker/自建反代通常挂在根路径或 `/lighttier/`，不会命中该前缀。
 */
export const isFnosGatewayPath = (pathname: string): boolean =>
  /^\/app\/lighttier(?:\/|$)/.test(pathname)
