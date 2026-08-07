// lib/useAuth.ts
import { useRouter } from 'next/navigation'
import { useEffect } from 'react'
import { getAuthSession } from '@/lib/authStorage'

export function useAuthGuard() {
  const router = useRouter()

  useEffect(() => {
    const pubkey = getAuthSession()?.publicKey
    if (!pubkey) {
      router.push('/auth/login')
    }
  }, [router])
}
