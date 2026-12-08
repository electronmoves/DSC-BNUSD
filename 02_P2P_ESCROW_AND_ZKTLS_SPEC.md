# 02 — Non-Custodial P2P INR (UPI) ↔ BNUSD Escrow & zkTLS Specification (`P2PEscrow.sol`)

> **Document ID:** `BNUSD-SPEC-02` | **Requirements Covered:** `R2`, `R5` (Escrow/Arbitration Boundaries), `R6` (Bilingual English + Hinglish)
> **Target Network:** BNB Smart Chain (Phase 1: Chapel Testnet Chain ID `97`; Phase 2: BSC Mainnet Chain ID `56`, Pascal/Fermi hardfork ~0.45s blocks, `EIP-1153` transient storage, `EIP-7702`)
> **Scope & Honesty Principle:** Engineering specification document ONLY (no executable source files). All cryptographic and protocol mechanisms adhere to standards-based primitives and state explicit impossibility boundaries with **zero "unbreakable" claims**.
> **Authoritative Cross-References:** `PROJECT.md` (Interface Contracts & Core System Invariants), `01_BNUSD_STABLECOIN_SPEC.md` (`BNUSD.sol`, `MintRedeem.sol`, `RelayerForwarder.sol`), `03_CRYPTOGRAPHY_AND_KEY_MANAGEMENT_SPEC.md` (`ML-KEM-1024`, `ML-DSA-87`, `PQGuard.sol`), `04_THREAT_MODEL_19_VULN_AND_COMPLIANCE.md` (19-Vulnerability Matrix & India FIU-IND/PMLA/194S Compliance).

---

## 0. Executive Architectural Summary & Bilingual Reading Guide

### A. Formal Engineering Specification (English)

`P2PEscrow.sol` implements a non-custodial, asymmetric fiat-to-crypto escrow connecting **BNUSD Sellers** (holding BEP-20 `BNUSD` on BSC) with **Zero-Crypto Buyers** (`0 BNUSD`, `0 USDT`, `0 BNB`) paying Indian Rupees (INR) via NPCI UPI rails.

Core design mandates satisfied across this specification:
1. **10-State Deterministic Finite State Machine:** Strict lifecycle across `OPEN`, `LOCKED`, `PAID_PENDING_VERIFY`, `HOLD_BANK_SETTLEMENT`, `DISPUTED`, `SETTLED`, `RESOLVED_TO_BUYER`, `RESOLVED_TO_SELLER`, `EXPIRED_REFUNDED`, and `CANCELLED` with six canonical timers (`T_pay`, `T_reclaim_grace`, `T_verify`, `T_bank_hold`, `T_evidence`, `T_jury_vote`), bounded appeal window `T_appeal = 24 hours`, and block-rate-gated `postOutageGraceWindow` (`30 minutes` via `_trackChainLiveness()`).
2. **Zero Buyer Crypto Deposit & MAD Rejection:** Buyers post `0` crypto collateral; gasless meta-transactions route through `RelayerForwarder.sol` (`ERC2771Forwarder` / `EIP-2771`) + `BNUSD.sol` (`ERC20Permit` `EIP-2612` + `ERC2771Context`). Any optional post-settlement relayer fee is strictly bounded by `order.relayerFeeCapBnusd <= maxRelayerFeeBnusd` and paid exclusively to `order.relayerFeeRecipient` bound at `lockOrder()`. Double-deposit Mutually Assured Destruction (MAD) schemes are formally rejected.
3. **Trustless Verification Path (Phase 1 → Phase 2):** Phase 1 uses cooperative Seller release + `blocknexa.in` verified rails / RBI Account Aggregator (AA) signed attestations (`ECDSA` + `ML-DSA-87`) + blind staked `ArbitratorRegistry.sol` fallback. Phase 2 upgrades primary settlement to on-chain `IZkTlsVerifier` (Reclaim Protocol / TLSNotary) + RBI AA, pinning `pinnedZkTlsVerifier` at `createOrder()` so upgrades never retroactively mutate active orders.
4. **Elimination of Manual Founder Video Review:** Zero discretionary founder review of screen recordings or DOM screenshots; disputes resolve via `ArbitratorRegistry.sol` (`3-of-5` commit-reveal staked jury, `T_appeal = 24h` bounded appeal to a fresh `5-of-7` supermajority meta-jury, and `redrawQuorumOrFallback()` guaranteeing deterministic resolution with zero stranding).
5. **Strict Non-Custodial Boundary with `blocknexa.in`:** `blocknexa.in` enforces FIU-IND/PMLA KYC, VPA name-matching, Section 194S `1% TDS`, and its 9 backend financial controls, while holding **zero** admin withdrawal or unilateral clawback privileges over `P2PEscrow.sol` funds.

### B. Asaan Samajh / Hinglish Walkthrough
- **Kya Problem Hai?** India mein jab naya user UPI se `BNUSD` kharidna chahta hai, uske wallet mein na `BNB` gas hoti hai aur na hi security deposit ke liye crypto. Purane P2P platforms mein ya toh founder manually bank video check karta hai (jo fake ho sakti hai), ya dono parties se double-deposit (MAD) mangte hain (jo new user ko block karta hai aur extortion ka rasta kholta hai).
- **Protocol Kaise Bachata Hai?** `P2PEscrow.sol` sirf Seller ka `BNUSD` smart contract mein lock karta hai; Buyer ko `0` crypto deposit aur `0 BNB` gas lagti hai (`RelayerForwarder.sol` + `EIP-2612`/`EIP-2771`). Timeouts chhote aur asymmetric hain (`15 minutes` pre-payment lock), har UTR ka global on-chain nullifier banta hai taaki replay na ho sake, aur disputes `ArbitratorRegistry.sol` ki blind staked jury (`3-of-5` + `24h` `5-of-7` appeal + deterministic fallback) ya Phase 2 `zkTLS` proof se settle hote hain.
- **Impossibility / Sach Kya Hai?** Smart contract BSC blockchain ke bahar NPCI/bank ledger ko direct nahi dekh sakta (**Fiat Oracle Problem**), aur na hi Solidity police NCRP lien ya bank chargeback ko rok sakti hai. Isliye crypto escrow ko off-chain `blocknexa.in` KYC/VPA name-matching aur honest risk limits ke saath joda gaya hai—koi bhi mechanism "100% unbreakable" nahi hai.

### C. Quick Verification Check
`Invariant: P2PEscrow.sol holds zero buyer crypto collateral, never allows admin clawback, bounds every DISPUTED path with T_appeal and deterministic fallback, and pins every active order's settlement rules at creation.`

---

## 1. Exact Finite State Machine (`P2PEscrow.sol` + Off-Chain/zkTLS Layer)

### A. Formal Engineering Specification (English)

#### 1.1 Canonical 10-State Enum & State Transition Diagram

Per `PROJECT.md` § Interface Contracts, `P2PEscrow.sol` defines exactly **10 states** (`5` active/transient states and `5` terminal states):

- **Active / Non-Terminal States:**
  1. `OPEN`: Seller has deposited `amountBnusd` into `P2PEscrow.sol`; order awaits a qualified Buyer.
  2. `LOCKED`: A Buyer (`buyer` / `buyerRecipient`) has locked the order (`0` buyer deposit); Seller's encrypted VPA is transmitted to Buyer; `T_pay` countdown is active.
  3. `PAID_PENDING_VERIFY`: Buyer has submitted a 12-digit UPI `utrHash` commitment before effective reclaim time; awaits Seller cooperative release, `IZkTlsVerifier` proof, or `T_verify` expiry.
  4. `HOLD_BANK_SETTLEMENT`: Submitted UPI proof/attestation reports `PENDING_DEEMED` / `INITIATED` / `DEEMED` status; release is strictly blocked pending NPCI `T+1`–`T+5` final bank credit (`SUCCESS_COMPLETED`) or reversal.
  5. `DISPUTED`: Escalated to `ArbitratorRegistry.sol` due to Seller non-release (without valid zkTLS settlement), Seller contradiction proof, or unresolved `HOLD_BANK_SETTLEMENT` expiry. Sub-stages (initial `3-of-5` vote, `T_appeal` hold, `5-of-7` appeal vote, 1-time redraw) execute inside `DISPUTED` before `claimDisputePayout()` or `redrawQuorumOrFallback()` transitions to a terminal resolution state.
- **Terminal States (Irreversible; `amountBnusd` escrow balance for `orderId` == `0`):**
  6. `SETTLED`: `amountBnusd` transferred to `buyerRecipient` (minus optional capped relayer fee paid strictly to `order.relayerFeeRecipient`); `utrNullifier` & `utrHash` permanently burned.
  7. `RESOLVED_TO_BUYER`: `ArbitratorRegistry.sol` jury ruled for Buyer (or deterministic fallback resolved for Buyer with unconsumed UTR); `amountBnusd` transferred to `buyerRecipient` (net of optional capped fee to `order.relayerFeeRecipient`); `utrNullifier` & `utrHash` permanently burned.
  8. `RESOLVED_TO_SELLER`: `ArbitratorRegistry.sol` jury ruled for Seller (or deterministic fallback / concurrent UTR consumption resolved for Seller); `amountBnusd` refunded to `seller`.
  9. `EXPIRED_REFUNDED`: Buyer failed to mark paid before `sellerReclaimAt` (and `postOutageGraceEnd`), or NPCI reversal/expiry confirmed from `HOLD_BANK_SETTLEMENT`; `amountBnusd` refunded to `seller`.
  10. `CANCELLED`: Seller cancelled an untaken `OPEN` order before any Buyer locked it; `amountBnusd` refunded to `seller`.

```text
                                  createOrder()
                                  [Seller locks X BNUSD]
                                           |
                                           v
              cancelOrder()           +---------+
     +--------------------------------|  OPEN   |
     |        [Seller only]           +---------+
     v                                     |
+-----------+                              | lockOrder() [0 Buyer Deposit,
| CANCELLED |                              |  KYC/cooldown check, bind relayer,
| (Terminal)|                              |  encrypt VPA]
+-----------+                              v
                                      +---------+  reclaimExpired()
                                      | LOCKED  |----------------------------+
                                      +---------+  [t >= sellerReclaimAt     |
                                           |        && t >= postOutageGrace] |
                                           | markPaid(utrHash, ...)          |
                                           | [t < effectiveReclaimAt]        |
                                           v                                 v
   sellerRelease() /              +---------------------+             +------------------+
   settleWithZkTls() /            | PAID_PENDING_VERIFY |             | EXPIRED_REFUNDED |
   finalizeRelease()              +---------------------+             |    (Terminal)    |
   [!usedUtr*]                         |            |                 +------------------+
     |                                 |            |                        ^
     |         reportBankPending()     |            |                        |
     |         [PENDING_DEEMED / AA]   |            | escalateDispute()      |
     |                                 v            | [Buyer >= confirm +    |
     |                        +--------------------+   postOutageGrace, or   |
     |                        |HOLD_BANK_SETTLEMENT|   Seller contradiction] |
     |                        +--------------------+                         |
     |                           |       |         |                         |
     |    settleWithZkTls() /    |       |         +--- refundReversedUpi() -+
     |    sellerRelease()        |       |              [FAILED_REVERSED or
     |    [SUCCESS, !usedUtr*]   |       |               t >= max(bankHold,
     |                           |       |               postOutageGrace)]
     v                           |       | escalateDispute()
+-----------+                    |       | [t >= max(bankHold, postOutageGrace)]
|  SETTLED  |<-------------------+       v
| (Terminal)|                       +----------+ <--+
+-----------+                       | DISPUTED |    | finalizeInitialRuling() [T_appeal=24h]
                                    +----------+ ---+ escalateAppeal() [5-of-7, < appealDeadline]
                                     |        |     | finalizeAppealRuling() [5-of-7]
     claimDisputePayout() [BUYER &   |        |     | redrawQuorumOrFallback() [redrawCount==0]
     !usedUtr*] OR                   |        |     | claimDisputePayout() [SELLER or UTR spent]
     redrawQuorumOrFallback()        |        |     | OR redrawQuorumOrFallback() [max redraw -> SELLER]
     [max redraw -> BUYER]           |        |     |
            |                        |        |     |
            v                        |        v     |
   +-------------------+             |   +--------------------+
   | RESOLVED_TO_BUYER |             |   | RESOLVED_TO_SELLER |
   |    (Terminal)     |             |   |     (Terminal)     |
   +-------------------+             |   +--------------------+
                                     +----------------------------------------+
```

#### 1.2 Storage Schema & Interface Specification (Markdown ABI Spec)

> *Note: Shown in interface-specification notation only per R6 deliverable rules; no `.sol` source artifacts are generated.*

