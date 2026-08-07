'use client'
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import RegisterForm from './_components/register-form';

export default function Auth() {

  return (
    <div className="flex min-h-screen w-full flex-col bg-black px-4 py-8 font-mono text-white sm:px-6">
      <main className="relative flex flex-1 shrink-0 items-center justify-center py-8">
      <div className="w-full max-w-xl space-y-4 text-center">
        <Link href="/auth/login">
            <Button className="mb-2 w-full bg-lime-500 text-black hover:bg-white cursor-pointer sm:max-w-sm">
            Login 
            </Button>
        </Link>
        <RegisterForm />
      </div>
      </main>
      <footer className="relative mx-auto mt-8 w-full max-w-3xl shrink-0 space-y-1 border-t border-neutral-900 py-4 text-center text-xs leading-5 sm:text-sm">
        <p className="text-gray-400">
          By logging in, you agree to our <a href="/terms" className="text-lime-500">Terms of Service</a> and <a href="/privacy" className="text-lime-500">Privacy Policy</a>.
        </p>
        <p className="text-gray-400">No personal data is stored. All data is stored locally.</p>
        <p className="text-gray-400">This is a demo app. Please use at your own risk.</p>
      </footer>
    </div>
  );
}
