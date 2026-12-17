/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { PAIR_SPECS, getForexSessions } from './engine/quantEngine.ts';
import { auth } from './lib/firebase.ts';
import {
  initializeTraderAccountIfMissing,
  loadTraderWorkspaceData,
  type OnboardingPrefs,
} from './lib/firestoreService.ts';
import type {
  AiChatSession,
  ForexPair,
  ForexSessionStatus,
  OpenPosition,
  StrategyConfig,
  TickSnapshot,
  TradeHistoryItem,
  TradingAccount,
  UserProfile,
} from './types/forex.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { TradingTerminal } from './components/TradingTerminal.tsx';
import { AuthGateway } from './components/auth/AuthGateway.tsx';

function buildFallbackSnapshots(): Record<ForexPair, TickSnapshot> {
  const out = {} as Record<ForexPair, TickSnapshot>;
  (Object.keys(PAIR_SPECS) as ForexPair[]).forEach((p) => {
    const s = PAIR_SPECS[p];
    out[p] = {
      pair: p,
      bid: s.initialPrice,
      ask: Number((s.initialPrice + s.typicalSpreadPips * s.pipSize).toFixed(s.decimals)),
      mid: s.initialPrice,
      spreadPips: s.typicalSpreadPips,
      changePct24h: 0,
      changePips24h: 0,
      atr: Number((s.volatility * 2).toFixed(s.decimals)),
      high24h: s.initialPrice,
      low24h: s.initialPrice,
      timestamp: Date.now(),
      source: 'stream',
      orderBook: [],
    };
  });
  return out;
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [loadingWorkspace, setLoadingWorkspace] = useState(false);
  const [workspaceError, setWorkspaceError] = useState<string | null>(null);

  const pendingOnboardingRef = useRef<OnboardingPrefs | undefined>(undefined);

  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [account, setAccount] = useState<TradingAccount | null>(null);
  const [strategyConfig, setStrategyConfig] = useState<StrategyConfig | null>(null);
  const [positions, setPositions] = useState<OpenPosition[]>([]);
  const [tradeHistory, setTradeHistory] = useState<TradeHistoryItem[]>([]);
  const [chatSessions, setChatSessions] = useState<AiChatSession[]>([]);

  const [snapshots, setSnapshots] = useState<Record<ForexPair, TickSnapshot>>(buildFallbackSnapshots);
  const [sessions, setSessions] = useState<ForexSessionStatus[]>(() => getForexSessions());

  // Fetch initial market snapshot for 3D Auth Gateway & Terminal
  useEffect(() => {
    fetch('/api/market/snapshot')
      .then((res) => res.json())
      .then((data) => {
        if (data.snapshots) setSnapshots(data.snapshots);
        if (data.sessions) setSessions(data.sessions);
      })
      .catch(() => {});
  }, []);

  // Auth Readiness Gate
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFirebaseUser(user);
      setAuthReady(true);

      if (!user) {
        setProfile(null);
        setAccount(null);
        setStrategyConfig(null);
        setPositions([]);
        setTradeHistory([]);
        setChatSessions([]);
        setWorkspaceError(null);
        return;
      }

      if (!user.emailVerified) {
        setWorkspaceError('Please verify your email address (or sign in with Google) to access Firestore persistence.');
        return;
      }

      setLoadingWorkspace(true);
      setWorkspaceError(null);
      try {
        const { profile: prof, account: acct, strategyConfig: strat } =
          await initializeTraderAccountIfMissing(
            user.uid,
            user.email || `${user.uid}@aetherfx.io`,
            pendingOnboardingRef.current ?? {
              fullName: user.displayName || user.email?.split('@')[0] || 'Trader',
              experienceLevel: 'Beginner',
              accountMode: 'Demo Paper Account',
              startingBalance: 50000,
              defaultRiskPct: 1.0,
            },
          );
        pendingOnboardingRef.current = undefined;

        const workspace = await loadTraderWorkspaceData(user.uid);
        setProfile(prof);
        setAccount(acct);
        setStrategyConfig(strat);
        setPositions(workspace.positions);
        setTradeHistory(workspace.tradeHistory);
        setChatSessions(workspace.chatSessions);
      } catch (err) {
        setWorkspaceError(err instanceof Error ? err.message : 'Failed to initialize trader workspace.');
      } finally {
        setLoadingWorkspace(false);
      }
    });

    return () => unsub();
  }, []);

  if (!authReady || (firebaseUser && loadingWorkspace)) {
    return (
      <div className="min-h-screen bg-[#060a12] text-slate-200 flex items-center justify-center">
        <div className="text-center space-y-2">
          <div
            className="text-xl font-semibold tracking-tight text-white"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            AetherFX
          </div>
          <div className="text-xs text-slate-400">Initializing quantitative workspace...</div>
        </div>
      </div>
    );
  }

  return (
    <ErrorBoundary>
      {!firebaseUser || !profile || !account || !strategyConfig ? (
        <div className="relative">
          {workspaceError && (
            <div className="fixed top-4 left-1/2 -translate-x-1/2 z-50 rounded-xl bg-rose-950/95 border border-rose-500/40 px-4 py-2.5 text-xs text-rose-200 max-w-lg text-center shadow-xl">
              {workspaceError}
            </div>
          )}
          <AuthGateway
            sessions={sessions}
            onPrepareOnboarding={(prefs) => {
              pendingOnboardingRef.current = prefs;
            }}
          />
        </div>
      ) : (
        <TradingTerminal
          profile={profile}
          initialAccount={account}
          initialStrategyConfig={strategyConfig}
          initialPositions={positions}
          initialTradeHistory={tradeHistory}
          initialChatSessions={chatSessions}
          initialSnapshots={snapshots}
          initialSessions={sessions}
        />
      )}
    </ErrorBoundary>
  );
}