```text
enum OrderState {
    OPEN,                   // 0
    LOCKED,                 // 1
    PAID_PENDING_VERIFY,    // 2
    HOLD_BANK_SETTLEMENT,   // 3
    DISPUTED,               // 4
    SETTLED,                // 5 (terminal)
    RESOLVED_TO_BUYER,      // 6 (terminal)
    RESOLVED_TO_SELLER,     // 7 (terminal)
    EXPIRED_REFUNDED,       // 8 (terminal)
    CANCELLED               // 9 (terminal)
}

struct EscrowOrder {
    uint256 orderId;
    address seller;
    address buyer;                   // EIP-2771 _msgSender() of lockOrder
    address buyerRecipient;          // Destination wallet for BNUSD (usually == buyer)
    address relayerFeeRecipient;     // Bound in lockOrder(); 0x0 or whitelisted collector / relayerTreasury
    uint256 amountBnusd;             // 18-decimal BNUSD locked (must be >= MIN_ESCROW_BNUSD)
    uint256 amountInrPaise;          // Exact INR amount in paise (1 INR = 100 paise)
    bytes32 sellerVpaHash;           // keccak256(abi.encodePacked(normalizedVpa, vpaSalt))
    bytes32 buyerKycBindingHash;     // Salted hash of KYC tier / payer-name attestation
    bytes8  shortOrderId;            // Used in UPI memo: "BNX-" + hex(shortOrderId)
    address pinnedZkTlsVerifier;     // Pinned at createOrder(); immutable for order lifetime
    OrderState state;
    uint64  createdAt;
    uint64  lockedAt;
    uint64  paymentDeadline;         // lockedAt + T_pay (15 min)
    uint64  sellerReclaimAt;         // paymentDeadline + T_reclaim_grace (5 min)
    uint64  confirmDeadline;         // paidMarkedAt + T_verify (30 min)
    uint64  bankHoldDeadline;        // holdStartedAt + T_bank_hold (24h, cfg up to 120h)
    uint64  evidenceDeadline;        // disputedAt + T_evidence (24h)
    uint64  juryVoteDeadline;        // evidenceDeadline + T_jury_vote (48h; extended on appeal/redraw)
    uint64  appealDeadline;          // initialRulingAt + T_appeal (24h); 0 until initial ruling
    bytes32 utrHash;                 // keccak256(abi.encodePacked(normalized12DigitUtr))
    bytes32 utrNullifier;            // keccak256(abi.encode(utrHash, sellerVpaHash, amountInrPaise))
    uint256 relayerFeeCapBnusd;      // Max BNUSD fee deductible on release (bound in lockOrder() <= maxRelayerFeeBnusd)
    uint256 disputeId;               // ArbitratorRegistry dispute identifier if DISPUTED
}

// Global Storage & Registry Bindings in P2PEscrow.sol
BNUSD public immutable bnusdToken;
address public defaultZkTlsVerifier;         // Timelock-updatable; affects FUTURE orders only
IArbitratorRegistry public arbitratorRegistry;
address public trustedAttestorRegistry;      // Phase 1 ECDSA + ML-DSA-87 ramp/AA attestors
address public relayerTreasury;              // Governance-registered default relayer fee collector
uint256 public maxRelayerFeeBnusd;           // Protocol-wide cap on per-order relayer fee deduction
uint256 public maxOrderValueBnusd;           // Enforced < ArbitratorRegistry.totalActiveSlashableStake()
bool    public newOrdersPaused;              // 2-of-3 PauseGuardian can pause NEW orders ONLY

mapping(address => bool) public authorizedRelayerCollectors; // Whitelisted RelayerForwarder fee recipients

// Replay & Sybil Anti-Griefing State
mapping(uint256 => EscrowOrder) public orders;
mapping(bytes32 => bool) public usedUtrNullifiers; // keccak256(abi.encode(utrHash, sellerVpaHash, amountInrPaise))
mapping(bytes32 => bool) public usedUtrGlobal;     // keccak256(normalizedUtr) - global single-use guarantee
mapping(address => uint256) public activeBuyerOrderCount; // Enforces max 1 active order per buyer
mapping(address => uint64)  public buyerCooldownUntil;    // Exponential cooldown on unpaid expiries

// BSC Outage Liveness Protection (Block-Rate Gated, Single-Trigger Non-Re-Pushing)
uint64  public lastBlockTime;                // Timestamp of last observed state-changing tx
uint64  public lastBlockNumber;              // Block number of last observed state-changing tx
uint64  public postOutageGraceEnd;           // Set to block.timestamp + 30m ONLY on real chain stall

// Internal Liveness Tracker (invoked at start of state-changing functions & permissionless syncChainLiveness())
function _trackChainLiveness() internal returns (bool newlyActivated) {
    if (lastBlockTime != 0) {
        uint256 dt = block.timestamp > lastBlockTime ? block.timestamp - lastBlockTime : 0;
        uint256 db = block.number > lastBlockNumber ? block.number - lastBlockNumber : 1;
        // Trigger ONLY if >180s elapsed AND implied avg block time > 5s (>10x BSC Fermi 0.45s),
        // AND not already inside an active grace window (single-trigger non-re-pushing guard).
        if (dt > 180 && (dt / db) > 5 && block.timestamp >= postOutageGraceEnd) {
            postOutageGraceEnd = uint64(block.timestamp + 30 minutes);
            emit OutageGraceActivated(postOutageGraceEnd, dt, db);
            newlyActivated = true;
        }
    }
    lastBlockTime = uint64(block.timestamp);
    lastBlockNumber = uint64(block.number);
}
```

#### 1.3 Canonical Timers & BSC Outage Liveness Protection

All timers below match `PROJECT.md` § Interface Contracts and add bounded appeal and block-rate-gated outage handling:

| Timer Identifier | Canonical Duration | Anchor / Formula | Operational Purpose |
|---|---|---|---|
| `T_pay` | `15 minutes` (`900s`) | `paymentDeadline = lockedAt + 15 minutes` | Bounds `0`-crypto Buyer pre-payment lock so unpaying griefers cannot stall Seller liquidity. |
| `T_reclaim_grace` | `5 minutes` (`300s`) | `sellerReclaimAt = paymentDeadline + 5 minutes` | Grace buffer protecting a genuine Buyer submitting `markPaid()` near `paymentDeadline` from Seller reclaim front-running. |
| `T_verify` | `30 minutes` (`1800s`) | `confirmDeadline = paidMarkedAt + 30 minutes` | Window for Seller cooperative release (`sellerRelease`) or cryptographic contradiction proof after UTR commitment. |
| `T_bank_hold` | `24 hours` (configurable up to `120 hours` / `T+1`–`T+5`) | `bankHoldDeadline = holdStartedAt + T_bank_hold` | Bounded hold when UPI status is `PENDING_DEEMED` / `INITIATED` / `DEEMED`, aligned with NPCI `T+1`–`T+5` auto-reversal SLA. |
| `T_evidence` | `24 hours` (`86400s`) | `evidenceDeadline = disputedAt + 24 hours` | Window for Buyer and Seller to upload encrypted redacted bank/AA/zkTLS evidence bundles to `ArbitratorRegistry.sol`. |
| `T_jury_vote` | `48 hours` (`172800s`) | `juryVoteDeadline = evidenceDeadline + 48 hours` | Combined commit (`24h`) + reveal (`24h`) voting window for the blind `3-of-5` (or `5-of-7` appeal / 1-time redraw) jury. |
| `T_appeal` | `24 hours` (`86400s`) | `appealDeadline = initialRulingAt + 24 hours` | Bounded post-ruling hold before `claimDisputePayout()` executes on an initial `3-of-5` ruling, enabling `escalateAppeal()` (`5-of-7`). |
| `postOutageGraceWindow` | `30 minutes` (`1800s`) | Activated if `dt > 180s && dt / max(1, block.number - lastBlockNumber) > 5s && block.timestamp >= postOutageGraceEnd` | On genuine BSC validator/chain stall (`>5s/block` average vs `~0.45s` Fermi baseline), sets `postOutageGraceEnd = block.timestamp + 30m` once without re-pushing on subsequent calls. Enforced on `reclaimExpired()`, `PAID_PENDING_VERIFY -> escalateDispute()`, and `HOLD_BANK_SETTLEMENT` deadline exits (`refundReversedUpi()` expiry branch and `escalateDispute()`). |

**Why Block-Rate Gating Prevents Self-DoS:** On healthy BSC Fermi (`~0.45s/block`), `5 minutes` of zero `P2PEscrow` transactions produces `dt = 300s` and `db ≈ 667` blocks (`dt / db ≈ 0.45s <= 5s`), so `_trackChainLiveness()` does **not** trigger `postOutageGraceEnd`. Only an actual BSC consensus halt (`dt > 180s` with `dt / db > 5s`) activates the 30-minute window. Furthermore, in `reclaimExpired()` (and deadline-gated exits), if `_trackChainLiveness()` detects a *new* stall in that very call (`newlyActivated == true`), the function persists `postOutageGraceEnd`, `lastBlockTime`, and `lastBlockNumber` and **returns early without reverting**—ensuring the grace extension is recorded on-chain instead of being rolled back.

#### 1.4 Exhaustive State Transition Table

