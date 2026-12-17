import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import type {
  AiChatMessage,
  AiChatSession,
  ChatChannelType,
  ForexPair,
  IndicatorId,
  McpToolCallBadge,
  OpenPosition,
  OrderType,
  StrategyConfig,
  StrategyName,
  Timeframe,
  TradeDirection,
  TradeHistoryItem,
  TradeSetup,
  TradingAccount,
  UserProfile,
} from '../types/forex.ts';
import { OperationType, db, handleFirestoreError } from './firebase.ts';

export interface OnboardingPrefs {
  fullName: string;
  experienceLevel: 'Beginner' | 'Pro';
  accountMode: 'Demo Paper Account' | 'Live Broker API Connect';
  startingBalance: number;
  brokerName?: string;
  defaultRiskPct: number;
}

const DEFAULT_CHANNELS: Array<{
  title: string;
  channelType: ChatChannelType;
  pair: ForexPair;
}> = [
  { title: 'AI Trade Buddy', channelType: 'trade-buddy', pair: 'EUR/USD' },
  { title: 'Technical Analyst', channelType: 'technical-analyst', pair: 'EUR/USD' },
  { title: 'EUR/USD Scalping', channelType: 'pair-specific', pair: 'EUR/USD' },
  { title: 'XAU/USD Gold Swing', channelType: 'pair-specific', pair: 'XAU/USD' },
  { title: 'Strategy Lab AI', channelType: 'strategy-lab', pair: 'GBP/USD' },
  { title: 'Fundamental & News AI', channelType: 'fundamental-news', pair: 'USD/JPY' },
  { title: 'Trade Journal Coach', channelType: 'journal-coach', pair: 'EUR/USD' },
];

