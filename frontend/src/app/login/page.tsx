'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import {
  AlertCircle,
  ArrowRight,
  Banknote,
  CalendarCheck2,
  Coins,
  Eye,
  EyeOff,
  LoaderCircle,
  LockKeyhole,
  Receipt,
  Refrigerator,
  Smartphone,
  Tv2,
  UserRound,
  WashingMachine,
} from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { getApiErrorMessage } from '@/lib/api';
import { LOGIN_INTRO_SESSION_KEY } from '@/lib/login-intro';
import { useLogoFlight } from '@/lib/logo-flight-context';
import './login.css';

/**
 * A plain <script> tag (like the root layout's themeInitScript) only runs
 * when the browser's own HTML parser finds it in the initial document — and
 * this page is a client component, so React creates that node itself on
 * mount instead, which React deliberately never executes. useLayoutEffect
 * is the one hook that still runs before the browser's next paint, so it
 * gets the same "zero flash, zero entrance delay" result without relying on
 * script execution at all — and unlike a script tag, it also fires
 * correctly on a client-side navigation into this route (e.g. after
 * logout), not just a hard refresh.
 *
 * The read and the write are kept as two separate steps on purpose: React
 * Strict Mode (on by default in dev) runs effects — and lazy useState
 * initializers — twice. A combined "read, then write if absent" step would
 * have its second run see the flag its own first run just wrote and
 * immediately decide to skip, which is exactly why the intro used to vanish
 * right after it started. Splitting them makes each half idempotent: reading
 * twice returns the same answer both times, and writing '1' twice is a no-op
 * the second time.
 */
function useLoginIntroSkip() {
  const [shouldSkip] = useState(() => {
    try {
      return sessionStorage.getItem(LOGIN_INTRO_SESSION_KEY) === '1';
    } catch {
      return false;
    }
  });

  useLayoutEffect(() => {
    if (shouldSkip) {
      document.documentElement.classList.add('li-skip');
    }
    try {
      sessionStorage.setItem(LOGIN_INTRO_SESSION_KEY, '1');
    } catch {
      // Storage can be unavailable (private mode, disabled); the intro just plays every time.
    }
  }, [shouldSkip]);
}

/** Purely decorative, aria-hidden — scattered in the gap between the heading and the form. */
const DECOR_ICONS: { Icon: typeof Tv2; top: string; left: string; size: number; delay: string; duration: string }[] = [
  { Icon: Tv2, top: '14%', left: '40%', size: 72, delay: '0s', duration: '11s' },
  { Icon: Refrigerator, top: '70%', left: '36%', size: 88, delay: '1.4s', duration: '12.5s' },
  { Icon: WashingMachine, top: '20%', left: '60%', size: 80, delay: '2.6s', duration: '10.5s' },
  { Icon: Smartphone, top: '80%', left: '57%', size: 60, delay: '.6s', duration: '12s' },
  { Icon: Receipt, top: '10%', left: '6%', size: 68, delay: '3.2s', duration: '13s' },
  { Icon: Coins, top: '86%', left: '14%', size: 76, delay: '2s', duration: '11.5s' },
  { Icon: CalendarCheck2, top: '28%', left: '85%', size: 90, delay: '1s', duration: '12.8s' },
  { Icon: Banknote, top: '62%', left: '90%', size: 70, delay: '3.8s', duration: '10s' },
  { Icon: Receipt, top: '46%', left: '3%', size: 60, delay: '4.2s', duration: '11.8s' },
  { Icon: Coins, top: '6%', left: '80%', size: 64, delay: '.9s', duration: '12.2s' },
];