| From State | Trigger / Function | Caller Auth | Exact Guards & Preconditions | State & Balance Mutations | Events Emitted | To State |
|---|---|---|---|---|---|---|
| `(none)` | `createOrder(amountBnusd, amountInrPaise, sellerVpaHash, permitSig)` | Seller (direct or via `RelayerForwarder`) | `!newOrdersPaused`; `amountBnusd >= MIN_ESCROW_BNUSD`; `amountBnusd <= maxOrderValueBnusd`; `amountInrPaise > 0`; `sellerVpaHash != 0`; `ArbitratorRegistry.isHealthyCoverage(amountBnusd)`. | Calls `_trackChainLiveness()`; transfers `amountBnusd` from `seller` to `P2PEscrow` via `EIP-2612 permit` + `transferFrom`; assigns `pinnedZkTlsVerifier = defaultZkTlsVerifier`; generates `bytes8 shortOrderId`. | `OrderCreated(orderId, seller, amountBnusd, amountInrPaise, sellerVpaHash, shortOrderId, pinnedZkTlsVerifier)` | `OPEN` |
| `OPEN` | `cancelOrder(orderId)` | `order.seller` (`_msgSender()`) | `order.state == OPEN`. | Calls `_trackChainLiveness()`; sets `state = CANCELLED`; transfers `amountBnusd` back to `seller`. | `OrderCancelled(orderId, seller)` | `CANCELLED` |
| `OPEN` | `lockOrder(orderId, buyerRecipient, buyerEncPubKey, kycProof, relayerFeeRecipient, relayerFeeCapBnusd)` | Buyer (via `RelayerForwarder` or EOA) | `!newOrdersPaused`; `order.state == OPEN`; `buyerRecipient != 0`; `activeBuyerOrderCount[buyer] == 0`; `block.timestamp >= buyerCooldownUntil[buyer]`; valid off-chain KYC/rate-limit attestation; `relayerFeeCapBnusd <= maxRelayerFeeBnusd`; (`relayerFeeCapBnusd == 0 && relayerFeeRecipient == address(0)`) OR (`authorizedRelayerCollectors[relayerFeeRecipient] || relayerFeeRecipient == relayerTreasury`); Buyer `EIP-712` signature binds `(relayerFeeRecipient, relayerFeeCapBnusd)`; `0` buyer crypto deposit. | Calls `_trackChainLiveness()`; sets `buyer`, `buyerRecipient`, `relayerFeeRecipient`, `relayerFeeCapBnusd`, `lockedAt = now`, `paymentDeadline = now + 15m`, `sellerReclaimAt = now + 20m`, `state = LOCKED`; sets `activeBuyerOrderCount[buyer] = 1`; triggers encrypted VPA delivery to `buyerEncPubKey`. | `OrderLocked(orderId, buyer, buyerRecipient, relayerFeeRecipient, relayerFeeCapBnusd, paymentDeadline, sellerReclaimAt, buyerEncPubKey)` | `LOCKED` |
| `LOCKED` | `markPaid(orderId, utrHash, proofHint)` | `order.buyer` (or Relayer) | `_trackChainLiveness()` runs first; `order.state == LOCKED`; `block.timestamp < max(order.sellerReclaimAt, postOutageGraceEnd)`; `utrHash != 0`; `!usedUtrGlobal[utrHash]`; `!usedUtrNullifiers[computeNullifier(utrHash, sellerVpaHash, amountInrPaise)]`. | Sets `utrHash`, `utrNullifier`, `confirmDeadline = now + 30m`, `state = PAID_PENDING_VERIFY`. *(Nullifier is checked here and permanently burned atomically on settlement).* | `PaymentMarked(orderId, buyer, utrHash, confirmDeadline)` | `PAID_PENDING_VERIFY` |
| `LOCKED` | `reclaimExpired(orderId)` | `order.seller` or Permissionless Keeper | Calls `_trackChainLiveness()`: if `newlyActivated`, persists `postOutageGraceEnd` and **returns early without reverting**. Otherwise requires `order.state == LOCKED`; `block.timestamp >= order.sellerReclaimAt`; `block.timestamp >= postOutageGraceEnd`. | Sets `state = EXPIRED_REFUNDED`; sets `activeBuyerOrderCount[buyer] = 0`; updates exponential `buyerCooldownUntil[buyer]` (`1h -> 24h -> 7d`); refunds `amountBnusd` to `seller`. | `OutageGraceActivated(...)` (if stall) OR `OrderExpiredRefunded(orderId, seller, buyer)` | `EXPIRED_REFUNDED` *(or `LOCKED` if newly stalled)* |
| `PAID_PENDING_VERIFY` | `sellerRelease(orderId)` | `order.seller` | `order.state == PAID_PENDING_VERIFY`; `!usedUtrGlobal[order.utrHash] && !usedUtrNullifiers[order.utrNullifier]` (reverts with `UtrAlreadyConsumed()` if already spent). | Calls `_trackChainLiveness()`; atomically sets `state = SETTLED`, `usedUtrNullifiers[utrNullifier] = true`, `usedUtrGlobal[utrHash] = true`, `activeBuyerOrderCount[buyer] = 0`; computes `fee` (`0` if `relayerFeeRecipient == address(0)`, else accrued sponsored gas fee `<= order.relayerFeeCapBnusd`); transfers `amountBnusd - fee` to `buyerRecipient` and `fee` strictly to `order.relayerFeeRecipient`. | `OrderSettled(orderId, buyerRecipient, utrHash, SettlementMode.COOPERATIVE)` | `SETTLED` |
| `PAID_PENDING_VERIFY` | `settleWithZkTls(orderId, zkTlsProof)` | Permissionless (Buyer/Relayer/Any) | `order.state == PAID_PENDING_VERIFY`; `pinnedZkTlsVerifier != address(0)`; `IZkTlsVerifier(pinnedZkTlsVerifier).verifyPaymentProof(zkTlsProof, sellerVpaHash, amountInrPaise, lockedAt, sellerReclaimAt, shortOrderId, utrHash) == VERIFIED_SUCCESS`; `!usedUtrGlobal[order.utrHash] && !usedUtrNullifiers[order.utrNullifier]`. | Calls `_trackChainLiveness()`; sets `state = SETTLED`, `usedUtrNullifiers[utrNullifier] = true`, `usedUtrGlobal[utrHash] = true`, `activeBuyerOrderCount[buyer] = 0`; transfers `amountBnusd - fee` to `buyerRecipient` and `fee <= order.relayerFeeCapBnusd` strictly to `order.relayerFeeRecipient` (if relayed). | `OrderSettled(orderId, buyerRecipient, utrHash, SettlementMode.ZKTLS)` | `SETTLED` |
| `PAID_PENDING_VERIFY` | `finalizeRelease(orderId, attestProof)` | Permissionless | `order.state == PAID_PENDING_VERIFY`; `attestProof` is verified `SUCCESS_COMPLETED` AA/bank attestation via `trustedAttestorRegistry` (`ECDSA` + `ML-DSA-87`) matching `(orderId, utrHash, sellerVpaHash, amountInrPaise, lockedAt, shortOrderId)` **AND** (`block.timestamp >= confirmDeadline` OR instant AA finality enabled); `!usedUtrGlobal[order.utrHash] && !usedUtrNullifiers[order.utrNullifier]`. | Calls `_trackChainLiveness()`; sets `state = SETTLED`, burns `usedUtrNullifiers` & `usedUtrGlobal`, sets `activeBuyerOrderCount[buyer] = 0`; transfers `amountBnusd - fee` to `buyerRecipient` and `fee <= order.relayerFeeCapBnusd` strictly to `order.relayerFeeRecipient` (if relayed). | `OrderSettled(orderId, buyerRecipient, utrHash, SettlementMode.FINALIZED_ATTESTATION)` | `SETTLED` |
| `PAID_PENDING_VERIFY` | `reportBankPending(orderId, pendingProof)` | Buyer, Seller, or Trusted Attestor | `order.state == PAID_PENDING_VERIFY`; `pendingProof` verifies either via `IZkTlsVerifier(order.pinnedZkTlsVerifier)` returning `ProofPaymentStatus.PENDING_DEEMED` matching order fields OR via `trustedAttestorRegistry` (`ECDSA` + `ML-DSA-87` attestation) confirming `PENDING` / `INITIATED` / `DEEMED` for `order.utrHash`. | Calls `_trackChainLiveness()`; sets `state = HOLD_BANK_SETTLEMENT`, `bankHoldDeadline = now + T_bank_hold` (default `24h`, max `120h`). | `OrderHeldBankSettlement(orderId, utrHash, bankHoldDeadline)` | `HOLD_BANK_SETTLEMENT` |
| `HOLD_BANK_SETTLEMENT` | `settleWithZkTls(orderId, successProof)` / `sellerRelease(orderId)` | Permissionless (`zkTLS`) / Seller (`sellerRelease`) | `order.state == HOLD_BANK_SETTLEMENT`; verified `SUCCESS_COMPLETED` status (`zkTLS`) or Seller confirmation (`sellerRelease`); `!usedUtrGlobal[order.utrHash] && !usedUtrNullifiers[order.utrNullifier]` (reverts `UtrAlreadyConsumed()` on `sellerRelease` if concurrently spent). | Calls `_trackChainLiveness()`; sets `state = SETTLED`, burns `usedUtrNullifiers` & `usedUtrGlobal`, clears `activeBuyerOrderCount[buyer] = 0`; transfers `amountBnusd - fee` to `buyerRecipient` and `fee <= order.relayerFeeCapBnusd` strictly to `order.relayerFeeRecipient`. | `OrderSettled(orderId, buyerRecipient, utrHash, mode)` | `SETTLED` |
| `HOLD_BANK_SETTLEMENT` | `refundReversedUpi(orderId, reversalProof)` | Seller or Trusted Attestor | Calls `_trackChainLiveness()`; `order.state == HOLD_BANK_SETTLEMENT`; verified NPCI `FAILED_REVERSED` proof (via `pinnedZkTlsVerifier` or `trustedAttestorRegistry` `ECDSA` + `ML-DSA-87`) **OR** expiry branch: (`block.timestamp >= order.bankHoldDeadline && block.timestamp >= postOutageGraceEnd && nonCreditProofValid`; if `newlyActivated` on expiry branch, persists `postOutageGraceEnd` and returns early without reverting). | Sets `state = EXPIRED_REFUNDED`; clears `activeBuyerOrderCount[buyer] = 0`; refunds `amountBnusd` to `seller`. | `OrderExpiredRefunded(orderId, seller, buyer)` | `EXPIRED_REFUNDED` |
| `HOLD_BANK_SETTLEMENT` | `escalateDispute(orderId, evidenceHash)` | Buyer or Seller | Calls `_trackChainLiveness()`: if `newlyActivated`, persists `postOutageGraceEnd` and returns early without reverting. Requires `order.state == HOLD_BANK_SETTLEMENT`; `block.timestamp >= order.bankHoldDeadline && block.timestamp >= postOutageGraceEnd`; no conclusive reversal/success settlement occurred. | Calls `ArbitratorRegistry.openDispute(orderId, seller, buyer, amountBnusd, evidenceHash)`; sets `state = DISPUTED`, `evidenceDeadline = now + 24h`, `juryVoteDeadline = now + 72h`, `appealDeadline = 0`. | `OrderDisputed(orderId, disputeId, _msgSender())` | `DISPUTED` |
| `PAID_PENDING_VERIFY` | `escalateDispute(orderId, evidenceHash)` | Buyer (`t >= confirmDeadline`) OR Seller (anytime in state with contradiction hash) | Calls `_trackChainLiveness()`; `order.state == PAID_PENDING_VERIFY`; if caller is Buyer, if `newlyActivated` returns early persisting grace, else requires `block.timestamp >= order.confirmDeadline && block.timestamp >= postOutageGraceEnd`; if caller is Seller, requires `evidenceHash != 0`. | Calls `ArbitratorRegistry.openDispute(...)`; sets `state = DISPUTED`, `evidenceDeadline = now + 24h`, `juryVoteDeadline = now + 72h`, `appealDeadline = 0`. | `OrderDisputed(orderId, disputeId, _msgSender())` | `DISPUTED` |
| `DISPUTED` | `finalizeInitialRuling(orderId)` | Permissionless | `order.state == DISPUTED`; `!case.appealed`; `case.provisionalWinner == NONE`; (`all 5 initial jurors revealed` OR `block.timestamp >= case.revealDeadline`); `max(votesBuyer, votesSeller) >= 3` (`3-of-5` quorum met). | Calls `_trackChainLiveness()`; records `case.provisionalWinner` in `{BUYER, SELLER}`; sets `order.appealDeadline = now + T_appeal` (`+ 24h`); remains in `DISPUTED`. | `InitialRulingRecorded(orderId, disputeId, provisionalWinner, appealDeadline)` | `DISPUTED` |
| `DISPUTED` | `escalateAppeal(orderId)` | `order.buyer` or `order.seller` | `order.state == DISPUTED`; `case.provisionalWinner != NONE`; `!case.appealed`; `block.timestamp < order.appealDeadline`; caller posts `appealBondBnusd`. | Calls `_trackChainLiveness()`; locks `appealBondBnusd`; sets `case.appealed = true`, `jurySize = 7`, `quorumRequired = 5`, `redrawCount = 0`; draws fresh `7` jurors (`5-of-7` meta-jury); sets `commitDeadline = now + 24h`, `revealDeadline = now + 48h`, `juryVoteDeadline = revealDeadline`. | `DisputeAppealed(orderId, disputeId, _msgSender(), juryVoteDeadline)` | `DISPUTED` |
| `DISPUTED` | `finalizeAppealRuling(orderId)` | Permissionless | `order.state == DISPUTED`; `case.appealed == true`; `!case.rulingFinalized`; (`all 7 jurors revealed` OR `block.timestamp >= case.revealDeadline`); `max(appealVotesBuyer, appealVotesSeller) >= 5` (`5-of-7` supermajority met). | Calls `_trackChainLiveness()`; sets `case.finalWinner` in `{BUYER, SELLER}`, `case.rulingFinalized = true`; settles `appealBondBnusd` (refund + reward on overturn, forfeit on affirmation); remains `DISPUTED` for `claimDisputePayout()`. | `AppealRulingFinalized(orderId, disputeId, finalWinner)` | `DISPUTED` |
| `DISPUTED` | `redrawQuorumOrFallback(orderId)` | Permissionless | `order.state == DISPUTED`; `!case.rulingFinalized`; (`case.provisionalWinner == NONE \|\| case.appealed`); `block.timestamp >= case.revealDeadline`; `max(votesBuyer, votesSeller) < case.quorumRequired`. **On `BUYER` fallback path:** checks `!usedUtrGlobal[order.utrHash] && !usedUtrNullifiers[order.utrNullifier]` (if concurrently consumed, deterministically forces `RESOLVED_TO_SELLER` instead of reverting). | Calls `_trackChainLiveness()`; slashes non-revealing jurors `50%` of `perDisputeBondBnusd`. **If `redrawCount == 0`:** increments `redrawCount = 1`, draws replacement jurors, extends `T_jury_vote` (`+48h`), stays `DISPUTED`. **If `redrawCount >= 1` (max 1 redraw exhausted):** applies deterministic fallback (UTR spent -> `SELLER`; else strict plurality -> majority side; else tie -> `BUYER` iff verified AA/zkTLS `SUCCESS` hash logged, else `SELLER`), executes terminal state (`RESOLVED_TO_BUYER` burning `usedUtrNullifiers`/`usedUtrGlobal` & paying `buyerRecipient` minus capped fee to `order.relayerFeeRecipient`, OR `RESOLVED_TO_SELLER` refunding `seller`), clears `activeBuyerOrderCount[buyer] = 0`, unlocks juror bonds. | `JuryQuorumRedrawn(...)` OR `OrderResolvedToBuyer(...)` / `OrderResolvedToSeller(...)` | `DISPUTED` *(if redraw 1)* OR `RESOLVED_TO_BUYER` / `RESOLVED_TO_SELLER` *(after max redraw)* |
| `DISPUTED` | `claimDisputePayout(orderId)` | Permissionless | `order.state == DISPUTED`; (`(!case.appealed && case.provisionalWinner != NONE && block.timestamp >= order.appealDeadline)` OR `(case.appealed && case.rulingFinalized)`). **On `BUYER` winner path:** checks `!usedUtrGlobal[order.utrHash] && !usedUtrNullifiers[order.utrNullifier]` (if already consumed concurrently, deterministically falls back to `RESOLVED_TO_SELLER` so funds never strand). | Calls `_trackChainLiveness()`; unlocks juror bonds & distributes slashes. If effective winner is `BUYER` (UTR unconsumed): sets `state = RESOLVED_TO_BUYER`, burns `usedUtrNullifiers[utrNullifier]` & `usedUtrGlobal[utrHash]`, clears `activeBuyerOrderCount[buyer] = 0`, transfers `amountBnusd - fee` to `buyerRecipient` and `fee <= order.relayerFeeCapBnusd` strictly to `order.relayerFeeRecipient`. If effective winner is `SELLER` (or UTR concurrently consumed): sets `state = RESOLVED_TO_SELLER`, clears `activeBuyerOrderCount[buyer] = 0`, refunds `amountBnusd` to `seller`. | `OrderResolvedToBuyer(orderId, buyerRecipient, disputeId)` or `OrderResolvedToSeller(orderId, seller, disputeId)` | `RESOLVED_TO_BUYER` / `RESOLVED_TO_SELLER` |

