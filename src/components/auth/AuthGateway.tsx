import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowRight, Globe2, Lock, ShieldCheck, UserPlus } from 'lucide-react';
import { signInWithEmail, signInWithGoogle, signUpWithEmail } from '../../lib/firebase.ts';
import type { OnboardingPrefs } from '../../lib/firestoreService.ts';
import type { ForexSessionStatus } from '../../types/forex.ts';
import { EarthGatewayScene } from '../three/EarthGatewayScene.tsx';

interface AuthGatewayProps {
  sessions: ForexSessionStatus[];
  onPrepareOnboarding: (prefs: OnboardingPrefs) => void;
}

const STARTING_BALANCES = [10000, 50000, 100000];
const RISK_LEVELS = [0.5, 1.0, 2.0, 3.0];

export function AuthGateway({ sessions, onPrepareOnboarding }: AuthGatewayProps) {
  const [isSignUp, setIsSignUp] = useState(false);
  const [tilt, setTilt] = useState({ rx: 0, ry: 0 });
  const [focusedField, setFocusedField] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // Sign In fields
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');

  // Sign Up fields
  const [fullName, setFullName] = useState('');
  const [signUpEmail, setSignUpEmail] = useState('');
  const [signUpPassword, setSignUpPassword] = useState('');
  const [experienceLevel, setExperienceLevel] = useState<'Beginner' | 'Pro'>('Beginner');
  const [accountMode, setAccountMode] = useState<'Demo Paper Account' | 'Live Broker API Connect'>('Demo Paper Account');
  const [startingBalance, setStartingBalance] = useState<number>(50000);
  const [brokerName, setBrokerName] = useState('OANDA v20 REST / FIX');
  const [defaultRiskPct, setDefaultRiskPct] = useState<number>(1.0);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    setTilt({ rx: -ny * 6, ry: nx * 8 });
  };

  const handleGoogleSignIn = async (fromSignUpFace: boolean) => {
    setErrorMsg(null);
    setInfoMsg(null);
    setLoading(true);
    try {
      if (fromSignUpFace) {
        onPrepareOnboarding({
          fullName: fullName.trim() || 'Institutional Trader',
          experienceLevel,
          accountMode,
          startingBalance,
          brokerName: accountMode === 'Live Broker API Connect' ? brokerName : undefined,
          defaultRiskPct,
        });
      }
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed.';
      setErrorMsg(msg);
    } finally {
      setLoading(false);
    }
  };

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    if (!loginEmail.trim() || !loginPassword) {
      setErrorMsg('Enter both email and password, or continue with Google.');
      return;
    }
    setLoading(true);
    try {
      await signInWithEmail(loginEmail.trim(), loginPassword);
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      if (raw.includes('auth/operation-not-allowed')) {
        setErrorMsg(
          'Email/Password sign-in is not yet enabled in Firebase Console. Use Continue with Google below for instant access.',
        );
      } else {
        setErrorMsg(raw);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleEmailSignUp = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setInfoMsg(null);
    if (!fullName.trim() || !signUpEmail.trim() || signUpPassword.length < 6) {
      setErrorMsg('Provide Full Name, Email, and a Password (6+ characters), or sign up with Google.');
      return;
    }
    setLoading(true);
    try {
      onPrepareOnboarding({
        fullName: fullName.trim(),
        experienceLevel,
        accountMode,
        startingBalance,
        brokerName: accountMode === 'Live Broker API Connect' ? brokerName : undefined,
        defaultRiskPct,
      });
      await signUpWithEmail(signUpEmail.trim(), signUpPassword, fullName.trim());
      setInfoMsg('Verification email sent. Please verify your inbox, or use Google Sign-In for immediate terminal access.');
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err);
      if (raw.includes('auth/operation-not-allowed')) {
        setErrorMsg(
          'Email/Password registration requires enabling Email/Password in Firebase Console. Click "Register with Google" below to initialize your zero-state account immediately.',
        );
      } else {
        setErrorMsg(raw);
      }
    } finally {
      setLoading(false);
    }
  };

  const openSessions = sessions.filter((s) => s.isOpen);

  return (
    <div
      className="relative min-h-screen w-full overflow-hidden bg-[#060a12] flex items-center justify-between px-6 lg:px-16 py-10"
      onMouseMove={handleMouseMove}
      onMouseLeave={() => setTilt({ rx: 0, ry: 0 })}
    >
      {/* Full-Screen 3D Rotating Earth & Liquidity Arcs */}
      <EarthGatewayScene sessions={sessions} />

      {/* Left Contextual Hero Typography (Over Unobstructed Globe Flank) */}
      <div className="relative z-10 hidden lg:flex flex-col justify-between max-w-lg pointer-events-none select-none">
        <div>
          <div className="text-xs font-medium tracking-wide text-cyan-400 mb-3">
            AetherFX Quantitative Terminal
          </div>
          <h1
            className="text-4xl xl:text-5xl font-semibold tracking-tight text-white leading-[1.12] mb-5"
            style={{ fontFamily: 'var(--font-display)', textWrap: 'balance' }}
          >
            Global Liquidity, Volumetric 3D Price Action &amp; MCP Agents
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed max-w-md">
            Stream sub-second Forex quotes, inspect 3D order-book walls, and execute institutional setups backed by multi-indicator confluence and Monte Carlo profit forecasts.
          </p>
        </div>

        {/* Live Session Telemetry Strip (Unboxed Metadata, No Pulsing Dots) */}
        <div className="mt-12 pt-5 border-t border-white/10">
          <div className="text-xs text-slate-400 mb-2">Active Liquidity Sessions (UTC)</div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs font-mono tabular-nums">
            {sessions.map((s) => (
              <span key={s.name} className={s.isOpen ? 'text-slate-100' : 'text-slate-500'}>
                {s.name}: {s.isOpen ? (s.isKillzone ? 'Killzone' : 'Open') : 'Closed'}
              </span>
            ))}
          </div>
          <div className="mt-2 text-xs text-slate-400">
            {openSessions.length} active hubs · EUR/USD · GBP/USD · USD/JPY · XAU/USD · AUD/USD · USD/CAD
          </div>
        </div>
      </div>

      {/* Right 3D Flip Glassmorphism Auth Card */}
      <div className="relative z-20 w-full max-w-[460px] mx-auto lg:mx-0 perspective-1600">
        <motion.div
          animate={{
            rotateX: tilt.rx,
            rotateY: (isSignUp ? 180 : 0) + tilt.ry,
          }}
          transition={{ type: 'spring', stiffness: 170, damping: 22 }}
          className="relative w-full preserve-3d"
          style={{ minHeight: isSignUp ? '630px' : '500px' }}
        >
          {/* FRONT FACE: SIGN IN */}
          <div
            className={`absolute inset-0 backface-hidden rounded-2xl bg-slate-950/80 border p-7 flex flex-col justify-between transition-colors duration-200 ${
              focusedField ? 'border-cyan-400/70 shadow-[0_0_32px_rgba(6,182,212,0.18)]' : 'border-white/15 shadow-2xl'
            }`}
          >
            <div>
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h2
                    className="text-2xl font-semibold text-white tracking-tight"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    Sign In
                  </h2>
                  <p className="text-xs text-slate-400 mt-1">
                    Access your AetherFX workspace &amp; live MCP agents
                  </p>
                </div>
                <Globe2 className="w-6 h-6 text-cyan-400 shrink-0" />
              </div>

              <button
                type="button"
                disabled={loading}
                onClick={() => handleGoogleSignIn(false)}
                className="w-full py-2.5 px-4 rounded-xl bg-white text-slate-950 font-semibold text-sm hover:bg-slate-100 transition-colors flex items-center justify-center gap-2.5 cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
                <span>{loading ? 'Connecting...' : 'Continue with Google'}</span>
              </button>

              <div className="flex items-center gap-3 my-5">
                <div className="h-px flex-1 bg-white/10" />
                <span className="text-xs text-slate-500">or credentials</span>
                <div className="h-px flex-1 bg-white/10" />
              </div>

              <form onSubmit={handleEmailLogin} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Email Address</label>
                  <input
                    type="email"
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    onFocus={() => setFocusedField('loginEmail')}
                    onBlur={() => setFocusedField(null)}
                    placeholder="trader@desk.io"
                    className="w-full rounded-xl bg-slate-900/90 border border-white/10 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Password</label>
                  <input
                    type="password"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    onFocus={() => setFocusedField('loginPassword')}
                    onBlur={() => setFocusedField(null)}
                    placeholder="••••••••••••"
                    className="w-full rounded-xl bg-slate-900/90 border border-white/10 px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
                  />
                </div>

                {errorMsg && !isSignUp && (
                  <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-200">
                    {errorMsg}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 rounded-xl bg-cyan-500 text-slate-950 font-semibold text-sm hover:bg-cyan-400 transition-colors flex items-center justify-center gap-2 cursor-pointer disabled:opacity-60 whitespace-nowrap"
                >
                  <Lock className="w-4 h-4" />
                  <span>Sign In to Terminal</span>
                </button>
              </form>
            </div>

            <div className="pt-5 mt-5 border-t border-white/10 flex items-center justify-between text-xs">
              <span className="text-slate-400">New to AetherFX?</span>
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setInfoMsg(null);
                  setIsSignUp(true);
                }}
                className="text-cyan-400 hover:text-cyan-300 font-medium inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <span>Create Account</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* BACK FACE: SIGN UP (ZERO-STATE ONBOARDING) */}
          <div
            className={`absolute inset-0 backface-hidden rotate-y-180 rounded-2xl bg-slate-950/85 border p-6 flex flex-col justify-between transition-colors duration-200 ${
              focusedField ? 'border-emerald-400/70 shadow-[0_0_32px_rgba(16,185,129,0.18)]' : 'border-white/15 shadow-2xl'
            }`}
          >
            <div>
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2
                    className="text-xl font-semibold text-white tracking-tight"
                    style={{ fontFamily: 'var(--font-display)' }}
                  >
                    Create Trading Account
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Zero-state initialization · 0 open · 0 closed trades
                  </p>
                </div>
                <UserPlus className="w-5 h-5 text-emerald-400 shrink-0" />
              </div>

              <form onSubmit={handleEmailSignUp} className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">Full Name</label>
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      onFocus={() => setFocusedField('fullName')}
                      onBlur={() => setFocusedField(null)}
                      placeholder="Alex Mercer"
                      className="w-full rounded-lg bg-slate-900/90 border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">Experience Level</label>
                    <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-slate-900 border border-white/10">
                      {(['Beginner', 'Pro'] as const).map((lvl) => (
                        <button
                          key={lvl}
                          type="button"
                          onClick={() => setExperienceLevel(lvl)}
                          className={`py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                            experienceLevel === lvl
                              ? 'bg-emerald-500 text-slate-950'
                              : 'text-slate-400 hover:text-white'
                          }`}
                        >
                          {lvl}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">Email</label>
                    <input
                      type="email"
                      value={signUpEmail}
                      onChange={(e) => setSignUpEmail(e.target.value)}
                      onFocus={() => setFocusedField('signUpEmail')}
                      onBlur={() => setFocusedField(null)}
                      placeholder="you@domain.com"
                      className="w-full rounded-lg bg-slate-900/90 border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">Password</label>
                    <input
                      type="password"
                      value={signUpPassword}
                      onChange={(e) => setSignUpPassword(e.target.value)}
                      onFocus={() => setFocusedField('signUpPassword')}
                      onBlur={() => setFocusedField(null)}
                      placeholder="6+ chars"
                      className="w-full rounded-lg bg-slate-900/90 border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-emerald-400"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs text-slate-300 mb-1">Account Mode</label>
                  <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-slate-900 border border-white/10">
                    {(['Demo Paper Account', 'Live Broker API Connect'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setAccountMode(mode)}
                        className={`py-1.5 px-2 text-xs font-medium rounded-md transition-colors cursor-pointer truncate ${
                          accountMode === mode
                            ? 'bg-cyan-500 text-slate-950'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {mode === 'Demo Paper Account' ? 'Demo Paper' : 'Live Broker API'}
                      </button>
                    ))}
                  </div>
                </div>

                {accountMode === 'Demo Paper Account' ? (
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">Starting Paper Balance</label>
                    <div className="grid grid-cols-3 gap-2">
                      {STARTING_BALANCES.map((bal) => (
                        <button
                          key={bal}
                          type="button"
                          onClick={() => setStartingBalance(bal)}
                          className={`py-1.5 text-xs font-mono tabular-nums rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                            startingBalance === bal
                              ? 'bg-emerald-500/20 border-emerald-400 text-emerald-300'
                              : 'bg-slate-900/80 border-white/10 text-slate-400 hover:text-white'
                          }`}
                        >
                          ${(bal / 1000).toFixed(0)}k
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">Broker Endpoint</label>
                    <select
                      value={brokerName}
                      onChange={(e) => setBrokerName(e.target.value)}
                      className="w-full rounded-lg bg-slate-900/90 border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-cyan-400"
                    >
                      <option value="OANDA v20 REST / FIX">OANDA v20 REST / FIX</option>
                      <option value="Interactive Brokers Gateway">Interactive Brokers Gateway</option>
                      <option value="Pepperstone cTrader API">Pepperstone cTrader API</option>
                    </select>
                  </div>
                )}

                <div>
                  <label className="block text-xs text-slate-300 mb-1">Default Risk Per Trade</label>
                  <div className="grid grid-cols-4 gap-2">
                    {RISK_LEVELS.map((r) => (
                      <button
                        key={r}
                        type="button"
                        onClick={() => setDefaultRiskPct(r)}
                        className={`py-1.5 text-xs font-mono tabular-nums rounded-lg border transition-colors cursor-pointer whitespace-nowrap ${
                          defaultRiskPct === r
                            ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300'
                            : 'bg-slate-900/80 border-white/10 text-slate-400 hover:text-white'
                        }`}
                      >
                        {r.toFixed(1)}%
                      </button>
                    ))}
                  </div>
                </div>

                {errorMsg && isSignUp && (
                  <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-1.5 text-xs text-rose-200">
                    {errorMsg}
                  </div>
                )}
                {infoMsg && (
                  <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3 py-1.5 text-xs text-emerald-200">
                    {infoMsg}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => handleGoogleSignIn(true)}
                    className="py-2.5 px-3 rounded-xl bg-white text-slate-950 font-semibold text-xs hover:bg-slate-100 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    Register with Google
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="py-2.5 px-3 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-xs hover:bg-emerald-400 transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    Create with Email
                  </button>
                </div>
              </form>
            </div>

            <div className="pt-3 mt-3 border-t border-white/10 flex items-center justify-between text-xs">
              <span className="text-slate-400">Already registered?</span>
              <button
                type="button"
                onClick={() => {
                  setErrorMsg(null);
                  setInfoMsg(null);
                  setIsSignUp(false);
                }}
                className="text-cyan-400 hover:text-cyan-300 font-medium cursor-pointer whitespace-nowrap"
              >
                ← Back to Sign In
              </button>
            </div>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
