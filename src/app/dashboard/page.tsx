'use client'
import { useAuthGuard } from '@/lib/useAuth'
import Header from '@/components/header'

export default function Dashboard() {
  useAuthGuard()

  return (
    <>
        <div className="min-h-screen bg-[#101010] px-4 pb-8 pt-24 font-mono text-white sm:px-6">
            <Header/>
            <p className="mx-auto w-full max-w-4xl">Welcome to your dashboard</p>
        </div>
    </>
  )
}