#### 1.5 Phase 1 (BSC Testnet Chain ID `97`) vs Phase 2 (BSC Mainnet Chain ID `56` Full Trustless Upgrade)

| Capability | Phase 1 — BSC Chapel Testnet (`Chain ID 97`) MVP | Phase 2 — BSC Mainnet (`Chain ID 56`) Full Trustless Upgrade | Upgrade & Migration Safety |
|---|---|---|---|
| **Primary Settlement** | Cooperative `sellerRelease()` + `blocknexa.in` verified webhook / RBI Account Aggregator (AA) signed attestations (`ECDSA` + `ML-DSA-87`) triggering `finalizeRelease()`. | On-chain `IZkTlsVerifier` (`settleWithZkTls()`) via Reclaim Protocol / TLSNotary circuits + RBI AA digitally-signed JSON verifiers as primary trustless paths. | `P2PEscrow` pins `pinnedZkTlsVerifier` inside `EscrowOrder` at `createOrder()`. Upgrading `defaultZkTlsVerifier` via `TimelockGovernance` (`48h`–`72h`) + `PQGuard` affects **only future orders**. |
| **Dispute Fallback** | Staked blind `3-of-5` commit-reveal `ArbitratorRegistry.sol` (with `24h` `T_appeal` to `5-of-7` meta-jury and `redrawQuorumOrFallback()`). **Zero manual founder video review.** | Same `ArbitratorRegistry.sol` fallback strictly for edge disputes (e.g., bank portal maintenance during `T_verify` or conflicting AA/bank records), with cryptographic auto-slashing if zkTLS later contradicts a juror. | Existing `DISPUTED` orders finish under the registry version active at `openDispute()`. |
| **Gasless Infra** | `RelayerForwarder.sol` (`ERC-2771`) + `BNUSD` `EIP-2612` `permit()` + EntryPoint v0.7 / `EIP-7702` prototype. | Production multi-relayer network + `EIP-7702` Paymaster sponsorship on BSC Pascal/Fermi. | `ERC2771Context` forwarder binding is immutable or timelock-guarded so spoofed forwarders cannot forge `_msgSender()`. |

#### 1.6 Formal Safety & Liveness Invariants (Proof Sketches)

1. **No Fund Theft / Conservation of Escrow Balance:**
   - *Statement:* At every block $b$, `BNUSD.balanceOf(P2PEscrow) >= sum_{o : state(o) in {OPEN, LOCKED, PAID_PENDING_VERIFY, HOLD_BANK_SETTLEMENT, DISPUTED}} o.amountBnusd`.
   - *Proof Sketch:* Every non-terminal order increments the contract's `BNUSD` balance by exactly `o.amountBnusd` on `createOrder` (verified via `BNUSD` standard non-fee-on-transfer semantics). Only transitions into the 5 terminal states transfer `o.amountBnusd` out, and every terminal state transition is guarded by `require(state == nonTerminal)` + `ReentrancyGuardTransient` (`EIP-1153`), mutating `state` to terminal *before* external `safeTransfer`. Relayer fee deduction is strictly bounded (`fee <= order.relayerFeeCapBnusd <= maxRelayerFeeBnusd`) and routed only to `order.relayerFeeRecipient`. No admin `withdraw` or `sweep` exists for active order funds.
2. **No Indefinite Liquidity Freeze (Bounded Liveness):**
   - *Statement:* No order can remain in a non-terminal state indefinitely without a permissionless or counterparty-callable exit.
   - *Proof Sketch:* `OPEN` exits anytime via Seller `cancelOrder`; `LOCKED` exits at `sellerReclaimAt = lockedAt + 20m` (or `postOutageGraceEnd` if BSC block rate stalled) via permissionless `reclaimExpired`; `PAID_PENDING_VERIFY` exits at `confirmDeadline = paidMarkedAt + 30m` via `finalizeRelease` (with valid proof) or `escalateDispute`; `HOLD_BANK_SETTLEMENT` exits at `max(bankHoldDeadline, postOutageGraceEnd)` (`<= 120h + 30m`) via `refundReversedUpi` or `escalateDispute`; `DISPUTED` exits deterministically via `finalizeInitialRuling` + `T_appeal (24h)` + `claimDisputePayout` (or `escalateAppeal` -> `finalizeAppealRuling` -> `claimDisputePayout`), and if any jury fails quorum or ties, `redrawQuorumOrFallback` allows at most `1` redraw (`+48h`) followed by an unconditional deterministic terminal exit (`RESOLVED_TO_BUYER` if UTR unconsumed, else `RESOLVED_TO_SELLER`).
3. **No Seller Extortion / Walk-Away:**
   - *Statement:* Once Buyer transitions an order to `PAID_PENDING_VERIFY` with valid proof, Seller cannot cancel, reclaim, or block `SETTLED`.
   - *Proof Sketch:* `cancelOrder` requires `state == OPEN`; `reclaimExpired` requires `state == LOCKED`. Once in `PAID_PENDING_VERIFY`, `settleWithZkTls` and `finalizeRelease` (post-proof/timeout) are **permissionless**—requiring zero Seller signature.
4. **Late-Click Race Condition Immunity:**
   - *Statement:* Simultaneous `markPaid` by Buyer and `reclaimExpired` by Seller near `paymentDeadline` cannot steal both INR and BNUSD.
   - *Proof Sketch:* (a) `T_reclaim_grace = 5 minutes` ensures `reclaimExpired` cannot even succeed until `paymentDeadline + 5 min`, giving Buyer's mempool `markPaid` tx ~660 BSC Fermi blocks (`0.45s/block`) to land cleanly. (b) Inside the same block, EVM serial execution guarantees atomicity: if `markPaid` lands first, `state` becomes `PAID_PENDING_VERIFY` and `reclaimExpired` reverts; if `reclaimExpired` lands first (past `sellerReclaimAt` and `postOutageGraceEnd`), `state` becomes `EXPIRED_REFUNDED`, `markPaid` reverts, and off-chain UPI intent expiry (`tn`/`tr` validity check) prevents or refunds late INR.
5. **UTR Replay Immunity:**
   - *Statement:* Each 12-digit UPI UTR hash can settle at most one order across the entire protocol (`SETTLED` or `RESOLVED_TO_BUYER`).
   - *Proof Sketch:* `settleWithZkTls`, `sellerRelease` (`PAID_PENDING_VERIFY` and `HOLD_BANK_SETTLEMENT`), `finalizeRelease`, `claimDisputePayout` (`BUYER` path), and `redrawQuorumOrFallback` (`BUYER` path) all verify `!usedUtrGlobal[order.utrHash] && !usedUtrNullifiers[order.utrNullifier]` and atomically set both mappings to `true` prior to token transfer. If two concurrent `LOCKED` orders commit the same `utrHash` in `markPaid`, whichever settles first burns both mappings; any subsequent `sellerRelease` reverts with `UtrAlreadyConsumed()`, while `claimDisputePayout` / `redrawQuorumOrFallback` deterministically route the second order to `RESOLVED_TO_SELLER` so funds never strand.

### B. Asaan Samajh / Hinglish Walkthrough
- **Kya Problem Hai?** Agar escrow ke rules loose honge toh Seller payment ke baad bhaag sakta hai (**Seller Walk-Away**), ya `15 minute` khatam hote hi Seller aur Buyer ek hi second par button dabayein toh race condition ho sakti hai (**Late-Click Race**), ya ek hi UPI UTR ko 2 alag orders mein reuse kiya ja sakta hai (**UTR Replay**). Saath hi agar BSC outage detection sirf contract inactivity par chale toh normal khali time mein bhi `30 minute` ka false freeze lag sakta hai, aur agar jury vote mein tie ho jaye toh funds `DISPUTED` mein atak sakte hain.
- **Protocol Kaise Bachata Hai?**
  - **10 Pakke States & Bounded Timers:** Har order exact 10-state machine par chalta hai (`OPEN` -> `LOCKED` -> `PAID_PENDING_VERIFY` -> `SETTLED`). Buyer ke paas pay karne ke `T_pay = 15 minutes` hain, plus `T_reclaim_grace = 5 minutes` buffer.
  - **Asli BSC Outage Detection (`_trackChainLiveness`):** Grace window (`30m`) tabhi chalti hai jab `dt > 180s` AUR average block time `dt / db > 5s` ho (matlab sach-much BSC blocks ruke hon, na ki sirf dApp shant ho)—aur `reclaimExpired` stall detect hote hi `postOutageGraceEnd` save karke bina revert hue return hota hai.
  - **Dispute Quorum + `T_appeal` + Fallback:** Initial `3-of-5` ruling ke baad `T_appeal = 24 hours` ka window milta hai `5-of-7` appeal ke liye (`escalateAppeal`). Agar jury quorum na bane ya tie ho, toh `redrawQuorumOrFallback()` non-revealers ka `50%` stake kaat kar max `1` baar redraw karta hai, aur uske baad deterministic fallback lagata hai taaki paise kabhi `DISPUTED` mein na phansein.
  - **Double UTR Lock:** `sellerRelease`, `settleWithZkTls`, `finalizeRelease`, `claimDisputePayout`, aur `redrawQuorumOrFallback` sab `!usedUtrGlobal && !usedUtrNullifiers` check karte hain.
- **Impossibility / Sach Kya Hai?** Agar Buyer `20 minutes` (`T_pay + T_reclaim_grace`) beet jaane aur Seller ke `reclaimExpired()` chalane ke **baad** UPI transfer karta hai, toh smart contract Seller ke wallet se wapas `BNUSD` nahi kheench sakta—tab off-chain rail par INR refund hi ek rasta bachta hai.

### C. Quick Verification Check
`Invariant: Every non-terminal order in {OPEN, LOCKED, PAID_PENDING_VERIFY, HOLD_BANK_SETTLEMENT, DISPUTED} has a strictly bounded exit timer, block-rate outage protection, atomic nullifier checks, and deterministic dispute fallback.`

---

## 2. Zero Buyer Crypto Deposit & Rejection of MAD Schemes

### A. Formal Engineering Specification (English)

#### 2.1 Zero-Crypto (`0 BNUSD`, `0 USDT`, `0 BNB`) Buyer Onboarding Proof

A first-time Indian buyer starting with an empty MetaMask or Trust Wallet EOA (`0 BNB`, `0 BNUSD`, `0 USDT`) completes an entire `INR -> BNUSD` purchase without ever acquiring gas tokens first:

1. **Wallet Creation & Linking (`0 BNB`):** Buyer generates an EOA in MetaMask/Trust Wallet and signs an off-chain `EIP-4361` (SIWE) / `EIP-712` session-bind signature on `blocknexa.in` (for KYC tier) or connects permissionlessly on `blocknexa.network`.
2. **Gasless `lockOrder()` (`0 BNB`, `0 BNUSD`):**
   - Buyer signs an `EIP-712` `ForwardRequest` targeting `P2PEscrow.lockOrder(...)` inside MetaMask/Trust Wallet, binding `relayerFeeRecipient` (either `address(0)` for subsidized onboarding or an authorized `RelayerForwarder` collector / `relayerTreasury`) and `relayerFeeCapBnusd <= maxRelayerFeeBnusd`.
   - `RelayerForwarder.sol` (`ERC2771Forwarder`) verifies the signature, checks nonce/deadline, submits the BSC transaction, and appends Buyer's 20-byte EOA address to calldata.
   - `P2PEscrow.sol` inherits `ERC2771Context` (trusting ONLY `RelayerForwarder.sol`), resolves `_msgSender() == buyerEOA`, stores `relayerFeeRecipient` and `relayerFeeCapBnusd`, and locks the order with **`0` crypto deposit from Buyer**.
