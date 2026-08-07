const MAX_RELAY_MESSAGE_BYTES = 1_000_000
const DEFAULT_RELAY_URL = 'wss://relay.mostro.network'

export function getRelayUrl(): string | null {
  const configured = process.env.NEXT_PUBLIC_RELAY_URL?.split(',')[0]?.trim() || DEFAULT_RELAY_URL

  try {
    const url = new URL(configured)
    const secure = url.protocol === 'wss:'
    const localDevelopment =
      process.env.NODE_ENV !== 'production' &&
      url.protocol === 'ws:' &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)

    if ((!secure && !localDevelopment) || url.username || url.password || url.hash) return null
    return url.toString()
  } catch {
    return null
  }
}

export function parseRelayMessage(data: unknown): unknown[] | null {
  if (typeof data !== 'string' || data.length > MAX_RELAY_MESSAGE_BYTES) return null

  try {
    const parsed: unknown = JSON.parse(data)
    return Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}
