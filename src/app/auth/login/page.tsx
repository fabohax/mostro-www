import LoginForm from '@/components/login-form'

export default function Login() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-black text-white w-full p-6 font-mono">
      <div className="w-full max-w-xl"><LoginForm /></div>
    </div>
  )
}