3. **Gasless Seller Lock (Optional `0 BNB` for Seller too):** `BNUSD.sol` implements `ERC20Permit` (`EIP-2612`) + `ERC2771Context`, allowing Sellers with `0 BNB` to sign an off-chain `permit` + `ForwardRequest` so `createOrder()` pulls `X BNUSD` in one gasless transaction.
4. **Gasless `markPaid()` & `settleWithZkTls()` / `finalizeRelease()` / Dispute Calls (`0 BNB`):**
   - Buyer submits signed `ForwardRequest` payloads for `markPaid()`, `settleWithZkTls()`, `finalizeRelease()`, or dispute/payout calls.
   - **Relayer Compensation Without Upfront Gas:** On release (`SETTLED` / `RESOLVED_TO_BUYER`), `P2PEscrow.sol` transfers `amountBnusd - fee` to `buyerRecipient` and `fee` (strictly bounded by `fee <= order.relayerFeeCapBnusd <= maxRelayerFeeBnusd`) directly to **`order.relayerFeeRecipient`** (never to an arbitrary caller-supplied parameter)—**deducted post-settlement from the newly released BNUSD**, or `0` fee (`relayerFeeRecipient == address(0)`) under a KYC-gated subsidized onboarding quota.
5. **Post-Settlement Swaps (`0 BNB`):** Once Buyer holds `BNUSD`, `BNUSD`'s native `EIP-2612 permit` + `ERC-2771` enables gasless swaps/redemptions (`MintRedeem.redeem()` or `EIP-7702` + `EntryPoint v0.7` Paymaster batching).

#### 2.2 Gasless Relayer Griefing Defenses (`RelayerForwarder.sol`)

Because the Relayer spends real `BNB` gas on BSC before collecting a post-settlement `BNUSD` fee, attackers may try to drain the Relayer's BNB tank via reverting meta-transactions. Defenses:
1. **Mandatory `eth_call` Pre-Simulation:** Before broadcasting any `ForwardRequest`, the Relayer executes state-override simulation against the latest BSC block; any reverting call (bad state, cooldown active, duplicate UTR, insufficient Seller balance) is dropped off-chain at `0` gas cost.
2. **Strict Selector & Target Whitelist:** `RelayerForwarder.sol` permits sponsored execution ONLY for whitelisted targets (`P2PEscrow.sol`, `MintRedeem.sol`, `BNUSD.sol`) and explicit canonical function selectors (`createOrder`, `lockOrder`, `markPaid`, `settleWithZkTls`, `finalizeRelease`, `reportBankPending`, `escalateDispute`, `escalateAppeal`, `claimDisputePayout`, `redeem`, `redeemBasket`).
3. **EIP-712 Nonce, Deadline & Fee Cap Binding:** Every `ForwardRequest` embeds `chainId`, `verifyingContract`, `from`, `nonce`, `deadline`, `gas`, `relayerFeeRecipient`, and `relayerFeeCapBnusd`.
4. **KYC/Session Quota vs. Post-Settlement Deduction:** For `lockOrder` / `markPaid` (which can end in `EXPIRED_REFUNDED` where no BNUSD is released to Buyer), sponsorship is gated by verified session/KYC quota (max `1` active order; exponential cooldowns on expiry) so unauthenticated bots cannot burn Relayer BNB.

#### 2.3 Explicit Technical Critique & Rejection of MAD (Mutually Assured Destruction) Schemes

