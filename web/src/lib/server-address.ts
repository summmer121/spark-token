/** 复制连接信息 / CC Switch 共用的服务地址解析。 */
export function getServerAddress(): string {
  const origin = window.location.origin
  let configured = ''
  try {
    const raw = localStorage.getItem('status')
    if (raw) {
      const status = JSON.parse(raw)
      if (typeof status.server_address === 'string') {
        // 兼容被包了一层的写法，比如 @url:`http://localhost:3000`
        const match = status.server_address.match(/`([^`]+)`/)
        configured = (match ? match[1] : status.server_address).trim()
      }
    }
  } catch {
    /* empty */
  }
  if (!configured) return origin
  if (/^https?:\/\/(localhost|127\.0\.0\.1)([:/]|$)/i.test(configured)) return origin
  return configured.replace(/\/+$/, '')
}
