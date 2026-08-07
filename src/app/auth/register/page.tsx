import RegisterForm from '../_components/register-form'

export default function RegisterPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-black px-4 py-10 text-center font-mono text-white sm:px-6">
      <div className="w-full max-w-xl">
        <RegisterForm />
      </div>
    </main>
  )
}