Double-deposit / MAD escrows (requiring Buyer to deposit `0.5X`–`1X BNUSD` alongside Seller's `X BNUSD`, slashing both or burning deposits on dispute) are **explicitly rejected** in BlockNexa for three mathematical and product reasons:

| Failure Dimension | Why Double-Deposit / MAD Fails | BlockNexa Non-MAD Asymmetric Solution |
|---|---|---|
| **1. Breaks `0`-Crypto Buyer Onboarding** | A new Indian user buying their first crypto via UPI has `0 BNUSD`, `0 USDT`, and `0 BNB`. Requiring a crypto bond creates an unsolvable bootstrap paradox (*must already own crypto to buy crypto*). | Buyer deposits `0` crypto collateral; gas routes via `RelayerForwarder.sol` (`ERC-2771` + `EIP-2612`). |
| **2. Bilateral Ransom / Hostage Extortion** | In MAD, an attacker locks a victim's `X` collateral alongside their own `X` and threatens to refuse confirmation/release—freezing `2X` total liquidity and demanding an off-chain ransom (`"pay me 15% or we both lose/freeze our deposits for weeks"`). | Seller cannot freeze any Buyer crypto (none exists) and cannot hold Buyer's INR hostage (`settleWithZkTls` / `finalizeRelease` are permissionless post-proof). |
| **3. Asymmetric Griefing Factor (`>= 1:1`)** | A well-funded competitor or extortionist with idle capital can absorb temporary lockups to ruin honest market-makers' capital efficiency, or exploit asymmetric time-preference. | Pre-payment lock is strictly capped at `T_pay = 15 minutes`, bounded by `1` active order per identity and off-chain Sybil penalties. |

#### 2.4 Anti-Griefing Without Buyer Deposit

To prevent free-wallet liquidity DoS without demanding Buyer collateral:
1. **Ultra-Short Pre-Payment Window (`T_pay = 15 minutes`):** Unpaid `LOCKED` orders expire deterministically at `sellerReclaimAt = lockedAt + 15m + 5m = 20 minutes` (unless BSC consensus stalled).
2. **Global Active-Order Cap (`Max 1`):** `activeBuyerOrderCount[buyer] == 0` on-chain AND off-chain `1` active order cap across linked `KYC_hash / PAN_hash / device_attestation / VPA_hash`.
3. **Progressive Exponential Cooldowns & Strike Bans:** Any `EXPIRED_REFUNDED` outcome increments strike counters on both `buyer` address and off-chain KYC/device/VPA hash, triggering **`1h -> 24h -> 7d` exponential cooldowns** (`buyerCooldownUntil`) and permanent ramp ban after repeated unpaid expiries.
4. **Off-Chain `EIP-712` Order-Quote Pre-Check (JIT Matching):** Makers/Sellers may publish signed off-chain `EIP-712` quotes; `P2PEscrow` locks funds atomically *only* after Buyer passes off-chain KYC/cooldown/rate-limit verification and commits `buyerKycBindingHash`, ephemeral KEM public key, and bound `(relayerFeeRecipient, relayerFeeCapBnusd)`.

### B. Asaan Samajh / Hinglish Walkthrough
- **Kya Problem Hai?** Agar naye Buyer se security deposit manga jaye (MAD scheme), toh `0` crypto wala Indian user kabhi start hi nahi kar payega. Aur MAD mein bada attacker victim ka deposit bhi hostage bana kar rishwat (ransom) maang sakta hai. Par agar deposit zero rakhein, toh koi free wallet bana kar baar-baar Seller ke `BNUSD` ko lock kar sakta hai (griefing).
- **Protocol Kaise Bachata Hai?**
  - **0 Crypto, 0 Gas:** Buyer `0 BNUSD` aur `0 BNB` ke saath order lock karta hai. Gasless meta-tx `RelayerForwarder.sol` (`createOrder`, `lockOrder`, `markPaid`, `redeem` jaise whitelisted functions) chalata hai aur chhoti relayer fee sirf tab kat-ti hai jab Buyer ko `BNUSD` release hota hai—aur woh fee hamesha `lockOrder()` mein bound `relayerFeeRecipient` ko hi jaati hai, kisi random address ko nahi.
  - **No Deposit Griefing Defense:** Buyer ek time par sirf `1` order lock kar sakta hai, pay karne ka time sirf `15 minutes` hai, aur agar pay nahi kiya toh KYC/device/VPA par `1h -> 24h -> 7d` ka cooldown aur permanent ban lag jata hai.
- **Impossibility / Sach Kya Hai?** Bina Buyer deposit ke, agar koi attacker naye-naye fake KYC accounts le aaye, toh woh ek account se ek baar `15–20 minutes` ke liye Seller ki liquidity rok sakta hai ban hone se pehle. Is chhote window ko off-chain KYC aur rate-limits se control kiya jata hai, zero nahi kiya ja sakta bina MAD lagaye.

### C. Quick Verification Check
`Invariant: lockOrder() requires 0 BNUSD and 0 BNB from Buyer, binds (relayerFeeRecipient, relayerFeeCapBnusd), enforces activeBuyerOrderCount[buyer] == 0, and caps unpaid lock duration to T_pay + T_reclaim_grace (20 min).`

---

## 3. zkTLS (Reclaim Protocol / TLSNotary) + RBI Account Aggregator + UPI Privacy

### A. Formal Engineering Specification (English)

#### 3.1 Phase 2 `IZkTlsVerifier` Interface & Strict Settlement Semantics

In Phase 2, `settleWithZkTls(orderId, zkTlsProof)` and zkTLS-backed `reportBankPending()` / `refundReversedUpi()` delegate cryptographic proof verification to the order's `pinnedZkTlsVerifier` implementing `IZkTlsVerifier`:

```text
enum ProofPaymentStatus {
    INVALID,
    SUCCESS_COMPLETED,
    PENDING_DEEMED,
    FAILED_REVERSED
}

struct VerifiedPaymentClaim {
    bytes32 utrHash;            // keccak256(abi.encodePacked(normalized12DigitUtr))
    uint256 amountInrPaise;     // Exact credited INR in paise
    bytes32 receiverVpaHash;    // Must equal order.sellerVpaHash (salted)
    uint64  txTimestamp;        // Bank/NPCI ledger timestamp (UTC seconds)
    bytes8  memoOrderId;        // Extracted "BNX-<shortOrderId>" from UPI tr/tn field
    ProofPaymentStatus status;  // MUST be SUCCESS_COMPLETED to settle
}

interface IZkTlsVerifier {
    function verifyPaymentProof(
        bytes calldata proof,
        bytes32 expectedSellerVpaHash,
        uint256 expectedAmountInrPaise,
        uint64  minTimestamp,        // order.lockedAt
        uint64  maxTimestamp,        // order.sellerReclaimAt
        bytes8  expectedMemoId,      // order.shortOrderId
        bytes32 expectedUtrHash      // order.utrHash (if pre-committed)
    ) external view returns (ProofPaymentStatus status, VerifiedPaymentClaim memory claim);
}
```

**Mandatory Proof Predicates (All 6 Must Hold for `SETTLED`):**
1. **Cryptographic Session Authenticity:** Reclaim Protocol proxy-TLS attestation or TLSNotary MPC-TLS transcript signature verifies against an audited bank portal / RBI AA FIP root certificate (`https://` domain pinned inside the circuit).
2. **Exact Amount Match:** `claim.amountInrPaise == order.amountInrPaise` (zero partial-payment ambiguity).
3. **Exact Salted Recipient Binding:** `claim.receiverVpaHash == order.sellerVpaHash` (verified inside circuit or via committed salt reveal).
4. **Temporal Freshness:** `claim.txTimestamp >= order.lockedAt` AND `claim.txTimestamp <= order.sellerReclaimAt` (defeats pre-order or external historical transfer replay).
5. **Memo Nonce Binding:** UPI transaction remark/reference (`tr` / `tn`) contains `BNX-<shortOrderId>`.
6. **Final Credit Status ONLY:** `claim.status == ProofPaymentStatus.SUCCESS_COMPLETED`. **NEVER** release `BNUSD` on `PENDING`, `INITIATED`, or `DEEMED` status. If `claim.status == ProofPaymentStatus.PENDING_DEEMED` (either returned by `IZkTlsVerifier(order.pinnedZkTlsVerifier)` or attested via `trustedAttestorRegistry` `ECDSA` + `ML-DSA-87` signature), `P2PEscrow.sol` MUST route the order via `reportBankPending()` into `HOLD_BANK_SETTLEMENT` (`T_bank_hold = 24 hours`, configurable up to NPCI `T+1`–`T+5` / `120 hours`).

#### 3.2 Honest Engineering Analysis of Indian Banking & UPI Rails

A production specification must acknowledge how Indian banking security controls interact with zkTLS today:

| Rail / Channel | TLS / Anti-Bot Reality in India | zkTLS / Proof Viability | Production Strategy in BlockNexa |
|---|---|---|---|
| **Mobile Bank & UPI Apps** *(HDFC, ICICI, SBI, GPay, PhonePe, Paytm)* | Enforce **TLS certificate pinning**, **Google Play Integrity / RASP** anti-tamper, hardware keystore checks, and anti-bot SMS/OTP friction. NPCI exposes **no open public UPI receipt API**. | **Blocked on unmodified retail mobile devices.** Proxy-TLS (`Reclaim`) or MPC-TLS (`TLSNotary`) MITM hooks trigger pinning/RASP aborts. | **Do NOT claim mobile-app zkTLS works today.** Never ask users to root phones or disable Play Integrity. |
| **Desktop Web Netbanking Portals** *(HDFC NetBanking, ICICI Corporate/Retail Web, SBI Online, Axis)* | Standard browser HTTPS TLS 1.2/1.3 without mobile RASP/cert pinning; supports TLSNotary browser extension / Reclaim desktop attestor. | **Viable today**, but suffers from **DOM/HTML layout fragility** (bank UI redesigns break CSS/JSON selectors) and scheduled bank maintenance windows. | Supported in **Phase 2** with versioned circuits + timelocked `defaultZkTlsVerifier` updates (pinning protects active orders). |
| **RBI Account Aggregator (AA) Ecosystem** *(ReBIT FIP Signed JSON)* | Regulated Financial Information Providers (FIPs) deliver **digitally-signed JSON statements** via user-consented AA flows—no HTML scraping required. | **High cryptographic reliability & zero DOM fragility.** Signature verifies authentic bank-issued JSON containing `txnId`/UTR, amount, counterparty VPA, timestamp, and `COMPLETED` status. | **Primary Phase 1.5 / Phase 2 co-rail** alongside desktop zkTLS; parsed by an `IZkTlsVerifier`-compatible AA signature verifier. |

#### 3.3 UPI Privacy Architecture (Zero Plaintext VPA On-Chain)

Storing a Seller's raw UPI VPA (`name@okhdfcbank`) on a public BSC ledger permanently exposes personal identity, phone numbers, and banking details to scrapers and extortionists.

1. **On-Chain Salted Hash Only:**
   - Seller generates a 256-bit random `vpaSalt` off-chain and computes:
     `sellerVpaHash = keccak256(abi.encodePacked(normalizedVpa, vpaSalt))`
   - Only `sellerVpaHash` is published in `createOrder()`. Plaintext VPAs never touch BSC storage or event logs.
2. **Post-Quantum Hybrid VPA Encryption Upon `LOCKED`:**
   - When calling `lockOrder()`, Buyer provides an ephemeral hybrid KEM public key:
     `buyerEncPubKey = pk_X25519 (32 B) || ek_ML-KEM-1024 (1,568 B)` = **1,600 bytes** (X-Wing-style combiner per `PROJECT.md` / `03_CRYPTOGRAPHY_AND_KEY_MANAGEMENT_SPEC.md`).
   - Seller's client (or `blocknexa.in` sealed session relay) encapsulates `(decryptedVpa, decryptedSalt, signedUpiIntentUri)` using **`X25519 + ML-KEM-1024`** -> `SHA3-512` transcript combiner -> HKDF domain-separated keys (`K_aes`, `K_xchacha`) -> **`AES-256-GCM` + `XChaCha20-Poly1305` cascade AEAD** with bound `AAD = "BNUSD-VPA-v1" || chainId || address(P2PEscrow) || orderId || buyer`.
   - Even if traffic is recorded today for future quantum decryption (**Harvest Now, Decrypt Later**), only the matched Buyer holding the corresponding `X25519 + ML-KEM-1024` private keys can decrypt the Seller's UPI VPA.
3. **Mandatory Client Pre-Pay VPA-Hash Verification:**
   - **Before initiating any UPI payment**, the Buyer's client MUST decrypt `(decryptedVpa, decryptedSalt, signedUpiIntentUri)` and assert:
     `keccak256(abi.encodePacked(decryptedVpa, decryptedSalt)) == order.sellerVpaHash`
     alongside verifying that `signedUpiIntentUri` carries the exact `decryptedVpa`, `order.amountInrPaise`, and `BNX-<shortOrderId>` memo. If the hash fails to match, the client MUST abort payment immediately and never transfer INR (defeating relay VPA-substitution MITM attacks).

#### 3.4 Global UTR Nullifiers, Memo Binding & Anti-CAPTCHA / Extension Controls

1. **Dual Global UTR Nullifiers (`P2PEscrow.sol`):**
   - `utrHash = keccak256(abi.encodePacked(normalized12DigitUtr))`
   - `utrNullifier = keccak256(abi.encode(utrHash, sellerVpaHash, amountInrPaise))`
   - Both `usedUtrNullifiers[utrNullifier]` AND `usedUtrGlobal[utrHash]` are checked `false` on `markPaid` and verified `!usedUtrGlobal[order.utrHash] && !usedUtrNullifiers[order.utrNullifier]` and atomically set `true` on all `SETTLED` / `RESOLVED_TO_BUYER` exits (`sellerRelease`, `settleWithZkTls`, `finalizeRelease`, `claimDisputePayout`, and `redrawQuorumOrFallback`) prior to token transfer (`ReentrancyGuardTransient` via `EIP-1153`). A single 12-digit UTR can never settle two orders, even across different Sellers or amounts.
2. **UPI `tr`/`tn` Memo Binding:**
   - Every generated UPI intent URI embeds the deterministic reference `BNX-<shortOrderId>` (`upi://pay?pa=<vpa>&am=<inr>&cu=INR&tr=BNX-<shortOrderId>&tn=BNX-<shortOrderId>`), tying the bank ledger credit specifically to `orderId`.
3. **Anti-CAPTCHA & Malicious Browser Extension Defenses:**
   - **Zero Trust in Client DOM / Screenshots:** Browser extensions can trivially rewrite HTML text, swap QR `<img>` tags, or fake screen recordings. `P2PEscrow` never accepts client-side DOM/screenshot assertions.
   - **Hardware/Wallet `EIP-712` Verification:** Both Buyer and Seller verify `(orderId, amountBnusd, amountInrPaise, buyerRecipient, sellerVpaHash, shortOrderId, relayerFeeRecipient, relayerFeeCapBnusd)` inside MetaMask / Trust Wallet's isolated native `EIP-712` signing prompt; any DOM tampering invalidates the signed payload.
   - **Strict CSP + Subresource Integrity (SRI) + Signed QR Payloads:** `blocknexa.network` and `blocknexa.in` enforce strict Content-Security-Policy (blocking unauthorized extension script injection/eval), SRI hashes on all bundles, and verify `HMAC-SHA256` + `ML-DSA-87` signatures on QR intent payloads before rendering.

### B. Asaan Samajh / Hinglish Walkthrough
- **Kya Problem Hai?** UPI mein 3 bade technical traps hain: (1) Indian mobile bank/UPI apps (`GPay`, `PhonePe`, `HDFC App`) TLS certificate pinning aur Play Integrity lagate hain jisse mobile `zkTLS` block ho jata hai; (2) Agar Seller ka UPI ID (`VPA`) blockchain par plaintext daal dein toh sabko uska naam/bank/number dikh jayega; (3) Malicious Chrome extension ya relay server UPI pay karne se pehle galat VPA dikha kar fraud kar sakta hai.
- **Protocol Kaise Bachata Hai?**
  - **Honest Verification Rail:** Phase 2 mein hum **Desktop Web Netbanking `zkTLS` (Reclaim/TLSNotary)** aur **RBI Account Aggregator (AA)** ke bank-signed JSON use karte hain—aur rule pakka hai: `PENDING_DEEMED` / `INITIATED` par kabhi `BNUSD` release nahi hota (`reportBankPending()` `IZkTlsVerifier` ya `trustedAttestorRegistry` proof verify karke order ko `HOLD_BANK_SETTLEMENT` mein rokta hai).
  - **VPA Privacy + Pre-Pay Hash Check:** Blockchain par sirf salted `sellerVpaHash` jata hai. Asli VPA sirf matched Buyer ko `X25519 + ML-KEM-1024` aur `AES-256-GCM` + `XChaCha20-Poly1305` encryption se bheja jata hai. UPI pay karne se pehle Buyer ka app pakka check karta hai ki `keccak256(decryptedVpa, decryptedSalt) == order.sellerVpaHash` hai ya nahi!
  - **Double UTR Lock + Wallet Check:** Har 12-digit UTR `usedUtrNullifiers` aur `usedUtrGlobal` mein lock hota hai, UPI memo mein `BNX-<shortOrderId>` rehta hai, aur MetaMask/Trust Wallet ke `EIP-712` prompt se extension QR spoofing pakdi jati hai.
- **Impossibility / Sach Kya Hai?** Agar kisi user ke phone/PC mein OS-level malware ya trojan hai jo seedha UPI app ki screen ya MetaMask ki signing screen hijack kar le, toh koi bhi Web3 protocol endpoint device compromise ko nahi rok sakta.

### C. Quick Verification Check
`Invariant: Raw Seller VPA never appears on-chain, Buyer client verifies keccak256(decryptedVpa, decryptedSalt) == order.sellerVpaHash pre-pay, PENDING_DEEMED proofs route strictly to HOLD_BANK_SETTLEMENT, and every settled utrHash marks both usedUtrGlobal and usedUtrNullifiers true.`

---

## 4. Eliminating Manual Founder Video Review (`ArbitratorRegistry.sol`)

### A. Formal Engineering Specification (English)

#### 4.1 Rationale for Total Elimination of Manual Founder Review

Traditional P2P desks require a founder or support agent to manually watch Buyer screen-recorded bank videos or inspect screenshots. This model fails all production security criteria:
1. **Trivially Spoofed Evidence:** Chrome DevTools DOM edits, Android emulator overlays, and generative video tools fabricate indistinguishable "live bank app balance/UTR" videos in seconds.
2. **Bribery, Extortion & Coercion Target:** Concentrating unilateral dispute power in a founder EOA turns that individual into a physical coercion, regulatory, and bribery target.
3. **Unbounded Bottleneck:** Manual human review collapses under spike volume, creating indefinite liquidity freezes.

**Mandate:** `P2PEscrow.sol` contains **zero** founder/admin dispute-override function. Edge disputes that cannot auto-settle via `sellerRelease()` or `IZkTlsVerifier` / AA route exclusively to **`ArbitratorRegistry.sol`**.

#### 4.2 `ArbitratorRegistry.sol` Architecture & Economic Game Theory

```text
struct Arbitrator {
    address addr;
    uint256 stakedBnusd;          // Total deposited BNUSD bond (>= minArbitratorStake)
    uint256 lockedStakeBnusd;     // Portion currently backing active disputes (cannot be withdrawn or re-pledged)
    uint64  unbondAvailableAt;    // Delayed exit > T_evidence + T_jury_vote + T_appeal
    bytes   pqEncPubKey;          // X25519 + ML-KEM-1024 key for blind evidence delivery
    bool    active;
}

struct DisputeCase {
    uint256 disputeId;
    uint256 orderId;
    uint256 orderValueBnusd;
    uint256 perDisputeBondBnusd;  // >= ceil(orderValueBnusd / quorumRequired) locked per juror
    address[] jurors;             // 5 jurors (3-of-5 initial) or 7 jurors (5-of-7 appeal)
    uint8   jurySize;             // 5 (initial) or 7 (appeal)
    uint8   quorumRequired;       // 3 (initial 3-of-5) or 5 (appeal 5-of-7 supermajority, with deterministic fallback if <5 agree)
    uint8   redrawCount;          // Max 1 redraw allowed per phase before deterministic fallback
    uint8   provisionalWinner;    // 0=NONE, 1=BUYER, 2=SELLER
    uint8   finalWinner;          // 0=NONE, 1=BUYER, 2=SELLER
    uint64  evidenceDeadline;     // now + T_evidence (24h)
    uint64  commitDeadline;       // evidenceDeadline + 24h
    uint64  revealDeadline;       // commitDeadline + 24h (total T_jury_vote = 48h)
    uint64  appealDeadline;       // initialRulingAt + T_appeal (24h)
    bytes32 evidenceBundleHash;   // Dual-hash (SHA3-512 / BLAKE3) pointer to encrypted evidence
    bool    hasVerifiedUtrAttestation; // True if AA/zkTLS SUCCESS hash logged in evidence for tie-break
    mapping(address => bytes32) voteCommits;
    mapping(address => uint8)   revealedVotes; // 0=NONE, 1=BUYER, 2=SELLER
    bool    appealed;
    bool    rulingFinalized;
}
```

**Operational Lifecycle:**
1. **Staked Registration & Unlocked Stake Accounting:** Jurors stake `BNUSD` (`>= minArbitratorStake`, e.g., `5,000 BNUSD`) and publish an `X25519 + ML-KEM-1024` public key. Unstaking unlocked balance requires a cooldown exceeding `T_evidence + T_jury_vote + T_appeal` (`> 96 hours`) and can NEVER touch `lockedStakeBnusd`.
2. **VRF / Commit-Reveal Pseudo-Random Selection & Bond Locking:** Upon `openDispute()` (or `escalateAppeal()`), `ArbitratorRegistry.sol` selects `N = 5` jurors (`quorumRequired = 3`) or `N = 7` jurors (`quorumRequired = 5`) from the pool of active jurors with `stakedBnusd_i - lockedStakeBnusd_i >= perDisputeBondBnusd`, using Chainlink VRF (or BSC `block.prevrandao` + multi-party commit-reveal randomness salt) excluding Seller/Buyer/prior-panel addresses. Immediately upon selection, `lockedStakeBnusd_i += perDisputeBondBnusd` for each selected juror—**eliminating cross-dispute stake double-counting**.
3. **Encrypted Redacted Evidence (`ML-KEM-1024` + Cascade AEAD):** Within `T_evidence = 24 hours`, Buyer and Seller submit cryptographically verifiable artifacts (RBI AA signed JSON, redacted bank PDF with digital bank signature, partial TLSNotary/Reclaim transcript, NPCI dispute reference). Personal PII irrelevant to `(UTR, amount, VPA_hash, timestamp, name_match_bool)` is redacted, encrypted per-juror using `X25519 + ML-KEM-1024` + `AES-256-GCM` / `XChaCha20-Poly1305` cascade, and hashed (`SHA3-512` + `BLAKE3`) on-chain.
4. **Two-Phase Commit-Reveal Voting (`T_jury_vote = 48 hours`):**
   - *Commit (`24h`):* Each juror submits `keccak256(abi.encode(disputeId, juror, vote, blindingSalt))`. Neither counterparties nor peer jurors can see interim tallies—eliminating vote-herding and last-minute bribery.
   - *Reveal (`24h`):* Jurors reveal `(vote, blindingSalt)`.
5. **Initial Ruling, `T_appeal = 24 hours` Appeal Window, & Quorum-Failure Recovery:**
   - **Provisional Ruling (`finalizeInitialRuling`):** Once `3-of-5` quorum (`>= 3` matching votes) is reached (after all reveal or `block.timestamp >= revealDeadline`), `provisionalWinner` is recorded and `appealDeadline = block.timestamp + T_appeal` (`24 hours`) begins while the order stays in `DISPUTED`.
   - **Appeal Escalation (`escalateAppeal`, `5-of-7`):** Prior to `appealDeadline`, either party may post a refundable `appealBondBnusd` (forfeited if the appeal affirms the initial ruling; refunded + reward if overturned) to escalate to a fresh **`5-of-7`** blind meta-jury (`quorumRequired = 5`, `T_jury_vote = 48h`). Once `>= 5` appeal jurors agree, `finalizeAppealRuling()` sets `rulingFinalized = true`.
   - **Quorum Failure / Tie Recovery (`redrawQuorumOrFallback`):** If `block.timestamp >= revealDeadline` and `< quorumRequired` votes agree (e.g., `2–2–1` or non-reveals in `3-of-5`, or `4–3` / non-supermajority in `5-of-7`), non-revealing jurors are slashed **`50%`** of `perDisputeBondBnusd`. On `redrawCount == 0` (max **1** redraw), replacement jurors are drawn and `T_jury_vote` extends by `48h`. If quorum still fails after max 1 redraw (`redrawCount >= 1`), `redrawQuorumOrFallback()` executes an **explicit deterministic fallback** (`UTR concurrently spent -> RESOLVED_TO_SELLER`; else strict plurality -> majority side; else exact tie -> `RESOLVED_TO_BUYER` iff `hasVerifiedUtrAttestation`, otherwise `RESOLVED_TO_SELLER`) so funds can **never** strand in `DISPUTED`.
   - **Terminal Settlement (`claimDisputePayout`):** After `appealDeadline` (if unappealed) or `finalizeAppealRuling()`, anyone may call `claimDisputePayout()`, unlocking juror bonds, distributing out-of-consensus / zkTLS-contradicted `50%` slashes, and executing `RESOLVED_TO_BUYER` (verifying `!usedUtrGlobal && !usedUtrNullifiers`, else deterministic `RESOLVED_TO_SELLER` fallback) or `RESOLVED_TO_SELLER`.
6. **Mandatory Economic Security Invariant (Unlocked Slashable Stake Cap):**
   - `totalActiveSlashableStake()` is defined **strictly over unlocked stake**:
     $$\text{totalActiveSlashableStake}() = \sum_{i \in \text{active}} \left(\text{stakedBnusd}_i - \text{lockedStakeBnusd}_i\right) \times \text{slashRatio}$$
   - `P2PEscrow.sol` enforces at `createOrder()` and `ArbitratorRegistry` enforces at `stake/unstake/openDispute()`:
     $$\text{maxOrderValueBnusd} < \text{ArbitratorRegistry.totalActiveSlashableStake}()$$
   - Each dispute locks $\text{perDisputeBondBnusd} \ge \lceil \text{orderValueBnusd} / \text{quorumRequired} \rceil$ per juror (with `slashRatio = 50%` / `100%` provable contradiction slash parameterized so `quorumRequired * perDisputeBondBnusd * slashRatio > maxOrderValueBnusd`), preventing a single bond from double-counting across concurrent disputes and ensuring bribing a quorum costs strictly more in slashed `BNUSD` than stealing the order.

### B. Asaan Samajh / Hinglish Walkthrough
- **Kya Problem Hai?** Agar founder khud WhatsApp/email par bank video dekh kar dispute settle karega, toh: (1) koi bhi Chrome DevTools ya deepfake se fake bank video bana sakta hai, (2) founder par police, blackmail, ya rishwat ka pressure aa sakta hai, aur (3) scale par orders atak jayenge. Saath hi agar ek hi juror ka stake 50 disputes mein double-count ho jaye ya appeal ke time payout turant ho jaye, toh security toot jati hai.
- **Protocol Kaise Bachata Hai?**
  - **Zero Founder Video Review:** Founder ke paas kisi dispute ko override karne ka koi function hi nahi hai.
  - **`ArbitratorRegistry.sol` Blind Jury + `T_appeal` + Redraw Fallback:** Random `3-of-5` jurors (`BNUSD` stake wale) `ML-KEM-1024` encrypted evidence par blind commit-reveal vote karte hain. Ruling ke baad `24h` (`T_appeal`) ke andar `appealBondBnusd` de kar `5-of-7` meta-jury appeal ho sakti hai (`claimDisputePayout()` uske baad hi chalta hai). Agar quorum na bane toh `redrawQuorumOrFallback()` non-revealers ko `50%` slash karke max `1` baar redraw karta hai aur phir deterministic fallback se order close kar deta hai.
  - **Unlocked Stake Cap (No Double-Counting):** `totalActiveSlashableStake()` sirf **unlocked** stake `(stakedBnusd_i - lockedStakeBnusd_i) * slashRatio` ginta hai, aur har dispute mein `perDisputeBondBnusd >= ceil(orderValueBnusd / quorumRequired)` lock hota hai.
- **Impossibility / Sach Kya Hai?** Agar koi attacker chori-chhupe jury ke majority members ko unke slashable `BNUSD` stake se zyada paisa off-chain de kar kharid le (jab stake cap sahi se na lagaya jaye), toh collusion ho sakta hai—isi liye `maxOrderValueBnusd < totalActiveSlashableStake()` aur per-dispute stake locking mandatory hai.

### C. Quick Verification Check
`Invariant: totalActiveSlashableStake() sums unlocked stake only, perDisputeBondBnusd >= ceil(orderValueBnusd / quorumRequired) locks per dispute, zero founder override exists, and DISPUTED always terminates via T_appeal/claimDisputePayout or redrawQuorumOrFallback.`

---

## 5. `blocknexa.in` Ramp Integration, Security Baseline & India Compliance Boundary

### A. Formal Engineering Specification (English)

#### 5.1 Mapping `blocknexa.in`'s 9 Backend Controls to `P2PEscrow.sol` (Zero Admin Custody)

`blocknexa.in` operates as the regulated fiat/KYC/compliance ramp interface while `P2PEscrow.sol` remains strictly non-custodial on BSC. `blocknexa.in` holds **zero** `withdraw()`, `sweep()`, or unilateral `clawback()` functions over locked `P2PEscrow` funds.

| # | Existing `blocknexa.in` Control | Integration with `P2PEscrow.sol` & On-Chain Flow | PQC Upgrade & Zero-Custody Invariant |
|---|---|---|---|
| 1 | **Server-Side Session Auth** | Binds user's PMLA KYC/PAN profile to their BSC EOA via `EIP-4361` / `EIP-712` wallet-link signature and verified UPI VPA (`name_match == true`). | Transport upgraded to RFC 10024 TLS 1.3 Hybrid (`X25519MLKEM768` / `SecP384r1MLKEM1024`); session tokens attested with `ML-DSA-87`. |
| 2 | **Server-Side Amount / Balance Validation** | Validates INR order bounds, active-order cap (`<= 1`), cooldown status, Sec 194S YTD volume, and Seller's on-chain `BNUSD.balanceOf` before issuing quote/KYC attestation. | Quote + KYC clearance dual-signed (`ECDSA` for on-chain check + `ML-DSA-87` for off-chain audit). |
| 3 | **Multi-Key `HMAC-SHA256` Order Auth** | Authenticates every off-chain order intent, encrypted VPA relay, and UPI QR payload with rotatable `key_id` HMACs. | Upgraded to `HMAC-SHA256` + `BLAKE3` keyed hash + `ML-DSA-87` on payout/attestation payloads; supports instant per-`key_id` revocation. |
| 4 | **Cryptographically Chained Financial Ledger** | Links every INR UPI `UTR`, Sec 194S TDS deduction, `orderId`, and BSC `txHash` into an append-only tamper-evident ledger. | Dual-hash chained using **both `SHA3-512` (FIPS 202) and `BLAKE3`**, with periodic `SLH-DSA` / `ML-DSA-87` signed checkpoints. |
| 5 | **Atomic Balance Deductions** | Ramp/TDS ledger holds and pending escrow match locks execute inside serializable DB transactions (`SELECT ... FOR UPDATE`) before relayer dispatch. | Sensitive PII & UTR evidence snapshots encrypted at rest via `AES-256-GCM` + `XChaCha20-Poly1305` cascade (`AAD = ledger_seq || order_id`). |
| 6 | **Duplicate-Transaction Prevention** | DB unique constraints on `(orderId, utrHash)` mirror on-chain `P2PEscrow.usedUtrGlobal[utrHash]`, `usedUtrNullifiers`, and `RelayerForwarder` EIP-712 `nonces`. | Deterministic `BLAKE3` idempotency keys block multi-region race replays before hitting BSC RPC. |
| 7 | **Withdrawal Payout Locking** | Distributed row/advisory locks prevent concurrent relayer or INR payout workers from double-executing a quote or settlement. | Lease tokens signed with `ML-DSA-87`; on-chain `OrderState` transitions (`OPEN -> LOCKED -> ... -> SETTLED`) enforce single-execution finality. |
| 8 | **Blockchain Payout Reconciliation** | Reconciliation daemon verifies finalized BSC receipts (`OrderCreated`, `OrderLocked`, `OrderSettled`, `OrderResolvedToBuyer`, `OrderResolvedToSeller`, `OrderExpiredRefunded`) against off-chain ledger entries. | Confirms `BNUSD.balanceOf(P2PEscrow)` conservation invariant and matches `blocknexa.network` live PoR view. |
| 9 | **Auto-Disable Payouts on Tamper Detection** | Any 1-wei/1-paise discrepancy or `SHA3-512`+`BLAKE3` chain break trips `PAYOUTS_HALTED = true` globally on `blocknexa.in` and halts off-chain relayer/payout signing. | Backend holds a `WOTS+` emergency leaf to trip `PQGuard` `newOrdersPaused = true` (blocks *new* escrow creation only—never freezes settlement/refund of existing locked orders and never transfers user BNUSD to admins). |

#### 5.2 First-Party KYC/VPA Name-Matching & India Regulatory Boundary

1. **First-Party Name Matching (Triangle Scam / NCRP Defense):**
   - On `blocknexa.in`, Buyer must complete PMLA KYC (PAN + Aadhaar/OVD) and bind a verified UPI VPA / bank account via **penny-drop, NPCI VPA name-fetch, or RBI AA statement**.
   - **Strict Payer-Name Rule:** Incoming INR UPI credit to Seller MUST originate from a remitter name matching the KYC'd Buyer's legal name. Any third-party / mismatched-name UTR is **auto-rejected** for BNUSD release and flagged for refund-to-source bank account only.
2. **Clean Legal vs. Protocol Boundary:**
   - **Handled 100% by `blocknexa.in` (Regulated FIU-IND Entity):** FIU-IND VDA registration, PMLA Customer Due Diligence, FATF Travel Rule, 5-year encrypted audit bundle retention (`ML-KEM-1024` + cascade AEAD) for Cyber Cell NOC, FINnet STR/CTR reporting, **Section 194S 1% TDS** tracking (`₹50,000` / `₹10,000` annual thresholds, Form 26QE/AIS), and **Section 115BBH** Schedule-VDA reporting.
   - **Handled by `P2PEscrow.sol` (`blocknexa.network`):** Pure, non-custodial escrow state machine emitting transparent settlement events (`OrderSettled`, `OrderResolvedToBuyer`). On-chain contracts **never** deduct INR income tax or grant government/admin seizure backdoors into user wallets or locked escrow reserves.

### B. Asaan Samajh / Hinglish Walkthrough
- **Kya Problem Hai?** Agar `blocknexa.in` ke backend ko smart contract ke paise nikalne ka admin button de dein, toh hacking ya company failure par user ka `BNUSD` chori ho sakta hai. Aur agar India ke FIU-IND KYC, 1% TDS (`Section 194S`), aur third-party UPI name-matching ko ignore karein, toh platform legal action aur NCRP bank freezes mein phas jayega.
- **Protocol Kaise Bachata Hai?**
  - **Zero Admin Clawback:** `blocknexa.in` ke 9 proven security controls (session auth, amount check, multi-key HMAC + `ML-DSA-87`, `SHA3-512` + `BLAKE3` chained ledger, atomic locks, idempotency, payout lock, BSC reconciliation, aur tamper-halt) sirf off-chain fiat/relayer layer ko protect karte hain—`blocknexa.in` kabhi bhi `P2PEscrow.sol` se user ke locked `BNUSD` withdraw nahi kar sakta.
  - **First-Party Name Match:** Buyer sirf apne khud ke KYC-matched bank/UPI se INR bhej sakta hai; kisi teesre victim ke account se aaya paisa reject ho jata hai.
  - **Clear Legal Split:** FIU-IND, PMLA 5-year forensic records, aur `1% TDS` `blocknexa.in` handle karta hai; `P2PEscrow.sol` neutral aur non-custodial rehta hai.
- **Impossibility / Sach Kya Hai?** Smart contract khud Income Tax Department ko INR TDS jama nahi kar sakta aur na hi PMLA STR file kar sakta hai—ye kaam regulated off-chain entity (`blocknexa.in`) ka hi rahega.

### C. Quick Verification Check
`Invariant: blocknexa.in possesses zero admin withdrawal or clawback methods on P2PEscrow.sol; tamper detection can only pause NEW order creation while existing locked orders remain settleable/refundable.`

---

## 6. Dedicated Section: Honest Impossibility Trade-Offs (Zero "Unbreakable" Claims)

### A. Formal Engineering Specification (English)

BlockNexa explicitly rejects marketing claims of "100% unbreakable" fiat-to-crypto escrow. Because INR lives inside off-chain Indian banking/NPCI databases outside BSC consensus, **three fundamental impossibility boundaries** remain and are documented transparently:

1. **Impossibility #1 — The Fiat Oracle Problem (Cryptographic Observation != Irreversible Legal Finality):**
   - *Boundary:* Smart contracts on BSC cannot natively read NPCI UPI switches or RBI RTGS/NEFT ledgers. Even Phase 2 **zkTLS** (Reclaim Protocol / TLSNotary) and **RBI Account Aggregator (AA)** proofs cryptographically verify only *what a bank's HTTPS portal or FIP API reported at timestamp $t$*.
   - *Consequence:* If a bank portal experiences a backend display bug, delays settlement reconciliation, or retroactively flags a transaction after initially showing `SUCCESS_COMPLETED`, on-chain finality has already occurred once `SETTLED` executes. BlockNexa minimizes this window via `HOLD_BANK_SETTLEMENT` on `PENDING_DEEMED` and multi-source AA/zkTLS checks, but cannot eliminate the off-chain oracle gap entirely.

2. **Impossibility #2 — Zero-Bond Buyer Sybil Brief-Lock vs. Liveness Trade-Off:**
   - *Boundary:* Because `P2PEscrow.sol` strictly enforces **`0` crypto collateral from Buyers** (rejecting MAD schemes to enable `0`-crypto onboarding), there is zero on-chain financial slash penalty if a Buyer abandons an unpaid `LOCKED` order.
   - *Consequence:* A Sybil attacker acquiring fresh KYC identities, devices, and UPI VPAs can lock a Seller's `BNUSD` liquidity once per fresh Sybil identity for up to **`T_pay + T_reclaim_grace` (`15 + 5 = 20 minutes`)** before exponential cooldowns (`1h -> 24h -> 7d`) and permanent bans trigger. Eliminating this 20-minute brief-lock completely is mathematically impossible without charging an upfront crypto bond (which breaks R2).

3. **Impossibility #3 — Triangle / MITM Scam NCRP Police Lien & Post-Settlement Bank Chargeback / URCS Impossibility in Pure Solidity:**
   - *Boundary:* Under India's **I4C NCRP / CFCFRMS** cyber-crime framework and **CrPC / BNSS** statutory powers, if a fraudster compromises a genuine KYC'd user's bank account (Account Takeover) or chains layered UPI transfers from a fraud victim, Indian police and banks can place a **debit freeze or lien** on the Seller's bank account days or weeks after `P2PEscrow` reached `SETTLED`. Similarly, **NPCI URCS** chargebacks/disputes can occur post-settlement.
   - *Consequence:* Pure Solidity smart contracts **cannot** prevent Indian law enforcement from freezing a Seller's bank account and **cannot** unilaterally claw back `BNUSD` already transferred to an external self-custody wallet (doing so would require centralized admin seizure backdoors incompatible with non-custodial `BNUSD`). Therefore, defense relies on off-chain **first-party KYC/VPA name-matching**, tiered order caps, and **5-year PMLA encrypted forensic bundles** (`orderId`, KYC, UTR, `txHash`, IP/device logs) so an innocent Seller can obtain an expeditious Cyber Cell NOC / lien release.

### B. Asaan Samajh / Hinglish Walkthrough
- **Kya Problem Hai?** Aksar crypto projects jhootha daava karte hain ki unka P2P protocol "100% hack-proof aur unbreakable" hai. Asliyat mein jab ek side par INR bank system aur dusri side par blockchain ho, toh teen mathematical aur legal limits ko koi code khatam nahi kar sakta.
- **Impossibility / Sach Kya Hai? (3 Kadwe Sach):**
  1. **Fiat Oracle Problem:** `zkTLS` aur `RBI AA` sirf yeh proof dete hain ki bank ke server ne time `t` par `SUCCESS` dikhaya—blockchain khud NPCI ke database ke andar nahi baith sakta.
  2. **Zero-Bond Brief-Lock:** Kyunki naye Buyer se `0` deposit liya jata hai, agar koi attacker naye KYC/device le aaye toh woh ban hone se pehle ek baar Seller ki liquidity ko `15–20 minutes` tak lock kar sakta hai. Isko `0` karne ke liye MAD deposit lagana padega, jo naye user ke liye unacceptable hai.
  3. **NCRP Police Lien & Bank Chargeback:** Agar kisi attacker ne kisi asli user ka bank account hack karke (`Account Takeover`) Seller ko UPI bhej diya aur `SETTLED` ke baad NCRP police complaint hui, toh Solidity code Indian police ya bank ka account freeze nahi rok sakta—aur na hi `BNUSD` ko bina admin backdoor ke wapas kheench sakta hai. Iska asli ilaaj sirf off-chain strict **first-party VPA name-match** aur 5-year **PMLA forensic evidence bundle** hai jisse Seller Cyber Cell se NOC le sake.

### C. Quick Verification Check
`Invariant: Zero claims of "unbreakable" fiat finality exist; all three impossibility boundaries map to concrete off-chain, timer, and forensic mitigations.`

---

## 7. Verification Cross-Check Against `PROJECT.md` & R2/R5/R6 Acceptance Criteria

| Acceptance Criterion | Specification Coverage | Status |
|---|---|---|
| All 10 canonical states (`OPEN`, `LOCKED`, `PAID_PENDING_VERIFY`, `HOLD_BANK_SETTLEMENT`, `DISPUTED`, `SETTLED`, `RESOLVED_TO_BUYER`, `RESOLVED_TO_SELLER`, `EXPIRED_REFUNDED`, `CANCELLED`) | §1.1–§1.4 (Diagram, Structs, Exhaustive Transition Table) | VERIFIED |
| All 6 canonical timers (`T_pay=15m`, `T_reclaim_grace=5m`, `T_verify=30m`, `T_bank_hold=24h..120h`, `T_evidence=24h`, `T_jury_vote=48h`) + `T_appeal=24h` + block-rate `postOutageGraceWindow` (`_trackChainLiveness`) | §1.2, §1.3 & §1.4 (single-trigger non-re-pushing guard + `reclaimExpired` early persist + `HOLD_BANK_SETTLEMENT` coverage) | VERIFIED |
| Bounded `DISPUTED` lifecycle (`finalizeInitialRuling`, `T_appeal=24h`, `escalateAppeal` `5-of-7`, `finalizeAppealRuling`, `redrawQuorumOrFallback` max 1 redraw + deterministic fallback, `claimDisputePayout`) | §1.1, §1.4, §1.6 & §4.2 | VERIFIED |
| Phase 1 (BSC Testnet `97`) vs Phase 2 (`IZkTlsVerifier` active-order pinning) + Safety/Liveness Invariants | §1.5 & §1.6 | VERIFIED |
| `0`-crypto Buyer (`0 BNUSD`, `0 USDT`, `0 BNB`) via `RelayerForwarder.sol` + `BNUSD.sol` + bound `(relayerFeeRecipient, relayerFeeCapBnusd)` + relayer griefing defenses + MAD rejection | §1.4 & §2.1–§2.4 | VERIFIED |
| zkTLS (`Reclaim`/`TLSNotary`) + RBI AA + bank cert-pinning reality + salted VPA + `X25519 + ML-KEM-1024` + client pre-pay `sellerVpaHash` check + dual nullifiers (`usedUtrNullifiers` + `usedUtrGlobal` across all release/dispute exits) + `BNX-<shortOrderId>` memo + anti-extension/CAPTCHA | §1.4 & §3.1–§3.4 | VERIFIED |
| Zero manual founder video review; `ArbitratorRegistry.sol` (`3-of-5`, `5-of-7` appeal, commit-reveal, slashing, unlocked `totalActiveSlashableStake()`, per-dispute `perDisputeBondBnusd` lock) | §4.1–§4.2 | VERIFIED |
| `blocknexa.in` 9 controls + first-party KYC/VPA name-matching + FIU-IND/PMLA/1% TDS boundary + zero admin clawback | §5.1–§5.2 | VERIFIED |
| Dedicated Honest Impossibility Trade-Offs (Fiat Oracle, Sybil Brief-Lock, NCRP Lien/URCS) | §6 | VERIFIED |
| R6 Bilingual Hinglish paired walkthroughs preserving exact identifiers + zero `.sol`/`.js`/`.ts` files | §0–§7 | VERIFIED |

### B. Asaan Samajh / Hinglish Walkthrough
- **Kya Problem Hai?** Agar specification ke alag-alag sections `PROJECT.md` ke timers, state names, ya nullifiers se match na karein, toh M1/M3/M4 aur audit stage par bugs aur contradictions aa jate hain.
- **Protocol Kaise Bachata Hai?** Upar wali matrix confirm karti hai ki `P2PEscrow.sol` ke sabhi `10` states, `6` canonical timers + `T_appeal` + block-rate `postOutageGraceWindow`, `usedUtrNullifiers` + `usedUtrGlobal` guards, `0`-crypto Buyer + bound `relayerFeeRecipient` + MAD rejection, `zkTLS` / `RBI AA` / `ArbitratorRegistry.sol` unlocked stake cap, `blocknexa.in` ke `9` controls, aur `3` honest impossibility boundaries 100% aligned hain.
- **Impossibility / Sach Kya Hai?** Yeh sirf engineering blueprint specification hai; actual BSC Testnet/Mainnet launch se pehle Solidity contracts ko Foundry fuzzing, invariant tests, aur external security audit pass karna mandatory hoga.

### C. Quick Verification Check
`Invariant: 100% of PROJECT.md M2 Interface Contracts, Core System Invariants, and R2/R5/R6 requirements are verified with zero executable source files created.`