export async function initializeTraderAccountIfMissing(
  uid: string,
  email: string,
  prefs?: OnboardingPrefs,
): Promise<{
  profile: UserProfile;
  account: TradingAccount;
  strategyConfig: StrategyConfig;
}> {
  const userRef = doc(db, 'users', uid);
  const accountRef = doc(db, 'accounts', uid);
  const strategyRef = doc(db, 'strategy_configs', uid);

  let existingUserSnap;
  try {
    existingUserSnap = await getDoc(userRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}`);
  }

  let existingAccountSnap;
  try {
    existingAccountSnap = await getDoc(accountRef);
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `accounts/${uid}`);
  }

  if (existingUserSnap.exists() && existingAccountSnap.exists()) {
    const userData = existingUserSnap.data();
    const acctData = existingAccountSnap.data();

    let stratData: StrategyConfig = {
      userId: uid,
      activeStrategy: 'SMC / ICT Institutional',
      enabledIndicators: ['adaptive_trend', 'smc_order_blocks', 'momentum_divergence'],
      preferredPair: 'EUR/USD',
      preferredTimeframe: 'M15',
    };
    try {
      const stratSnap = await getDoc(strategyRef);
      if (stratSnap.exists()) {
        const s = stratSnap.data();
        stratData = {
          userId: uid,
          activeStrategy: s.activeStrategy as StrategyName,
          enabledIndicators: (s.enabledIndicators ?? []) as IndicatorId[],
          preferredPair: (s.preferredPair ?? 'EUR/USD') as ForexPair,
          preferredTimeframe: (s.preferredTimeframe ?? 'M15') as Timeframe,
        };
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `strategy_configs/${uid}`);
    }

    return {
      profile: {
        uid: userData.uid,
        fullName: userData.fullName,
        email: userData.email,
        experienceLevel: userData.experienceLevel,
        accountMode: userData.accountMode,
        defaultRiskPct: userData.defaultRiskPct,
      },
      account: {
        userId: acctData.userId,
        accountMode: acctData.accountMode,
        brokerName: acctData.brokerName,
        startingBalance: acctData.startingBalance,
        balance: acctData.balance,
        leverage: acctData.leverage,
        activePositionsCount: acctData.activePositionsCount,
        closedTradesCount: acctData.closedTradesCount,
      },
      strategyConfig: stratData,
    };
  }

  // Strict Zero-State Onboarding initialization
  const cleanName = (prefs?.fullName || email.split('@')[0] || 'Trader').slice(0, 100);
  const experienceLevel = prefs?.experienceLevel ?? 'Beginner';
  const accountMode = prefs?.accountMode ?? 'Demo Paper Account';
  const startingBalance = Math.max(100, prefs?.startingBalance ?? 10000);
  const defaultRiskPct = Math.min(10, Math.max(0.1, prefs?.defaultRiskPct ?? 1.0));
  const brokerName = prefs?.brokerName || (accountMode === 'Live Broker API Connect' ? 'FIX / OANDA Bridge' : 'AetherFX Paper Liquidity');

  const batch = writeBatch(db);

  batch.set(userRef, {
    uid,
    fullName: cleanName,
    email,
    experienceLevel,
    accountMode,
    defaultRiskPct,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(accountRef, {
    userId: uid,
    accountMode,
    brokerName,
    startingBalance,
    balance: startingBalance,
    leverage: 100,
    activePositionsCount: 0,
    closedTradesCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const defaultIndicators: IndicatorId[] = [
    'adaptive_trend',
    'smc_order_blocks',
    'momentum_divergence',
    'volatility_heatmap',
  ];

  batch.set(strategyRef, {
    userId: uid,
    activeStrategy: 'SMC / ICT Institutional',
    enabledIndicators: defaultIndicators,
    preferredPair: 'EUR/USD',
    preferredTimeframe: 'M15',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  for (let i = 0; i < DEFAULT_CHANNELS.length; i++) {
    const ch = DEFAULT_CHANNELS[i];
    const sessId = `${uid.slice(0, 12)}-${ch.channelType}-${i}`;
    batch.set(doc(db, 'ai_chat_sessions', sessId), {
      userId: uid,
      title: ch.title,
      channelType: ch.channelType,
      pair: ch.pair,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }

  return {
    profile: {
      uid,
      fullName: cleanName,
      email,
      experienceLevel,
      accountMode,
      defaultRiskPct,
    },
    account: {
      userId: uid,
      accountMode,
      brokerName,
      startingBalance,
      balance: startingBalance,
      leverage: 100,
      activePositionsCount: 0,
      closedTradesCount: 0,
    },
    strategyConfig: {
      userId: uid,
      activeStrategy: 'SMC / ICT Institutional',
      enabledIndicators: defaultIndicators,
      preferredPair: 'EUR/USD',
      preferredTimeframe: 'M15',
    },
  };
}

export async function loadTraderWorkspaceData(uid: string): Promise<{
  positions: OpenPosition[];
  tradeHistory: TradeHistoryItem[];
  chatSessions: AiChatSession[];
}> {
  try {
    const posQuery = query(
      collection(db, 'positions'),
      where('userId', '==', uid),
      limit(50),
    );
    const posSnap = await getDocs(posQuery);
    const positions: OpenPosition[] = posSnap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          userId: data.userId,
          accountId: data.accountId,
          pair: data.pair as ForexPair,
          direction: data.direction as TradeDirection,
          orderType: data.orderType as OrderType,
          lotSize: data.lotSize,
          entryPrice: data.entryPrice,
          stopLoss: data.stopLoss,
          takeProfit: data.takeProfit,
          status: data.status,
          strategyTag: data.strategyTag,
          winProbability: data.winProbability,
          createdAtMs:
            data.createdAt instanceof Timestamp ? data.createdAt.toMillis() : Date.now(),
        };
      })
      .filter((p) => p.status !== 'CLOSED')
      .sort((a, b) => b.createdAtMs - a.createdAtMs);

    const histQuery = query(
      collection(db, 'trade_history'),
      where('userId', '==', uid),
      limit(100),
    );
    const histSnap = await getDocs(histQuery);
    const tradeHistory: TradeHistoryItem[] = histSnap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          userId: data.userId,
          pair: data.pair as ForexPair,
          direction: data.direction as TradeDirection,
          lotSize: data.lotSize,
          entryPrice: data.entryPrice,
          exitPrice: data.exitPrice,
          stopLoss: data.stopLoss,
          takeProfit: data.takeProfit,
          realizedPnl: data.realizedPnl,
          pips: data.pips,
          strategyTag: data.strategyTag,
          closedAtMs:
            data.closedAt instanceof Timestamp ? data.closedAt.toMillis() : Date.now(),
        };
      })
      .sort((a, b) => b.closedAtMs - a.closedAtMs);

    const sessQuery = query(
      collection(db, 'ai_chat_sessions'),
      where('userId', '==', uid),
      limit(30),
    );
    const sessSnap = await getDocs(sessQuery);
    const chatSessions: AiChatSession[] = sessSnap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          userId: data.userId,
          title: data.title,
          channelType: data.channelType as ChatChannelType,
          pair: data.pair as ForexPair,
          updatedAtMs:
            data.updatedAt instanceof Timestamp ? data.updatedAt.toMillis() : Date.now(),
        };
      })
      .sort((a, b) => a.title.localeCompare(b.title));

    return { positions, tradeHistory, chatSessions };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'positions');
  }
}

export async function placeOrderTransaction(
  uid: string,
  input: {
    pair: ForexPair;
    direction: TradeDirection;
    orderType: OrderType;
    lotSize: number;
    entryPrice: number;
    stopLoss: number;
    takeProfit: number;
    strategyTag?: string;
    winProbability?: number;
  },
): Promise<OpenPosition> {
  const posId = `pos_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const posRef = doc(db, 'positions', posId);
  const accountRef = doc(db, 'accounts', uid);
  const status = input.orderType === 'MARKET' ? 'OPEN' : 'PENDING';

  try {
    await runTransaction(db, async (tx) => {
      const acctSnap = await tx.get(accountRef);
      if (!acctSnap.exists()) {
        throw new Error('Trading account not found.');
      }
      const currentCount = Number(acctSnap.data().activePositionsCount ?? 0);

      tx.set(posRef, {
        userId: uid,
        accountId: uid,
        pair: input.pair,
        direction: input.direction,
        orderType: input.orderType,
        lotSize: input.lotSize,
        entryPrice: input.entryPrice,
        stopLoss: input.stopLoss,
        takeProfit: input.takeProfit,
        status,
        ...(input.strategyTag ? { strategyTag: input.strategyTag.slice(0, 80) } : {}),
        ...(typeof input.winProbability === 'number'
          ? { winProbability: input.winProbability }
          : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(accountRef, {
        activePositionsCount: currentCount + 1,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `positions/${posId}`);
  }

  return {
    id: posId,
    userId: uid,
    accountId: uid,
    pair: input.pair,
    direction: input.direction,
    orderType: input.orderType,
    lotSize: input.lotSize,
    entryPrice: input.entryPrice,
    stopLoss: input.stopLoss,
    takeProfit: input.takeProfit,
    status,
    strategyTag: input.strategyTag,
    winProbability: input.winProbability,
    createdAtMs: Date.now(),
  };
}

export async function closePositionTransaction(
  uid: string,
  position: OpenPosition,
  exitPrice: number,
  realizedPnl: number,
  pips: number,
): Promise<TradeHistoryItem> {
  const tradeId = `tr_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const posRef = doc(db, 'positions', position.id);
  const histRef = doc(db, 'trade_history', tradeId);
  const accountRef = doc(db, 'accounts', uid);

  try {
    await runTransaction(db, async (tx) => {
      const acctSnap = await tx.get(accountRef);
      if (!acctSnap.exists()) {
        throw new Error('Account not found.');
      }
      const acctData = acctSnap.data();
      const nextBalance = Number(Math.max(0, Number(acctData.balance) + realizedPnl).toFixed(2));
      const nextActive = Math.max(0, Number(acctData.activePositionsCount ?? 1) - 1);
      const nextClosed = Number(acctData.closedTradesCount ?? 0) + 1;

      tx.update(posRef, {
        status: 'CLOSED',
        updatedAt: serverTimestamp(),
      });

      tx.set(histRef, {
        userId: uid,
        pair: position.pair,
        direction: position.direction,
        lotSize: position.lotSize,
        entryPrice: position.entryPrice,
        exitPrice,
        stopLoss: position.stopLoss,
        takeProfit: position.takeProfit,
        realizedPnl,
        pips,
        ...(position.strategyTag ? { strategyTag: position.strategyTag.slice(0, 80) } : {}),
        closedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      });

      tx.update(accountRef, {
        balance: nextBalance,
        activePositionsCount: nextActive,
        closedTradesCount: nextClosed,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `trade_history/${tradeId}`);
  }

  return {
    id: tradeId,
    userId: uid,
    pair: position.pair,
    direction: position.direction,
    lotSize: position.lotSize,
    entryPrice: position.entryPrice,
    exitPrice,
    stopLoss: position.stopLoss,
    takeProfit: position.takeProfit,
    realizedPnl,
    pips,
    strategyTag: position.strategyTag,
    closedAtMs: Date.now(),
  };
}

export async function updateAccountLeverage(uid: string, leverage: number): Promise<void> {
  try {
    await updateDoc(doc(db, 'accounts', uid), {
      leverage,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `accounts/${uid}`);
  }
}

export async function updateStrategyConfig(
  uid: string,
  config: Pick<StrategyConfig, 'activeStrategy' | 'enabledIndicators' | 'preferredPair' | 'preferredTimeframe'>,
): Promise<void> {
  try {
    await updateDoc(doc(db, 'strategy_configs', uid), {
      activeStrategy: config.activeStrategy,
      enabledIndicators: config.enabledIndicators,
      preferredPair: config.preferredPair,
      preferredTimeframe: config.preferredTimeframe,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `strategy_configs/${uid}`);
  }
}

export async function createChatSession(
  uid: string,
  title: string,
  channelType: ChatChannelType,
  pair: ForexPair,
): Promise<AiChatSession> {
  const id = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const cleanTitle = title.trim().slice(0, 80) || 'New Quant Chat';
  try {
    await setDoc(doc(db, 'ai_chat_sessions', id), {
      userId: uid,
      title: cleanTitle,
      channelType,
      pair,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `ai_chat_sessions/${id}`);
  }
  return {
    id,
    userId: uid,
    title: cleanTitle,
    channelType,
    pair,
    updatedAtMs: Date.now(),
  };
}

export async function renameChatSession(sessionId: string, title: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'ai_chat_sessions', sessionId), {
      title: title.trim().slice(0, 80),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `ai_chat_sessions/${sessionId}`);
  }
}

export async function removeChatSession(sessionId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'ai_chat_sessions', sessionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `ai_chat_sessions/${sessionId}`);
  }
}

export async function loadChatMessages(uid: string, sessionId: string): Promise<AiChatMessage[]> {
  const path = `ai_chat_sessions/${sessionId}/messages`;
  try {
    const q = query(
      collection(db, 'ai_chat_sessions', sessionId, 'messages'),
      where('userId', '==', uid),
      limit(100),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data();
        return {
          id: d.id,
          userId: data.userId,
          sessionId: data.sessionId,
          role: data.role,
          content: data.content,
          toolCalls: data.toolCalls as McpToolCallBadge[] | undefined,
          tradeSetup: data.tradeSetup as TradeSetup | undefined,
          createdAtMs:
            data.createdAt instanceof Timestamp ? data.createdAt.toMillis() : Date.now(),
        };
      })
      .sort((a, b) => a.createdAtMs - b.createdAtMs);
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveChatMessage(
  uid: string,
  sessionId: string,
  msg: {
    role: 'user' | 'assistant';
    content: string;
    toolCalls?: McpToolCallBadge[];
    tradeSetup?: TradeSetup;
  },
): Promise<AiChatMessage> {
  const msgId = `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const path = `ai_chat_sessions/${sessionId}/messages/${msgId}`;
  try {
    await setDoc(doc(db, 'ai_chat_sessions', sessionId, 'messages', msgId), {
      userId: uid,
      sessionId,
      role: msg.role,
      content: msg.content.slice(0, 12000),
      ...(msg.toolCalls && msg.toolCalls.length > 0
        ? { toolCalls: msg.toolCalls.slice(0, 12) }
        : {}),
      ...(msg.tradeSetup ? { tradeSetup: msg.tradeSetup } : {}),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  return {
    id: msgId,
    userId: uid,
    sessionId,
    role: msg.role,
    content: msg.content,
    toolCalls: msg.toolCalls,
    tradeSetup: msg.tradeSetup,
    createdAtMs: Date.now(),
  };
}
