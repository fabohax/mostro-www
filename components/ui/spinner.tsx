import { LoaderCircle } from 'lucide-react'
import { cn } from '@/lib/utils'

interface SpinnerProps {
  className?: string
  label?: string
}

export function Spinner({ className, label = 'Loading' }: SpinnerProps) {
  return (
    <span className="inline-flex items-center justify-center" role="status" aria-label={label}>
      <LoaderCircle className={cn('size-5 animate-spin text-lime-400', className)} aria-hidden="true" />
      <span className="sr-only">{label}</span>
    </span>
  )
}

export function LoadingScreen({ label = 'Loading app' }: { label?: string }) {
  return (
    <div className="fixed inset-0 z-50 flex min-h-screen items-center justify-center bg-[#151515] text-white">
      <div className="flex flex-col items-center gap-3 font-mono">
        <Spinner className="size-10" label={label} />
        <p className="text-sm text-neutral-400">{label}…</p>
      </div>
    </div>
  )
}
