/**
 * 网络密钥生成
 *
 * 24 字节随机数转 base64url（约 32 字符），用于服务器/引导模式一键生成共享密钥。
 * 客户端通过复制粘贴获取，不需要人工记忆。
 */
export const generateNetworkSecret = (): string => {
  const bytes = new Uint8Array(24)
  crypto.getRandomValues(bytes)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