export default function LoginPage() {
  useLoginIntroSkip();
  const [loginName, setLoginName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const { login } = useAuth();
  const router = useRouter();
  const { play } = useLogoFlight();
  const logoRef = useRef<HTMLImageElement>(null);

  // Warm, so the actual navigation after a successful sign-in is instant —
  // the flight's timing depends on the route swap not being what's slow.
  useEffect(() => {
    router.prefetch('/dashboard');
  }, [router]);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setLoading(true);

    try {
      await login(loginName, password);
      const redirectTo =
        sessionStorage.getItem('redirect_after_login') || '/dashboard';
      sessionStorage.removeItem('redirect_after_login');

      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
      if (!reduceMotion && logoRef.current) {
        router.prefetch(redirectTo);
        setLeaving(true);
        play(logoRef.current);
      }
      // Navigates immediately either way — the flight overlay (or nothing,
      // under reduced motion) covers the transition; it never blocks this.
      router.replace(redirectTo);
    } catch (requestError: unknown) {
      setError(
        getApiErrorMessage(
          requestError,
          'Invalid credentials. Please try again.'
        )
      );
      setLoading(false);
    }
  };

  return (
      <div className="login-page">
        <div className="login-decor" aria-hidden="true">
          <span className="glow indigo" />
          <span className="glow violet" />
          {DECOR_ICONS.map(({ Icon, top, left, size, delay, duration }, index) => (
            <Icon
              key={index}
              className="icon"
              style={{
                top,
                left,
                width: size,
                height: size,
                animationDelay: delay,
                animationDuration: duration,
              }}
            />
          ))}
        </div>

        <div className="login-intro" aria-hidden="true">
          <div className="login-intro-content">
            <div className="login-intro-logo-wrap">
              <span className="login-intro-ring" />
              <div className="login-intro-logo-circle">
                <Image src="/login-logo.png" alt="" width={80} height={80} quality={100} priority />
              </div>
            </div>
            <div className="login-intro-bar-track">
              <div className="login-intro-bar-fill" />
            </div>
            <p className="login-intro-word">HP-Kreethya</p>
          </div>
        </div>

        <div className={`login-foreground${leaving ? ' login-foreground-leaving' : ''}`}>
        <header className="login-header slide-up">
          <div className="login-header-brand">
            <Image ref={logoRef} src="/login-logo.png" alt="HP-Kreethya" width={48} height={48} quality={100} priority />
            <span className="login-header-name">HP-Kreethya</span>
          </div>
          <p className="login-header-sub">Hire Purchase Management System</p>
        </header>

        <main className="login-main">
          <div className="login-heading slide-up">
            <p className="line">Sign in to</p>
            <p className="line">HP-Kreethya.</p>
          </div>

          <form onSubmit={handleSubmit} className="login-form-wrap">
            {error && (
              <div className="login-error" role="alert">
                <AlertCircle className="h-5 w-5 flex-shrink-0" />
                {error}
              </div>
            )}

            <div className="field field-username slide-up">
              <div className="field-box">
                <span className="field-icon-tile">
                  <UserRound className="h-5 w-5" />
                </span>
                <div className="field-text">
                  <label htmlFor="login-username">Username or email</label>
                  <input
                    id="login-username"
                    type="text"
                    autoComplete="username"
                    value={loginName}
                    onChange={(event) => setLoginName(event.target.value)}
                    placeholder="Username or email"
                    required
                  />
                </div>
              </div>
            </div>

            <div className="field field-password slide-up">
              <div className="field-box">
                <span className="field-icon-tile">
                  <LockKeyhole className="h-5 w-5" />
                </span>
                <div className="field-text">
                  <label htmlFor="login-password">Password</label>
                  <input
                    id="login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="Password"
                    required
                  />
                </div>
                <button
                  type="button"
                  className="field-eye"
                  onClick={() => setShowPassword((value) => !value)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="h-5 w-5" /> : <Eye className="h-5 w-5" />}
                </button>
              </div>
            </div>

            <button type="submit" disabled={loading} className="login-button slide-up">
              <span className="shine" aria-hidden="true" />
              <span className="login-button-label">
                {loading ? (
                  <span className="inline-flex items-center gap-2">
                    <LoaderCircle className="h-4 w-4 animate-spin" />
                    Signing in...
                  </span>
                ) : (
                  'Sign in'
                )}
              </span>
              <span className="arrow-tile">
                <ArrowRight className="h-5 w-5" />
              </span>
            </button>
          </form>
        </main>

        <div className="login-bottombar" />
        </div>
      </div>
  );
}
