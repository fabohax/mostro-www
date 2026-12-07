export interface AuthSession {
  publicKey: string
  npub: string
}

const AUTH_SESSION_KEY = 'mostro-auth-session'

export function saveAuthSession(session: AuthSession): void {
  sessionStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session))
}

export function getAuthSession(): AuthSession | null {
  clearLegacySecrets()
  const stored = sessionStorage.getItem(AUTH_SESSION_KEY)
  if (!stored) return null

  try {
    const session: unknown = JSON.parse(stored)
    if (
      typeof session === 'object' &&
      session !== null &&
      !('privateKey' in session) &&
      typeof (session as AuthSession).publicKey === 'string' &&
      /^[0-9a-f]{64}$/i.test((session as AuthSession).publicKey) &&
      typeof (session as AuthSession).npub === 'string'
    ) {
      return session as AuthSession
    }
  } catch {
    // Corrupt browser state must not be treated as an authenticated session.
  }

  clearAuthSession()
  return null
}

export function clearAuthSession(): void {
  sessionStorage.removeItem(AUTH_SESSION_KEY)
  localStorage.removeItem(AUTH_SESSION_KEY)
  clearLegacySecrets()
}

function clearLegacySecrets(): void {
  // Remove secrets written by older releases.
  for (const key of ['nostr-mnemonic', 'nostr-privkey', 'nostr-pubkey', 'nostr-npub']) {
    localStorage.removeItem(key)
    sessionStorage.removeItem(key)
  }
}
