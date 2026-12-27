"use client";
import React, { useState } from 'react';
import { api } from '@/lib/api';
import { Eye, EyeOff, ShieldCheck, Radio } from 'lucide-react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';

export default function LoginPage() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // Two-step sign-in (PRD §17). The password step returns a short-lived
  // step token, never a session, when the account has MFA on or the agency
  // requires it.
  const [step, setStep] = useState<'password' | 'code' | 'enrol' | 'recovery'>('password');
  const [mfaToken, setMfaToken] = useState('');
  const [code, setCode] = useState('');
  const [enrolment, setEnrolment] = useState<{ secret: string; otpauthUrl: string } | null>(null);
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [pendingSession, setPendingSession] = useState<any>(null);
  const router = useRouter();

  const startSession = (res: any) => {
    const token = res.accessToken || res.token;
    if (!token) {
      setError('Login failed: Token not returned from server');
      return;
    }
    localStorage.setItem('ace_token', token);
    if (res.refreshToken) localStorage.setItem('ace_refresh_token', res.refreshToken);
    if (res.user) localStorage.setItem('ace_user', JSON.stringify(res.user));
    router.push('/');
  };

  const handleCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      if (step === 'code') {
        startSession(await api.auth.mfaVerify(mfaToken, code.trim()));
      } else {
        const res = await api.auth.mfaEnrolEnable(mfaToken, code.trim());
        setRecoveryCodes(res.recoveryCodes ?? []);
        setPendingSession(res);
        setStep('recovery');
      }
    } catch (err: any) {
      setError(err.message || 'That code did not work.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.auth.login(email, password);
      if (res.mfaRequired) {
        setMfaToken(res.mfaToken);
        setStep('code');
        return;
      }
      if (res.mfaSetupRequired) {
        setMfaToken(res.mfaToken);
        setEnrolment(await api.auth.mfaEnrolSetup(res.mfaToken));
        setStep('enrol');
        return;
      }
      const token = res.accessToken || res.token;
      if (token) {
        localStorage.setItem('ace_token', token);
        // Persist the refresh token so the session can be renewed instead of hard
        // expiring: the API has always returned one and the dashboard discarded it.
        if (res.refreshToken) {
          localStorage.setItem('ace_refresh_token', res.refreshToken);
        }
        if (res.user) {
          localStorage.setItem('ace_user', JSON.stringify(res.user));
        }
        router.push('/');
      } else {
        setError('Login failed: Token not returned from server');
      }
    } catch (err: any) {
      setError(err.message || 'Invalid credentials. Please check your email and password.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex h-screen w-full overflow-hidden bg-[#f6f5f1] dark:bg-surface-canvas">
      {/* Left Column: Campaign Operations Identity */}
      <div className="hidden lg:flex w-1/2 flex-col justify-between p-12 bg-brand-900 text-white border-r border-brand-800">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-lg flex items-center justify-center bg-brand-600 text-white">
            <Radio className="w-5 h-5" />
          </div>
          <div>
            <h1 className="font-semibold text-lg tracking-tight text-white">
              Campaign Operations
            </h1>
            <p className="text-xs font-medium text-brand-300">
              Voice Outreach &amp; Field Desk
            </p>
          </div>
        </div>

        <div className="max-w-md space-y-5">
          <h2 className="text-4xl font-semibold tracking-tight text-white leading-[1.12]">
            Direct citizen outreach across every ward and language.
          </h2>
          <p className="text-brand-100/80 text-base leading-relaxed">
            Manage outbound call lists, verified campaign briefings, call review transcripts, and follow-up callbacks in English, Hausa, Yoruba, Igbo, and Pidgin.
          </p>

          <div className="pt-4 border-t border-brand-800 flex items-start gap-3">
            <ShieldCheck className="w-4 h-4 text-brand-300 mt-0.5 shrink-0" />
            <p className="text-xs text-brand-100/75 leading-relaxed">
              Authorized campaign desk access only. Quiet hours (WAT), instant opt-out, and full call disclosure are enforced on every line.
            </p>
          </div>
        </div>

        <div className="text-xs text-brand-200/60">
          © 2026 Campaign Operations
        </div>
      </div>

      {/* Right Column: Form */}
      <div className="w-full lg:w-1/2 flex items-center justify-center p-8">
        <div className="w-full max-w-md space-y-8">
          <div className="text-center lg:text-left">
            <h2 className="text-2xl font-semibold tracking-tight text-[#111816] dark:text-white mb-1.5">Sign in</h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">Enter your campaign desk credentials to continue</p>
          </div>

          {error && (
            <div className="p-4 rounded-xl bg-red-50 dark:bg-red-500/10 border border-red-200 dark:border-red-500/20 text-red-600 dark:text-red-400 text-sm">
              {error}
            </div>
          )}

          {step === 'recovery' && (
            <div className="space-y-4">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Save your recovery codes</h3>
              <p className="text-sm text-slate-600 dark:text-slate-300">
                Each code signs you in once if you lose your phone. They are shown only now — write them down or store them safely.
              </p>
              <ul className="grid grid-cols-2 gap-2 font-mono text-sm" aria-label="Recovery codes">
                {recoveryCodes.map((c) => <li key={c} className="px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800">{c}</li>)}
              </ul>
              <button
                type="button"
                onClick={() => startSession(pendingSession)}
                className="w-full py-3.5 px-4 rounded-xl text-white font-semibold bg-[#3b6102] hover:bg-[#2f4e02]"
              >
                I have saved them — continue
              </button>
            </div>
          )}

          {(step === 'code' || step === 'enrol') && (
            <form onSubmit={handleCode} className="space-y-5">
              {step === 'enrol' && enrolment && (
                <div className="space-y-2 text-sm text-slate-700 dark:text-slate-300">
                  <p className="font-semibold text-slate-900 dark:text-white">Your agency requires two-step sign-in for administrators.</p>
                  <p>
                    In an authenticator app (Google Authenticator, Microsoft Authenticator, Authy), add an account with this
                    setup key, then enter the 6-digit code it shows.
                  </p>
                  <p className="font-mono text-base break-all px-3 py-2 rounded-lg bg-slate-100 dark:bg-slate-800 select-all" aria-label="Setup key">
                    {enrolment.secret}
                  </p>
                  <a href={enrolment.otpauthUrl} className="text-xs text-blue-700 dark:text-blue-400 underline">Open in an authenticator app on this device</a>
                </div>
              )}
              {step === 'code' && (
                <p className="text-sm text-slate-700 dark:text-slate-300">
                  Enter the 6-digit code from your authenticator app, or one of your recovery codes.
                </p>
              )}
              <div className="space-y-2">
                <label htmlFor="mfa-code" className="text-sm font-medium text-slate-700 dark:text-slate-300">Code</label>
                <input
                  id="mfa-code"
                  autoFocus
                  required
                  autoComplete="one-time-code"
                  inputMode={step === 'enrol' ? 'numeric' : 'text'}
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  className="w-full px-4 py-3 rounded-xl bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white tracking-widest font-mono focus:outline-none focus:ring-2 focus:ring-blue-500/50"
                  placeholder="123456"
                />
              </div>
              <button
                type="submit"
                disabled={loading}
                className="w-full py-3.5 px-4 rounded-xl text-white font-semibold bg-[#3b6102] hover:bg-[#2f4e02] disabled:opacity-50"
              >
                {loading ? 'Checking…' : step === 'enrol' ? 'Turn on and sign in' : 'Verify and sign in'}
              </button>
              <button type="button" onClick={() => { setStep('password'); setCode(''); setMfaToken(''); }} className="w-full text-xs text-slate-500 underline">
                Start again
              </button>
            </form>
          )}

          {step === 'password' && (
          <form onSubmit={handleLogin} className="space-y-6">
            <div className="space-y-2">
              <label className="text-sm font-medium text-slate-700 dark:text-slate-300">Email address</label>
              <input
                type="email"
                required
                value={email}
                onChange={e => setEmail(e.target.value)}
                className="w-full px-4 py-3 rounded-xl bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50 transition-all"
                placeholder="you@yourcompany.com"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-sm font-medium text-slate-700 dark:text-slate-300">Password</label>
                <Link href="/forgot-password" className="text-xs text-blue-600 dark:text-blue-400 hover:underline">
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  className="w-full px-4 py-3 pr-12 rounded-xl bg-slate-100 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800 text-slate-900 dark:text-white placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500/50 transition-all"
                  placeholder="••••••••"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white p-1 transition-colors"
                  title={showPassword ? 'Hide password' : 'Show password'}
                >
                  {showPassword ? <EyeOff className="w-5 h-5" /> : <Eye className="w-5 h-5" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 px-4 rounded-xl text-white font-semibold shadow-lg transition-all disabled:opacity-50 flex items-center justify-center gap-2"
              style={{ background: 'linear-gradient(135deg, #3b6102, #4d7d02)' }}
            >
              {loading ? (
                <>
                  <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin"></div>
                  Signing in...
                </>
              ) : (
                'Sign In'
              )}
            </button>
          </form>
          )}

          <div className="text-center text-sm text-slate-600 dark:text-slate-400">
            Citizen Care Portal &bull; Campaign Outreach
          </div>
        </div>
      </div>
    </div>
  );
}
