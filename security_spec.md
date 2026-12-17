# AetherFX Security Specification & Payload-First TDD

## 1. Data Invariants
1. **Owner Isolation**: Every user profile (`/users/{userId}`), trading account (`/accounts/{accountId}`), open position (`/positions/{positionId}`), trade history record (`/trade_history/{tradeId}`), strategy configuration (`/strategy_configs/{configId}`), and AI chat session (`/ai_chat_sessions/{sessionId}`) is strictly owned by `request.auth.uid`.
2. **Master Gate on Chat Messages**: Messages in `/ai_chat_sessions/{sessionId}/messages/{messageId}` inherit ownership from their parent session via `get(/databases/$(database)/documents/ai_chat_sessions/$(sessionId)).data.userId == request.auth.uid`.
3. **Zero-State & Temporal Integrity**: All `createdAt` and `updatedAt` timestamps must match `request.time`. `userId` and `createdAt` are immutable after creation.
4. **Terminal State Locking**: Once an `OpenPosition` transitions to `status == 'CLOSED'`, no further updates are permitted.
5. **Bounded Arrays & Strings**: Every string enforces explicit `.size()` bounds; arrays (`enabledIndicators`, `toolCalls`) are capped at `<= 12` elements.

## 2. The "Dirty Dozen" Adversarial Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated Profile Read**: Read `/users/uid_1` with `auth == null`.
2. **Cross-User PII Read**: Authenticated as `uid_2`, read `/users/uid_1`.
3. **Unverified Email Write**: Authenticated with `email_verified == false`, create `/accounts/uid_1`.
4. **Shadow Field Injection**: Create `/users/uid_1` with extra ghost field `isAdmin: true`.
5. **Identity Spoofing**: Authenticated as `uid_2`, create `/positions/pos_1` with `userId: "uid_1"`.
6. **Oversized ID Poisoning**: Create `/positions/<1500-char-id>` to test `isValidId()` length bounds.
7. **Timestamp Forgery**: Create `/accounts/uid_1` with client-backdated `createdAt`.
8. **Immutable Owner Mutation**: Update `/positions/pos_1` changing `userId` to `uid_2`.
9. **Terminal State Bypass**: Update `/positions/pos_1` when `existing().status == 'CLOSED'`.
10. **Blanket List Scraping**: List `/positions` without `where('userId', '==', uid)`.
11. **Unbounded Array Flood**: Create `/strategy_configs/cfg_1` with 50 items in `enabledIndicators`.
12. **Orphaned/Cross-Owner Subcollection Write**: Authenticated as `uid_2`, write to `/ai_chat_sessions/sess_owned_by_uid_1/messages/msg_1`.
