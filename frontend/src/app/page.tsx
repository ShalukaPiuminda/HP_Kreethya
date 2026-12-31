'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';

export default function Home() {
  const { isAuthenticated, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading) {
      router.push(isAuthenticated ? '/dashboard' : '/login');
    }
  }, [loading, isAuthenticated, router]);

  // No visible "Loading" state: this page only exists to redirect, so it
  // should read as a blank beat before /login or /dashboard, not a flash of
  // placeholder text on a different background.
  return <div className="min-h-screen" style={{ background: '#f8fafc' }} />;
}
