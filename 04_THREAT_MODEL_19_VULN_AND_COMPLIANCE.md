# 04 — 19-Vulnerability Threat Model, Non-Custodial Scope Boundary & Phase 1→2 Roadmap (`BNUSD-SPEC-04`)

> **Document ID:** `BNUSD-SPEC-04` | **Requirements Covered:** `R4` (19-Vulnerability Mitigation Matrix & Non-Custodial Scope Boundary), `R5` (Phase 1→2 Roadmap, Migration Safety & Implementation-Readiness Checklist), `R6` (Bilingual English + Roman-Script Hinglish Accessibility)
> **Target Network:** BNB Smart Chain (`BEP-20`) — Phase 1: BSC Chapel Testnet (`Chain ID 97`) → Phase 2: BSC Mainnet (`Chain ID 56`, post-Pascal `EIP-7702` / `EIP-1153` / Fermi fast finality)
> **Scope & Honesty Principle:** Production engineering specification ONLY (zero deployable `.sol`, `.ts`, or `.py` source files). Every threat mitigation states exact on-chain and off-chain controls alongside honest impossibility trade-offs — **zero "unbreakable," "100% hack-proof," or absolute security claims** are made anywhere in this document.
> **Authoritative Cross-References:** `PROJECT.md` (Interface Contracts & Core System Invariants #1–#5), [`01_BNUSD_STABLECOIN_SPEC.md`](./01_BNUSD_STABLECOIN_SPEC.md), [`02_P2P_ESCROW_AND_ZKTLS_SPEC.md`](./02_P2P_ESCROW_AND_ZKTLS_SPEC.md), [`03_CRYPTOGRAPHY_AND_KEY_MANAGEMENT_SPEC.md`](./03_CRYPTOGRAPHY_AND_KEY_MANAGEMENT_SPEC.md).

---

## Section 1 — Threat Model Methodology & Trust Assumptions

### 1.1 Normative Threat Modeling Framework

BlockNexa / BNUSD is a strictly non-custodial, decentralized protocol on BNB Smart Chain (`BEP-20`) with no protocol-operated fiat rails or centralized intermediation. Its security analysis spans three distinct domains: (1) deterministic BNB Smart Chain (`BEP-20`) EVM execution, (2) off-chain PQC-hardened Web3 dApp/relayer infrastructure (`blocknexa.network`), and (3) external peer-to-peer banking rails (`NPCI UPI`, `RBI Account Aggregator`) interacted with directly by peers. A threat model that assumes blockchain consensus alone can enforce fiat finality or prevent external bank liens is structurally unsound.

Therefore, every control in this specification is evaluated under an **explicit adversary model** assuming:
- **Dolev-Yao Network Adversary + HNDL Collector:** Passive and active interception of all public HTTP/TLS traffic, capable of storing ciphertexts today for future Cryptographically Relevant Quantum Computer (CRQC) decryption (**Harvest Now, Decrypt Later**).
- **Byzantine Counterparties & Sybil Operators:** Malicious P2P buyers attempting free-wallet liquidity DoS, UTR replay, or `PENDING` UPI spoofing; malicious sellers attempting walk-away hostage-taking or late-click mempool front-running; arbitrageurs exploiting collateral depegs, token quirks, or rounding dust.
- **Compromised Backend / Single-Key Failure:** Partial compromise of `blocknexa.in` API workers, database snapshots, relayer hot wallets, or a subset of multisig signers.
- **External Systemic Shocks:** Issuer blacklisting (`USDT`/`USDC` freezing `ReserveVault.sol`), BSC validator stalls/reorgs, oracle stale/divergent feeds, and Indian banking `T+1`–`T+5` pending reversals or NCRP cyber-crime liens.

### 1.2 Formal Trust Boundary Matrix

| Trust Domain / Component | What Is Trusted (Scoped Assumptions) | What Is Explicitly NOT Trusted (Adversarial / Untrusted) | Enforced Boundary & Failure Mode |
|---|---|---|---|
| **Off-Chain Relayer & Supporting Services** *(Non-Custodial Infrastructure)* | Enforces technical integrity controls (`ML-DSA-87`, `SHA3-512` + `BLAKE3` audit ledger, cascade AEAD, pre-broadcast simulation, `PAYOUTS_HALTED` circuit breaker on off-chain relayer anomalies). No fiat rails, compliance middleware, or tax-withholding hooks. | **NOT trusted with user collateral custody or unbacked minting.** Compromised off-chain workers or operators must NOT be able to mint `BNUSD` or drain `ReserveVault.sol` / `P2PEscrow.sol`. | Zero `BNUSD.mint()`, `BNUSD.burnFrom()`, `ReserveVault.release()`, or `P2PEscrow` clawback keys. Any 1-wei ledger/PoR delta trips `PAYOUTS_HALTED = true` off-chain while `redeem()` / `redeemBasket()` remain open on-chain. |
| **`blocknexa.network`** *(Static / IPFS dApp & PoR Portal)* | Static bundle integrity protected by Subresource Integrity (`SRI`), strict Content-Security-Policy (`CSP`), and IPFS CID / ENS content-addressing; reads BSC RPC state directly. | **NOT trusted as a financial custodian or hidden backend signer.** Individual third-party RPC providers may lag or lie if unverified; malicious browser extensions may attempt DOM/QR tampering. | Users verify `(orderId, amount, recipient, sellerVpaHash)` inside native MetaMask / Trust Wallet `EIP-712` prompts; PoR dashboard supports user-selectable BSC RPCs and queries `BNUSD.totalSupply()`, `ReserveVault.accountingReserve()`, `MintRedeem.solvencyRatioBps()`, and `ReserveVault.isVaultBlacklisted()`. |
| **BSC Validators / Mempool / Consensus** | Eventual inclusion of valid non-reverting transactions and deterministic EVM execution; post-Fermi fast finality (`~0.45s` blocks, `~0.65s–2s` finality). | **NOT trusted against short-horizon MEV/front-running, temporary censorship, or chain halts.** Mempool observers see pending `permit()`, `markPaid()`, and `reclaimExpired()` calls. | `MintRedeem` wraps `permit()` in allowance pre-check + `try/catch`; `P2PEscrow` enforces `T_reclaim_grace = 5 minutes` + `_trackChainLiveness()` / `postOutageGraceWindow` (`30 minutes`); `blocknexa.in` Control #8 reconciles finalized blocks only. |
| **Chainlink & Pyth Oracles (`OracleRouter.sol`)** | Decentralized off-chain aggregation (`Chainlink` Mainnet `0xB97Ad0...4320` USDT / `0x51597f...A163` USDC + `Pyth` Network) within per-feed `maxStaleness` (`86700s` USDT / `1200s` USDC) and `<= 30 bps` (`0.3%`) cross-oracle deviation. | **NOT trusted unconditionally or across DEX spot pools.** Single-oracle compromise, stale heartbeats, or `> 30 bps` divergence are treated as adversarial/unhealthy. | Fails closed (`isHealthy = false`): halts new `mint()` immediately; prolonged oracle failure or `[0.98e18, 1.02e18]` violation triggers deterministic pro-rata `redeemBasket()`. Testnet `97` uses `MockV3Aggregator` with identical `AggregatorV3Interface`. |
| **NPCI UPI / External Peer Banking Rails** | External peer-to-peer clearing rails settled directly between counterparties' bank accounts; `T+1` to `T+5` NPCI auto-reversal SLA for `PENDING` transactions. | **NOT natively observable on BSC; NOT immune to `PENDING` delays, `URCS` chargebacks, or external bank liens.** Mobile banking apps enforce TLS cert pinning & RASP, blocking mobile MITM zkTLS. | `HOLD_BANK_SETTLEMENT` (`T_bank_hold = 24 hours` up to `120h`) blocks BNUSD release on `PENDING`; peer-verified VPA commitments + client-side encrypted evidence bundles mitigate Triangle risk; zero false claims of on-chain bank-lien immunity. |
| **`IZkTlsVerifier` / Reclaim / TLSNotary / RBI AA** | Cryptographically verifies TLS session transcripts from desktop web NetBanking portals (Phase 2) or ReBIT FIP digitally-signed JSON statements (`RBI Account Aggregator`) pinned per order at `createOrder()`. | **NOT trusted on client DOM/screenshots/videos.** Desktop NetBanking HTML selectors can break on UI redesigns; mobile app cert pinning blocks retail mobile zkTLS. | Zero screenshots/videos accepted; `pinnedZkTlsVerifier` immutable per active order; `ArbitratorRegistry.sol` (`3-of-5` commit-reveal staked jury, `5-of-7` appeal) handles edge disputes without founder video review. |
| **`PQGuard.sol` / `TimelockGovernance.sol` / `IPQVerifier.sol`** | Hash-only security (`keccak256` `WOTS+` + `h=10` Merkle tree, `usedLeafBitmap`) and `ERC-7913` + `EIP-712` agility; `3-of-5` Hardware Multisig + `48h`/`72h`/`7d` Timelock; `2-of-3` `PauseGuardian`. | **NOT trusted to override `ReserveVault` custody, replace `MintRedeem`, or block user redemptions.** Even compromised `3-of-5` ECDSA keys are vetoable/freezable via `PQGuard` `VETO_TIMELOCK` / `QUANTUM_FREEZE`. | `PauseGuardian` can pause **only** `mint()` and `newEscrow()` — never `redeem()` or `redeemBasket()`; `BNUSD` & `ReserveVault` permanently lock `mintRedeem` at deploy (zero migration backdoor). |

### 1.3 Explicit Impossibility & Residual-Risk Stance

BlockNexa makes **zero** "unbreakable," "100% hack-proof," or "mathematically invincible" claims. Four fundamental boundaries cannot be eliminated by smart contracts or cryptography alone:
1. **The Fiat Oracle Boundary:** Even Phase 2 `zkTLS` and `RBI AA` prove only what a bank HTTPS portal or FIP API reported at timestamp $t$; BSC smart contracts cannot prevent a post-settlement `NPCI URCS` reversal or override Indian statutory bank freezes.
2. **Zero-Bond Sybil Brief-Lock Boundary:** Requiring `0` crypto deposit from `0`-crypto buyers (rejecting MAD) means a Sybil attacker with fresh wallets can lock Seller liquidity once per wallet for up to `T_pay + T_reclaim_grace` (`20 minutes`) before cooldowns and rate limits trigger.
3. **Issuer Blacklist Boundary:** `BNUSD` supports Binance-Peg `USDT` and `USDC`, whose issuers retain off-chain/contract `blacklist()` authority over `ReserveVault`. Diversification (`capBps`), real-time PoR (`totalLiquidCollateralValue18()`), and `releaseOrEarmark()` / `frozenClaims` contain the blast radius but cannot prevent an issuer from freezing its own token contract.
4. **Endpoint & Classical EOA Boundary:** Compromised user devices (OS malware/keyloggers hijacking UPI apps or MetaMask signing screens) and individual user `secp256k1` EOAs remain exposed to endpoint compromise and future L1 CRQCs until L1 PQC smart accounts (`EIP-7702` + `ERC-7913` + native BSC PQC precompiles) mature.

### 1.4 Asaan Samajh / Hinglish Walkthrough (Section 1)

- **Kya Problem Hai?**
  Kisi bhi hybrid crypto + INR protocol mein sirf smart contract strong hona kaafi nahi hota — kyunki ismein BSC blockchain, `blocknexa.in` backend, Chainlink/Pyth oracles, Indian UPI banks, aur user ka browser/wallet sab alag-alag trust boundaries mein aate hain.
- **Threat Model Kaise Banaya Gaya Hai?**
  Humne har layer ko **adversarial** maana hai: `blocknexa.in` ke paas `BNUSD` mint karne ya `ReserveVault.sol` se paisa nikaalne ki koi power nahi hai; `OracleRouter.sol` har price ko Chainlink + Pyth se double-check karta hai; `P2PEscrow.sol` `PENDING` UPI status par release rok kar `HOLD_BANK_SETTLEMENT` mein daalta hai; aur `PQGuard.sol` ECDSA multisig compromise hone par bhi `QuantumFreeze` aur `VETO_TIMELOCK` se protocol ko bacha sakta hai.
- **Impossibility / Sach Kya Hai?**
  Koi bhi system "100% unbreakable" nahi hota. Solidity code Indian police ke NCRP bank freeze ko, Tether/Circle ke token blacklist ko, ya user ke phone mein ghuse virus ko nahi rok sakta — isliye har risk ke liye transparent containment aur recovery design ki gayi hai.
- **Quick Verification Check:** Confirm every domain in §1.2 maps to an explicit fail-closed invariant (`totalVerifiedCollateralValue18() >= BNUSD.totalSupply()`, zero admin `ReserveVault` sweep, and zero unilateral `blocknexa.in` escrow clawback).

---

## Section 2 — Complete 19-Vulnerability Mitigation Matrix (`#1`–`#19`)

### 2.1 Master Index Table (`#1`–`#19`)

| # | Category | Vulnerability | Primary On-Chain Defense (`Contract.symbol`) | Primary Off-Chain / `blocknexa.in` Defense | Residual / Impossibility Trade-Off |
|---|---|---|---|---|---|
| **1** | P2P & Fiat Oracle | Fiat Oracle Problem | `P2PEscrow.sol`: `IZkTlsVerifier.verifyPaymentProof()`, `settleWithZkTls()`, `finalizeRelease()`, `ArbitratorRegistry.sol` | Automated `ML-DSA-87` + `ECDSA` AA/webhook attestations; desktop zkTLS + RBI AA FIP JSON; zero founder video review | zkTLS/AA proves bank state at $t$, not irreversible legal finality; mobile apps block zkTLS via cert pinning |
| **2** | P2P & Fiat Oracle | Free-Wallet Ransom / Griefing | `T_pay = 15m`, `T_reclaim_grace = 5m`, `reclaimExpired()`, `activeBuyerOrderCount == 0`, `buyerCooldownUntil` | `1` active order per wallet/device/VPA hash; `1h -> 24h -> 7d` exponential cooldowns; JIT EIP-712 quote check | Sybil with fresh wallets can lock liquidity once per wallet for `20m` without MAD bond |
| **3** | P2P & Fiat Oracle | Seller Non-Release / Walk-Away | `PAID_PENDING_VERIFY`, `T_verify = 30m` (`confirmDeadline`), permissionless `settleWithZkTls()` & `finalizeRelease()`, `escalateDispute()` | Automated AA/bank polling + gasless relayer submission of `finalizeRelease()` for `0 BNB` buyers | Requires valid proof availability before dispute escalation if Seller refuses cooperation |
| **4** | P2P & Fiat Oracle | Late-Click Race Condition | `T_reclaim_grace = 5m` (`sellerReclaimAt = paymentDeadline + 5m`), `markPaid()`, `_trackChainLiveness()`, `postOutageGraceWindow` | UPI intent expiry aligned with `paymentDeadline`; auto-refund INR if paid after `reclaimExpired()` | Post-reclaim late INR payment cannot claw back BNUSD on-chain; handled via bank refund |
| **5** | P2P & Fiat Oracle | CAPTCHA & Extension Flaws | Native wallet `EIP-712` signing of `(orderId, amount, buyerRecipient, sellerVpaHash, shortOrderId)` | Zero trust in client DOM/screenshots; strict CSP + SRI; `HMAC-SHA256` + `BLAKE3` + `ML-DSA-87` QR verification | OS-level endpoint malware altering wallet/UPI screen directly sits outside protocol control |
| **6** | P2P & Fiat Oracle | P2P Seesaw Paradox | Asymmetric state timers: `T_pay = 15m` vs `T_verify = 30m` vs `T_bank_hold = 24h..120h` (`HOLD_BANK_SETTLEMENT`) | Bank-state classification routing `PENDING` to `HOLD_BANK_SETTLEMENT` instead of premature refund/release | Cannot grant `<1 min` instant release when NPCI/bank settlement itself hangs `PENDING` |
| **7** | Hidden / India UPI | Triangle / MITM UPI Scam (NCRP Lien) | `sellerVpaHash` on-chain only; `buyerIdentityCommitment`; zero admin BNUSD freeze backdoor | Peer-level first-party VPA verification UX; payer-mismatch rejection by Seller; client-side cascade-AEAD evidence export | External banking-rail fraud or account takeover can still trigger external NCRP bank liens outside protocol control |
| **8** | Hidden / India UPI | UTR / Payment Proof Replay | `usedUtrNullifiers[keccak256(abi.encode(utrHash, sellerVpaHash, amountInrPaise))]`, `usedUtrGlobal[utrHash]`, `shortOrderId` | `BNX-<shortOrderId>` UPI `tr`/`tn` memo binding + `UNIQUE(utr_hash)` + `BLAKE3` idempotency keys | External non-BlockNexa UTRs require `BNX-` memo + `txTimestamp in [lockedAt, sellerReclaimAt]` check |
| **9** | Hidden / India UPI | Pending / Reversed UPI Transactions | `HOLD_BANK_SETTLEMENT`, `reportBankPending()`, `T_bank_hold = 24h` (up to `120h`), `refundReversedUpi()`, `ProofPaymentStatus.SUCCESS_COMPLETED` | Strict rejection of `PENDING`/`INITIATED`/`DEEMED` webhooks; NPCI `T+1`–`T+5` polling | Post-settlement `URCS` chargebacks after `SETTLED` cannot be clawed back from self-custody BNUSD |
| **10** | Hidden / India UPI | Sybil Reputation Farming | `activeBuyerOrderCount`, `buyerCooldownUntil`, `maxOrderValueBnusd < totalActiveSlashableStake()` | Logarithmic unique-counterparty graph scoring; reputation is informational only and never bypasses `zkTLS` proofs | Permissionless wallets can wash-trade; therefore cryptographic per-trade `zkTLS` proofs remain mandatory |
| **11** | Hidden / India UPI | Arbitrator Collusion / Bribery | `ArbitratorRegistry.sol`: `3-of-5` commit-reveal (`T_jury_vote = 48h`), `5-of-7` appeal (`T_appeal = 24h`), `maxOrderValueBnusd < totalActiveSlashableStake()`, `perDisputeBondBnusd > 2 * orderValue / quorum` | VRF/commit-reveal assignment + `X25519 + ML-KEM-1024` redacted evidence + `50%` slashing on contradiction | Off-chain bribery > majority slashable stake prevented only if stake caps are strictly enforced |
| **12** | Stablecoin / Contract | Multi-Collateral Depeg Bank Run | `OracleRouter.getSafePrice()`, soft halt outside `[0.995e18, 1.005e18]`, `isBasketModeActive()` & `redeemBasket()` outside `[0.98e18, 1.02e18]`, `capBps` | Live PoR monitoring on `blocknexa.network`; `blocknexa.in` Control #2 liquidity/price quote gating | Permanent `$0` collapse of a vaulted asset is shared pro-rata across holders via `redeemBasket()` |
| **13** | Stablecoin / Contract | Centralized Issuer Blacklist Risk | `totalLiquidCollateralValue18()`, `isVaultBlacklisted()`, `syncCollateralFreeze()`, `releaseOrEarmark()`, `frozenClaims`, `claimFrozenCollateral()` | Multi-collateral `capBps` diversification; `blocknexa.network` real-time `isBlackListed`/`isFrozen` PoR alert | Solidity cannot stop Tether/Circle from calling `blacklist(ReserveVault)` on their token contracts |
| **14** | Stablecoin / Contract | Oracle Staleness / Manipulation / BSC Outage | `OracleRouter`: `86700s` USDT / `1200s` USDC `maxStaleness`, `<= 30 bps` (`0.3%`) Pyth check, `MockV3Aggregator` (Testnet `97`); `P2PEscrow._trackChainLiveness()`, `postOutageGraceWindow` | Off-chain oracle health monitors + `ML-DSA-87` operational status alerts; finalized-block reconciliation | Simultaneous halt of both Chainlink & Pyth fails closed (`mint` paused; `redeemBasket` safe exit) |
| **15** | Stablecoin / Contract | Token Quirks & Precision Exploits | `MintRedeem.sol`: `1..18` dec norm, `balAfter - balBefore`, `Floor` output / `Ceil` fee, `MIN_AMOUNT = 1e15`, `SafeERC20`, `accountingReserve[token]`, `EIP-1153` | Onboarding token audit checklist forbidding rebasing/fee-on-transfer tokens; Foundry invariant fuzzing | Zero mathematical drain under enforced `SafeERC20`, balance-delta, and directional rounding rules |
| **16** | Stablecoin / Contract | Gasless Relayer Griefing | `RelayerForwarder.sol` (`ERC2771Forwarder`), `EntryPoint v0.7` (`0x0000...da032`) + `EIP-7702`, `Permit2` (`0x0000...78BA3`), `executeWithFee()`, `PermitParams` nonces `k`/`k+1` | Mandatory pre-broadcast `eth_call` simulation; per-address/global BNB rate limits; session/VPA-hash quota for `lockOrder` | Onboarding `0`-BNB user subsidies on failed `lockOrder` must be rate-limited via relayer quotas |
| **17** | Stablecoin / Contract | Single-Key Compromise | Zero EOA admin; immutable `BNUSD`/`ReserveVault`; `2-of-3` `PauseGuardian` (pause mint/newEscrow only); `3-of-5` Multisig + `TimelockGovernance` (`48h`/`72h`/`7d`) + `PQGuard` | FIPS 140-3 Level 3 HSM; multi-key `HMAC-SHA256` + `BLAKE3` + `ML-DSA-87`; `3-of-5` Shamir `SLH-DSA`; Control #9 `PAYOUTS_HALTED` | Simultaneous compromise of `3-of-5` Multisig + `PQGuard` custodians allows `7d`-delayed `MintRedeem` swap (exit open) |
| **18** | Quantum | Quantum Transition Risk | `PQGuard.sol` (`Keccak-256 WOTS+` `n=32,w=16,len=67` + `h=10` Merkle `2,464 B`, `uint256[4]` `usedLeafBitmap`, `QuantumFreeze`), `IPQVerifier.sol` (`ERC-7913` + `EIP-712`) | RFC 10024 TLS (`0x11EC`/`0x11ED`), `X25519 + ML-KEM-1024`, `ML-DSA-87`, `SLH-DSA`, dual AEAD (`AES-256-GCM` + `XChaCha20-Poly1305`), dual hash (`SHA3-512` + `BLAKE3`) | User `secp256k1` EOAs remain exposed to L1 CRQC forgery until wallets + BSC adopt native PQC smart accounts |
| **19** | Scope Boundary | Centralized VDA / Tax / Fiat Intermediation | Neutral, strictly non-custodial `BNUSD.sol`, `ReserveVault.sol`, `MintRedeem.sol`, `P2PEscrow.sol` (zero KYC gates, zero freeze backdoors, zero tax-withholding hooks) | None — no protocol-operated fiat rails, compliance middleware, or tax-withholding hooks | Centralized VDA obligations (such as FIU-IND registration, PMLA KYC, or 1% TDS collection) are out of scope for this strictly non-custodial, decentralized protocol |

---

### 2.2 Detailed Per-Vulnerability Mitigation Specifications (`#1`–`#19`)

---

#### Vulnerability `#1`: Fiat Oracle Problem (P2P & Fiat Oracle)

1. **Attack Vector:** BNB Smart Chain validators and smart contracts have zero native visibility into NPCI UPI or Indian bank ledgers. Either a malicious Buyer fabricates a UPI payment proof to claim `BNUSD` without transferring INR, or a malicious Seller receives INR and falsely claims non-receipt.
2. **Concrete On-Chain Defense:**
   - `P2PEscrow.sol` separates primary proof verification into `IZkTlsVerifier` (`pinnedZkTlsVerifier` locked per `EscrowOrder` at `createOrder()`), callable via permissionless `settleWithZkTls(uint256 orderId, bytes calldata zkTlsProof)` and `finalizeRelease(uint256 orderId, bytes calldata attestProof)`.
   - `IZkTlsVerifier.verifyPaymentProof()` enforces 6 cryptographic predicates: TLS/AA session authenticity, `claim.amountInrPaise == order.amountInrPaise`, `claim.receiverVpaHash == order.sellerVpaHash`, `claim.txTimestamp in [order.lockedAt, order.sellerReclaimAt]`, `claim.memoOrderId == order.shortOrderId` (`BNX-<shortOrderId>`), and `claim.status == ProofPaymentStatus.SUCCESS_COMPLETED`.
   - Zero manual founder video review exists anywhere in `P2PEscrow.sol`; unresolvable disputes route exclusively to `ArbitratorRegistry.sol` (`escalateDispute()` -> `3-of-5` commit-reveal).
3. **Concrete Off-Chain / `blocknexa.in` Defense:**
   - **Phase 1:** `blocknexa.in` automated bank/UPI webhook + ReBIT **RBI Account Aggregator (AA)** FIP digitally-signed JSON statements attested with `ML-DSA-87` (`ctx = "BNUSD-ZKTLS-RECEIPT-v1"`) + `ECDSA` (`trustedAttestorRegistry`), linked via Control #4 (`SHA3-512` + `BLAKE3` chained ledger).
   - **Phase 2:** Desktop web NetBanking **zkTLS** (Reclaim Protocol / TLSNotary circuits) + RBI AA signed JSON verifiers. Retail mobile UPI apps (`GPay`, `PhonePe`, `HDFC App`) are explicitly NOT targeted for client-side MITM zkTLS due to TLS certificate pinning and Play Integrity / RASP.
4. **Residual / Impossibility Trade-Off:** Even `zkTLS` and `RBI AA` cryptographically prove *only what a bank HTTPS portal or FIP API reported at timestamp $t$* — not irreversible legal finality if a bank backend suffers a display bug or later reverses/freezes funds via `URCS` or `NCRP`.
5. **Hinglish Explanation + Verification Check:**
   - *Asaan Samajh:* BSC blockchain Indian bank ke database ke andar nahi jhaank sakta — isko Fiat Oracle Problem kehte hain. Isliye `P2PEscrow.sol` client screenshots ya founder ke manual video review par bilkul bharosa nahi karta; Phase 1 mein `ML-DSA-87`-signed RBI AA / bank webhooks aur Phase 2 mein desktop `zkTLS` (`IZkTlsVerifier`) + `ArbitratorRegistry.sol` proof check karke hi `SETTLED` karta hai. Sach yeh hai ki `zkTLS` bhi sirf bank server ke us waqt ke `SUCCESS` status ka proof deta hai, future bank reversal ko nahi rok sakta.
   - *Verification Check:* Confirm `P2PEscrow.settleWithZkTls()` reverts if any of the 6 `VerifiedPaymentClaim` predicates fail or `claim.status != SUCCESS_COMPLETED`.

---

#### Vulnerability `#2`: Free-Wallet Ransom / Griefing (P2P & Fiat Oracle)

1. **Attack Vector:** Because `0`-crypto Buyers post zero security deposit (`Core Invariant #3`), a griefing attacker generates unlimited free wallets, calls `lockOrder()` on Seller escrows, and never pays INR — locking Seller `BNUSD` liquidity indefinitely or extorting Sellers for off-chain ransom to cancel.
2. **Concrete On-Chain Defense:**
   - **Short Pre-Payment Lock:** `T_pay = 15 minutes` (`paymentDeadline = lockedAt + 15 minutes`) and `T_reclaim_grace = 5 minutes` (`sellerReclaimAt = paymentDeadline + 5 minutes`). Any unpaid `LOCKED` order unlocks via permissionless `reclaimExpired(orderId)` -> `EXPIRED_REFUNDED`.
   - **Per-Buyer Concurrency & Cooldown:** `P2PEscrow.sol` enforces `activeBuyerOrderCount[buyer] == 0` on `lockOrder()` (max 1 active order per wallet) and enforces `block.timestamp >= buyerCooldownUntil[buyer]` with exponential penalties (`1h -> 24h -> 7d`) applied inside `reclaimExpired()`.
   - **Zero MAD:** `lockOrder()` strictly requires `0` `BNUSD`/`USDT`/`BNB` from Buyer, preventing bilateral hostage extortion (`0` Buyer deposit to freeze).
3. **Concrete Off-Chain Relayer / UI Defense:**
   - Optional off-chain relayer rate-limiting enforces the `1` active order cap across device attestation and VPA hashes and applies progressive relayer cooldowns after repeated unpaid expiries.
   - Makers/Sellers publish off-chain `EIP-712` JIT quotes so `lockOrder()` executes only after passing relayer cooldown/rate-limit checks.
4. **Residual / Impossibility Trade-Off:** Without a Buyer crypto bond (explicitly rejected by `R2`), a Sybil attacker who rotates fresh wallets, devices, and VPAs can still lock a Seller's order once per fresh wallet for up to `T_pay + T_reclaim_grace = 20 minutes` before cooldowns/rate limits trigger.
5. **Hinglish Explanation + Verification Check:**
   - *Asaan Samajh:* Kyunki naye Buyer se `0` crypto deposit liya jata hai, koi free wallet bana kar Seller ka `BNUSD` lock karne ki koshish kar sakta hai. Isliye `P2PEscrow.sol` sirf `15 minutes` (+ `5 minutes` grace) ka pre-payment window deta hai, ek waqt mein sirf `1` active order (`activeBuyerOrderCount`) allow karta hai, aur pay na karne par `1h -> 24h -> 7d` exponential cooldown lagata hai. Impossibility yeh hai ki naya Sybil wallet ek baar `20 minutes` tak liquidity rok sakta hai bina MAD deposit lagaye.
   - *Verification Check:* Confirm `lockOrder()` requires `0` value transfer from `buyer`, checks `activeBuyerOrderCount[buyer] == 0`, and `reclaimExpired()` unlocks Seller `BNUSD` deterministically at `sellerReclaimAt`.

---

#### Vulnerability `#3`: Seller Non-Release / Walk-Away (P2P & Fiat Oracle)

1. **Attack Vector:** Buyer sends genuine INR via UPI to Seller's VPA, submits the 12-digit UTR via `markPaid()`, and the Seller walks away, loses access, or maliciously refuses to call `sellerRelease()` — attempting to trap Buyer's INR and reclaim `BNUSD` later.
2. **Concrete On-Chain Defense:**
   - Once `markPaid(orderId, utrHash, proofHint)` transitions the order from `LOCKED` to `PAID_PENDING_VERIFY`, `sellerReclaimAt` can **never** trigger `reclaimExpired()` (which strictly requires `state == LOCKED`), and `cancelOrder()` strictly requires `state == OPEN`.
   - At any point in `PAID_PENDING_VERIFY`, **anyone** (Buyer, Relayer, or Keeper) can call permissionless `settleWithZkTls(orderId, zkTlsProof)` — or after `T_verify = 30 minutes` (`confirmDeadline = paidMarkedAt + 30 minutes`), permissionless `finalizeRelease(orderId, attestProof)` with a verified `SUCCESS` AA/bank attestation — transferring `amountBnusd` to `buyerRecipient` (`SETTLED`) with zero Seller signature needed.
   - If Seller neither releases nor proves contradiction before `confirmDeadline`, Buyer (or Relayer) calls `escalateDispute(orderId, evidenceHash)` -> `DISPUTED` -> `ArbitratorRegistry.sol` rules `RESOLVED_TO_BUYER`.
3. **Concrete Off-Chain / `blocknexa.in` Defense:**
   - `blocknexa.in` / `RelayerForwarder.sol` automatically submits `markPaid()`, `settleWithZkTls()` / `finalizeRelease()`, or `escalateDispute()` gaslessly (`0 BNB`) on behalf of Buyer using pre-signed `ForwardRequest` payloads, and monitors `confirmDeadline` via automated keeper alerts.
4. **Residual / Impossibility Trade-Off:** If `zkTLS` or bank AA portals suffer simultaneous maintenance during `T_verify`, settlement shifts to `ArbitratorRegistry.sol` (`T_evidence = 24h` + `T_jury_vote = 48h`), delaying Buyer's `BNUSD` receipt by up to `72 hours` (or `96 hours` with `T_appeal = 24h`) rather than instant release.
5. **Hinglish Explanation + Verification Check:**
   - *Asaan Samajh:* Agar Buyer ne INR bhej kar `markPaid()` chala diya aur Seller gayab ho gaya ya `sellerRelease()` dabane se mana kar raha hai, toh Seller ab `reclaimExpired()` nahi chala sakta. `PAID_PENDING_VERIFY` mein Buyer ya relayer bina Seller ki marzi ke `settleWithZkTls()` ya `T_verify = 30 minutes` ke baad `finalizeRelease()` / `escalateDispute()` se apna `BNUSD` nikaal sakta hai.
   - *Verification Check:* Confirm `reclaimExpired()` reverts when `order.state != OrderState.LOCKED`, and both `settleWithZkTls()` and `finalizeRelease()` execute permissionlessly without `msg.sender == order.seller`.

---

#### Vulnerability `#4`: Late-Click Race Condition (P2P & Fiat Oracle)

1. **Attack Vector:** Buyer submits INR via UPI and sends `markPaid()` at minute `14:58`, while a malicious Seller watches the BSC mempool and submits `reclaimExpired()` with higher gas priority to cancel the order and steal Seller's `BNUSD` while keeping Buyer's INR.
2. **Concrete On-Chain Defense:**
   - **5-Minute Grace Buffer (`T_reclaim_grace`):** `P2PEscrow.sol` separates `paymentDeadline = lockedAt + 15 minutes` from `sellerReclaimAt = paymentDeadline + 5 minutes` (`T_reclaim_grace = 5 minutes`). `reclaimExpired()` strictly reverts before `sellerReclaimAt` (~660 BSC Fermi `0.45s` blocks of buffer), giving Buyer's `markPaid()` transaction ample inclusion margin.
   - **BSC Outage Protection (Block-Rate Gated, Non-Self-DoS):** `_trackChainLiveness()` tracks `uint64 lastBlockTime` and `uint64 lastBlockNumber` and activates `postOutageGraceEnd = block.timestamp + 30 minutes` (`postOutageGraceWindow`) **only** under single-trigger non-re-pushing block-rate gating: `dt > 180 && (dt / db) > 5 && block.timestamp >= postOutageGraceEnd` (where `dt = block.timestamp - lastBlockTime` and `db = max(1, block.number - lastBlockNumber)`). Because healthy low-traffic BSC Fermi intervals (`~0.45s/block`) produce `dt / db <= 5` (e.g., `300s / 667 blocks ≈ 0.45s`), quiet dApp periods do **not** self-DoS `reclaimExpired()`; only genuine consensus stalls trigger the 30-minute recovery window. Furthermore, in `reclaimExpired()` (and deadline-gated exits), if `_trackChainLiveness()` detects a new stall in that call (`newlyActivated == true`), it persists `postOutageGraceEnd`, `lastBlockTime`, and `lastBlockNumber` and returns early without reverting.
   - **Atomic EVM Ordering:** Inside the same block, if `markPaid()` executes first, `state` becomes `PAID_PENDING_VERIFY` and `reclaimExpired()` reverts; if `reclaimExpired()` executes first past `sellerReclaimAt`, `state` becomes `EXPIRED_REFUNDED` and `markPaid()` reverts cleanly.
3. **Concrete Off-Chain / `blocknexa.in` Defense:**
   - UPI intent URIs and `blocknexa.in` UI enforce a countdown synced to `paymentDeadline` (stopping UI payment initiation `60s–120s` before `T_pay` ends).
   - If a Buyer manually sends INR *after* `reclaimExpired()` settled on-chain (`EXPIRED_REFUNDED`), `blocknexa.in` reconciliation flags the orphaned UTR for automated INR refund-to-source via Seller bank/ramp settlement rules.
4. **Residual / Impossibility Trade-Off:** If a Buyer pays INR outside the UI *after* `sellerReclaimAt` (`20 minutes`) and Seller has already reclaimed `BNUSD` on-chain (`EXPIRED_REFUNDED`), Solidity cannot claw back Seller's `BNUSD`; recovery relies on off-chain INR refund rails.
5. **Hinglish Explanation + Verification Check:**
   - *Asaan Samajh:* Agar `15 minute` ke aakhri second par Buyer `markPaid()` dabaye aur Seller usi second `reclaimExpired()` se front-run kare, toh Buyer ka INR phas sakta hai. Isliye `P2PEscrow.sol` mein `T_reclaim_grace = 5 minutes` ka buffer (`sellerReclaimAt = paymentDeadline + 5 min`) aur asli chain outage par `_trackChainLiveness()` (`dt > 180 && (dt / db) > 5 && block.timestamp >= postOutageGraceEnd`) ke zariye `postOutageGraceWindow` (`30 min`) lagaya gaya hai — taaki normal shant traffic par `reclaimExpired()` self-DoS na ho, aur stall detect hote hi `postOutageGraceEnd` bina revert ke save ho sake. Agar Buyer `20 minute` ke baad pay kare aur `EXPIRED_REFUNDED` ho chuka ho, toh code BNUSD wapas nahi kheench sakta — off-chain INR refund hi rasta hai.
   - *Verification Check:* Confirm `reclaimExpired()` enforces `block.timestamp >= order.sellerReclaimAt && block.timestamp >= postOutageGraceEnd`, persists `postOutageGraceEnd`/`lastBlockTime`/`lastBlockNumber` without reverting when `newlyActivated == true`, and `_trackChainLiveness()` checks `dt > 180 && (dt / db) > 5 && block.timestamp >= postOutageGraceEnd`.

---

#### Vulnerability `#5`: CAPTCHA & Extension Flaws (P2P & Fiat Oracle)

1. **Attack Vector:** Malicious browser extensions, XSS payloads, or automated CAPTCHA-solving bots hijack `blocknexa.in` / `blocknexa.network` DOM elements — swapping the displayed UPI QR code to an attacker's VPA, altering the BNUSD recipient address, or forging DOM payment-success screens.
2. **Concrete On-Chain Defense:**
   - **Zero Trust in Client DOM / Screenshots:** `P2PEscrow.sol` ignores all client-supplied success flags and settles only on `sellerRelease()`, cryptographic `IZkTlsVerifier` transcripts (`SUCCESS_COMPLETED` pinned to `sellerVpaHash` and `shortOrderId`), signed AA attestations, or `ArbitratorRegistry` rulings.
   - **Native Wallet `EIP-712` Verification:** Both `RelayerForwarder.sol` (`ForwardRequestData`) and `BNUSD.sol` (`EIP-2612` `permit`) embed `(orderId, amountBnusd, amountInrPaise, buyerRecipient, sellerVpaHash, shortOrderId, chainId, verifyingContract, nonces, deadline)` inside MetaMask / Trust Wallet's isolated `EIP-712` signing prompt; any DOM parameter swap invalidates the cryptographic signature.
3. **Concrete Off-Chain / `blocknexa.in` Defense:**
   - Strict Content-Security-Policy (`CSP` blocking inline scripts, `eval`, and untrusted extension DOM injection), **Subresource Integrity (`SRI`)** hashes on all JS/WASM assets, and IPFS CID / ENS deterministic builds on `blocknexa.network`.
   - Every generated UPI QR intent URI (`upi://pay?pa=...&am=...&cu=INR&tr=BNX-<shortOrderId>`) is signed with `HMAC-SHA256` + `BLAKE3` + `ML-DSA-87` (`ctx = "BNUSD-QUOTE-v1"`) and verified client-side before QR rendering, with explicit visual VPA verification warnings.
4. **Residual / Impossibility Trade-Off:** OS-level device malware, rooted-phone overlays, or a compromised browser wallet binary that physically alters the MetaMask signing prompt or UPI app screen sits outside protocol-level web/smart-contract defense.
5. **Hinglish Explanation + Verification Check:**
   - *Asaan Samajh:* Fake Chrome extensions page par QR code badal sakti hain ya screen par jhootha "Payment Success" dikha sakti hain. Isliye `P2PEscrow` kabhi screenshots ya DOM status par release nahi karta; MetaMask/Trust Wallet ke andar user ko khud `EIP-712` details verify karke sign karna hota hai, `blocknexa.network` par strict CSP + SRI lagta hai, aur QR payload `ML-DSA-87` se signed hota hai. Agar user ke phone/laptop mein hi OS-level virus hai, toh koi web protocol usey nahi rok sakta.
   - *Verification Check:* Confirm every `RelayerForwarder` typed struct binds `buyerRecipient`, `sellerVpaHash`, and `amountBnusd` inside the `EIP-712` digest, and `P2PEscrow` rejects unauthenticated client status strings.

---

#### Vulnerability `#6`: P2P Seesaw Paradox (P2P & Fiat Oracle)

1. **Attack Vector:** Tightening timeouts (e.g., 10-minute total expiry) protects Sellers from liquidity griefing but causes innocent Buyers whose UPI transactions stall in bank processing to lose both INR and BNUSD. Loosening timeouts (e.g., 24-hour unconditional lock) protects Buyers but turns the protocol into a zero-cost Seller liquidity griefing engine.
2. **Concrete On-Chain Defense:**
   - **Asymmetric State-Dependent Timers (`P2PEscrow.sol`):**
     - *Pre-UTR (`LOCKED`):* Ultra-short **`T_pay = 15 minutes`** + **`T_reclaim_grace = 5 minutes`** protects Seller liquidity from unpaying griefers.
     - *Post-UTR (`PAID_PENDING_VERIFY`):* Shifts to **`T_verify = 30 minutes`** (`confirmDeadline`) only after a valid 12-digit `utrHash` commitment (`!usedUtrGlobal[utrHash]`) is recorded on-chain.
     - *Bank-Pending Hold (`HOLD_BANK_SETTLEMENT`):* Extends deterministically up to **`T_bank_hold = 24 hours`** (configurable up to `120 hours` for NPCI `T+1`–`T+5`) **only** when a bank/AA/zkTLS proof confirms `PENDING_DEEMED` status for that UTR.
     - *Dispute (`DISPUTED`):* Bounded by `T_evidence = 24 hours` + `T_jury_vote = 48 hours` (+ `T_appeal = 24 hours` if appealed).
3. **Concrete Off-Chain / `blocknexa.in` Defense:**
   - `blocknexa.in` classifies UPI rail responses into `SUCCESS_COMPLETED`, `PENDING_DEEMED`, or `FAILED_REVERSED` before routing to `finalizeRelease()`, `reportBankPending()`, or `refundReversedUpi()`, preventing unnecessary jury disputes on normal slow UPI settlements.
4. **Residual / Impossibility Trade-Off:** It is mathematically impossible to offer *instant (`< 1 min`) unconditional BNUSD release* AND *zero counterparty loss* during hours when NPCI/bank clearing itself reports `PENDING`. Bounded state-dependent holds resolve the paradox cleanly at the cost of waiting for bank finality only on pending transactions.
5. **Hinglish Explanation + Verification Check:**
   - *Asaan Samajh:* P2P mein ek taraf Seller liquidity bachani hoti hai (short timer) aur dusri taraf genuine Buyer ka slow bank payment bachana hota hai (long timer) — yeh P2P Seesaw Paradox hai. `P2PEscrow.sol` ise state-wise alag timers se todta hai: pay karne se pehle sirf `15 + 5 = 20 minutes` (`T_pay + T_reclaim_grace`), valid UTR dene ke baad `30 minutes` (`T_verify`), aur sirf agar bank actually `PENDING` dikhaye toh `HOLD_BANK_SETTLEMENT` (`T_bank_hold = 24 hours`, max `120h`).
   - *Verification Check:* Confirm `T_pay + T_reclaim_grace == 20 minutes` for `LOCKED` orders while `HOLD_BANK_SETTLEMENT` is reachable solely from `PAID_PENDING_VERIFY` via a valid `PENDING_DEEMED` proof.

---

#### Vulnerability `#7`: Triangle / MITM UPI Scam — Bank Freeze Risk (`NCRP / CFCFRMS`) (Hidden / India UPI)

1. **Attack Vector:** A scammer matches a `P2PEscrow` order with an honest Seller, obtains Seller's UPI VPA, and tricks an unrelated third-party cyber-fraud victim (e.g., via a fake job/OLX scam) into sending INR directly to Seller's VPA. The scammer submits the victim's UTR, receives `BNUSD`, and days later the victim files an **I4C NCRP / CFCFRMS** complaint — causing Indian police/banks to place a lien or debit freeze on the innocent Seller's bank account.
2. **Concrete On-Chain Defense:**
   - `P2PEscrow.sol` never publishes raw Seller VPAs on-chain (`sellerVpaHash = keccak256(abi.encodePacked(normalizedVpa, vpaSalt))`), delivers VPA ephemerally via Buyer's `1,600 B` **`X25519 + ML-KEM-1024`** public key, and keeps `BNUSD.sol` strictly non-custodial (zero centralized freeze/seizure backdoor).
3. **Concrete Off-Chain / Peer-Level Defense:**
   - **Peer-to-Peer First-Party VPA Verification UX:** `blocknexa.network` UI prompts Sellers to verify that incoming UPI payer details match the counterparty's disclosed VPA/name before calling `sellerRelease()`, and to reject/refund third-party payments.
   - **Client-Side Encrypted Evidence Export:** Counterparties can locally export signed `(orderId, utrHash, txHash, timestamps)` receipts encrypted under `X25519 + ML-KEM-1024` + `AES-256-GCM` + `XChaCha20-Poly1305` for their own records without centralized data custody.
4. **Residual / Impossibility Trade-Off:** **Honest Impossibility:** Pure non-custodial Solidity code cannot inspect off-chain UPI remitter identities or prevent external banking-rail liens/freezes if tainted fiat enters a peer's personal bank account, nor can it claw back settled self-custody `BNUSD`.
5. **Hinglish Explanation + Verification Check:**
   - *Asaan Samajh:* Triangle scam mein fraudster kisi teesre victim se Seller ke UPI par paisa bhejwa kar `BNUSD` le jata hai, aur baad mein external banking complaint se Seller ka bank account freeze ho sakta hai. Kyunki yeh protocol strictly non-custodial aur decentralized hai, `P2PEscrow.sol` raw VPA on-chain nahi dikhata (`X25519 + ML-KEM-1024` se sirf matched Buyer ko deta hai) aur UI Seller ko third-party payment reject karne ka warning + local encrypted receipt export deta hai. Sach yeh hai ki Solidity external banking-rail freeze ko nahi rok sakti.
   - *Verification Check:* Confirm `P2PEscrow.sol` stores only `sellerVpaHash` (never raw VPA) and emits verifiable `(orderId, utrHash, txHash)` settlement events without centralized custody or freeze backdoors.

---

#### Vulnerability `#8`: UTR / Payment Proof Replay (Hidden / India UPI)

1. **Attack Vector:** An attacker takes one genuine 12-digit UPI UTR (from a prior BlockNexa order or an unrelated personal transfer) and replays it across multiple `P2PEscrow` orders or multiple Seller VPAs to claim `BNUSD` multiple times.
2. **Concrete On-Chain Defense:**
   - **Dual Global Nullifiers (`P2PEscrow.sol`):**
     - `utrHash = keccak256(abi.encodePacked(normalized12DigitUtr))`
     - `utrNullifier = keccak256(abi.encode(utrHash, sellerVpaHash, amountInrPaise))`
     - Both `usedUtrGlobal[utrHash]` AND `usedUtrNullifiers[utrNullifier]` are verified `false` on `markPaid()`, `sellerRelease()`, `settleWithZkTls()`, `finalizeRelease()`, `claimDisputePayout()` (`BUYER` path), and `redrawQuorumOrFallback()` (`BUYER` path), and **atomically set `true` prior to token transfer** (`ReentrancyGuardTransient` via `EIP-1153`) on settlement. If the UTR was concurrently consumed before dispute payout, `claimDisputePayout()` and `redrawQuorumOrFallback()` deterministically route to `RESOLVED_TO_SELLER` so funds never strand.
   - **Temporal & Memo Binding:** `IZkTlsVerifier` enforces `claim.txTimestamp in [order.lockedAt, order.sellerReclaimAt]` and `claim.memoOrderId == order.shortOrderId` (`BNX-<shortOrderId>`), blocking historical or external transfers.
3. **Concrete Off-Chain / `blocknexa.in` Defense:**
   - `blocknexa.in` Control #6 enforces SQL `UNIQUE(utr_hash)` across all settled INR inflows plus deterministic `BLAKE3("BNUSD-IDEMP-v1" || order_id || utr_hash || wallet)` idempotency keys across multi-region DB replicas.
   - Generated UPI intent URIs embed `tr=BNX-<shortOrderId>&tn=BNX-<shortOrderId>` and reject external receipts missing the order memo.
4. **Residual / Impossibility Trade-Off:** If an attacker convinces a Seller to accept an external non-BlockNexa transfer *without* verifying `BNX-<shortOrderId>` inside `tr`/`tn` (e.g., cooperative `sellerRelease()` without `zkTLS`), a cooperative Seller could voluntarily release for an off-protocol transfer; `usedUtrGlobal[utrHash]` still prevents a second protocol claim.
5. **Hinglish Explanation + Verification Check:**
   - *Asaan Samajh:* Attacker ek hi 12-digit UPI UTR number ko baar-baar dikha kar 2–3 orders se `BNUSD` nikaalne ki koshish karta hai. `P2PEscrow.sol` mein `usedUtrGlobal[utrHash]` aur `usedUtrNullifiers[utrNullifier]` dono par global lock lagta hai — matlab ek UTR poore protocol mein sirf **ek hi baar** `SETTLED` ya `RESOLVED_TO_BUYER` karwa sakta hai (agar UTR kisi dusre order mein already consume ho gaya ho toh `claimDisputePayout()` / `redrawQuorumOrFallback()` deterministically `RESOLVED_TO_SELLER` route kar dete hain taaki funds kabhi strand na hon), aur saath hi UPI memo mein `BNX-<shortOrderId>` aur exact `lockedAt..sellerReclaimAt` timestamp check hota hai.
   - *Verification Check:* Confirm every settlement path (`sellerRelease`, `settleWithZkTls`, `finalizeRelease`, `claimDisputePayout`, `redrawQuorumOrFallback`) checks `!usedUtrGlobal[utrHash] && !usedUtrNullifiers[utrNullifier]` and writes `true` before `bnusdToken.safeTransfer` (with `claimDisputePayout` and `redrawQuorumOrFallback` deterministically routing to `RESOLVED_TO_SELLER` if concurrently consumed).

---

#### Vulnerability `#9`: Pending / Reversed UPI Transactions (Hidden / India UPI)

1. **Attack Vector:** Buyer initiates a UPI transfer that enters `PENDING` / `INITIATED` / `DEEMED` status (common during bank switch timeouts), submits that screenshot/UTR to claim `BNUSD`, and then receives an automatic NPCI reversal (`T+1` to `T+5` days) — keeping both INR and `BNUSD`.
2. **Concrete On-Chain Defense:**
   - **Final-Credit-Only Rule:** `IZkTlsVerifier` returns `ProofPaymentStatus.SUCCESS_COMPLETED` **exclusively** on settled beneficiary credit. Any `PENDING` / `INITIATED` / `DEEMED` proof routes via `reportBankPending()` into `HOLD_BANK_SETTLEMENT` (`bankHoldDeadline = holdStartedAt + T_bank_hold`, default `24 hours`, configurable up to `120 hours` matching NPCI `T+1`–`T+5`).
   - **Deterministic Reversal Refund:** If NPCI reverses INR back to Buyer, `refundReversedUpi(orderId, reversalProof)` transitions `HOLD_BANK_SETTLEMENT` -> `EXPIRED_REFUNDED` and refunds `BNUSD` to Seller. If `bankHoldDeadline` expires without resolution, `escalateDispute()` routes to `ArbitratorRegistry.sol`.
3. **Concrete Off-Chain / `blocknexa.in` Defense:**
   - `blocknexa.in` webhook/AA parsers enforce strict status allowlisting (`SUCCESS` / `COMPLETED` only) and poll NPCI/bank settlement status across `T+1`–`T+5` before clearing any held order.
4. **Residual / Impossibility Trade-Off:** If a bank erroneously reports `SUCCESS` and later executes a post-settlement `NPCI URCS` chargeback days after `P2PEscrow` transitioned to `SETTLED`, on-chain `BNUSD` already transferred to Buyer's self-custody wallet cannot be unilaterally clawed back (because `BNUSD` rejects centralized freeze/seizure backdoors).
5. **Hinglish Explanation + Verification Check:**
   - *Asaan Samajh:* UPI mein kai baar paisa Buyer ke account se kat kar `PENDING` mein atak jata hai aur NPCI rules ke mutabik `T+1` se `T+5` din mein wapas Buyer ko reverse ho jata hai. Agar contract `PENDING` par `BNUSD` chhod de toh Seller loot jayega. Isliye `P2PEscrow.sol` `PENDING` dekh kar turant `HOLD_BANK_SETTLEMENT` (`T_bank_hold = 24 hours` se `120h`) mein daalta hai — `BNUSD` sirf final `SUCCESS` par milta hai, aur reversal hone par `refundReversedUpi()` Seller ko `BNUSD` wapas kar deta hai.
   - *Verification Check:* Confirm `settleWithZkTls()` and `finalizeRelease()` revert unless `status == ProofPaymentStatus.SUCCESS_COMPLETED`, and `reportBankPending()` locks release until `SUCCESS` or `refundReversedUpi()`.

---

#### Vulnerability `#10`: Sybil Reputation Farming (Hidden / India UPI)

1. **Attack Vector:** An attacker creates dozens of wallets, executes cheap `₹100` wash trades with controlled accomplice accounts to farm a `100%` reputation score, and then leverages that high trust tier to execute a large exit scam or NCRP triangle attack.
2. **Concrete On-Chain Defense:**
   - `P2PEscrow.sol` enforces `activeBuyerOrderCount[buyer]`, `buyerCooldownUntil[buyer]`, and `maxOrderValueBnusd < ArbitratorRegistry.totalActiveSlashableStake()`.
   - Every trade settles via cryptographic `IZkTlsVerifier` (`settleWithZkTls()`) / cooperative `sellerRelease()` and `ArbitratorRegistry` staking, **never** relying on reputation alone to bypass proof checks.
3. **Concrete Off-Chain / Indexer Defense:**
   - **Anti-Wash Graph Scoring:** `blocknexa.network` indexers ignore sub-threshold micro-orders, weight unique counterparty graph diversity (filtering circular self-trades), and apply logarithmic volume weighting + time decay. Reputation is strictly informational and grants zero proof exemptions.
4. **Residual / Impossibility Trade-Off:** In a strictly permissionless, non-KYC decentralized protocol, on-chain reputation alone cannot stop Sybil wallets from wash-trading; therefore, reputation is informational only and strict cryptographic `zkTLS` verification is enforced per trade.
5. **Hinglish Explanation + Verification Check:**
   - *Asaan Samajh:* Attacker 50 naye wallets bana kar apas mein chhote-chhote `₹100` trades karke fake `100%` rating bana sakta hai aur phir bada fraud kar sakta hai. Isliye protocol mein reputation sirf informational hai — `P2PEscrow.sol` kabhi bhi reputation ke basis par proof bypass allow nahi karta; har trade par cryptographic `zkTLS` proof aur `ArbitratorRegistry` stake limits strictly apply hote hain.
   - *Verification Check:* Confirm `P2PEscrow.sol` never grants proof-bypass privileges based on prior completed order count.

---

#### Vulnerability `#11`: Arbitrator Collusion / Bribery (Hidden / India UPI)

1. **Attack Vector:** A malicious Buyer or Seller bribes a human arbitrator (or a single founder/admin) — or bribes a quorum of jurors — to rule falsely in `DISPUTED` orders, stealing escrowed `BNUSD` worth more than the jurors' penalty.
2. **Concrete On-Chain Defense:**
   - **Zero Founder Override:** `P2PEscrow.sol` contains zero founder/admin dispute resolution functions; 95%+ of flows settle deterministically via `sellerRelease()` / `IZkTlsVerifier` / AA without human involvement.
   - **`ArbitratorRegistry.sol` Staked Blind Commit-Reveal Jury:**
     - Initial dispute selects `N = 5` jurors (`3-of-5` quorum) via VRF / commit-reveal randomness; appeal escalates to a fresh `5-of-7` meta-jury (`T_appeal = 24h`, refundable `appealBondBnusd`, including deterministic refund via `redrawQuorumOrFallback()` if quorum fails).
     - `T_evidence = 24 hours` + `T_jury_vote = 48 hours` (`24h` blind `commit` hash + `24h` `reveal`) prevents vote-herding and live bribe verification.
     - **Slashing:** Non-revealing jurors, out-of-consensus voters, and any juror later contradicted by an `IZkTlsVerifier` proof on appeal lose `50%` of allocated dispute stake.
     - **Economic Anti-Bribery Caps:** Enforces **both** `maxOrderValueBnusd < ArbitratorRegistry.totalActiveSlashableStake()` **and** `perDisputeBondBnusd > 2 * orderValue / quorum`, ensuring bribing `quorum` jurors costs strictly more in slashed `BNUSD` than the entire disputed order value.
3. **Concrete Off-Chain / `blocknexa.in` Defense:**
   - Counterparty evidence bundles (bank/AA JSON, NPCI dispute refs) are PII-redacted and encrypted per selected juror using **`X25519 + ML-KEM-1024`** + **`AES-256-GCM` + `XChaCha20-Poly1305`** cascade AEAD (`SHA3-512` + `BLAKE3` commitment hash on-chain), hiding juror identities from counterparties during `T_evidence` and `commit`.
4. **Residual / Impossibility Trade-Off:** If an attacker orchestrates a dark-DAO / off-chain credible-commitment bribe exceeding `quorum * perDisputeBondBnusd` (or if `maxOrderValueBnusd` caps are misconfigured), collusion remains theoretically possible — which is why `perDisputeBondBnusd > 2 * orderValue / quorum` is a mandatory deployment invariant.
5. **Hinglish Explanation + Verification Check:**
   - *Asaan Samajh:* Agar ek founder ya single arbitrator dispute decide kare toh rishwat ya blackmail se faisla palta ja sakta hai. Isliye `P2PEscrow` mein founder review bilkul khatam kar diya gaya hai. `ArbitratorRegistry.sol` mein `BNUSD` stake kiye hue `3-of-5` random jurors `ML-KEM-1024` se encrypted redacted proof dekh kar blind **commit-reveal** vote karte hain (`5-of-7` appeal, `T_appeal = 24h` ke saath), aur galat vote par unka stake slash hota hai. Har order ki value hamesha jury ke slashable bond se chhoti (`perDisputeBondBnusd > 2 * orderValue / quorum`) rakhi jati hai.
   - *Verification Check:* Confirm `createOrder()` reverts if `amountBnusd > maxOrderValueBnusd`, `maxOrderValueBnusd < totalActiveSlashableStake()`, and `perDisputeBondBnusd > 2 * orderValue / quorum` holds for all active dispute tiers.

---

#### Vulnerability `#12`: Multi-Collateral Depeg Bank Run (Stablecoin, Contract, Quantum & Compliance)

1. **Attack Vector:** One backing stablecoin (e.g., `USDT` or `USDC`) depegs to `$0.85`. Arbitrageurs either mint `BNUSD` at `$1.00` using `$0.85` collateral to steal value, or rush to `redeem()` 100% of the healthy `$1.00` collateral (`USDC`), leaving late BNUSD holders stuck with 100% depegged `$0.85` collateral in `ReserveVault.sol`.
2. **Concrete On-Chain Defense:**
   - **Soft Depeg Mint Halt (`[$0.995, $1.005]`):** `MintRedeem.mint()` queries `OracleRouter.getSafePrice(collateral)` (`price18, isHealthy, isDepegged`). Whenever `price18 < 0.995e18 || price18 > 1.005e18`, `isDepegged == true` and `mint()` reverts with `CollateralDepeggedForMint`. Conservative pricing sets `effectiveMintPrice = min(1e18, price18)` and `effectiveRedeemPrice = max(1e18, price18)`.
   - **Per-Collateral Caps (`capBps`):** Prevents 100% concentration in a single stablecoin (`5000–6000 bps` post-bootstrap).
   - **Pro-Rata `redeemBasket()` Circuit Breaker (`[0.98e18, 1.02e18]`):** `isBasketModeActive()` flips `true` automatically whenever `totalLiquidCollateralValue18() < BNUSD.totalSupply()`, OR any collateral with `accountingReserve[i] > 0` has `price18 < 0.98e18 || price18 > 1.02e18` or `!isHealthy`. Single-asset `redeem()` reverts with `BasketModeActive()`, routing all exits exclusively through `redeemBasket(bnusdIn, recipient)` (`amountOut_i = floor(accountingReserve[i] * bnusdIn / totalSupplyBeforeBurn)`).
3. **Concrete Off-Chain / `blocknexa.in` Defense:**
   - `blocknexa.network` live PoR dashboard displays `MintRedeem.solvencyRatioBps()`, `liquidSolvencyRatioBps()`, and `isBasketModeActive()` in real time; `blocknexa.in` Control #2 halts fiat quotes on depegged assets before on-chain revert.
4. **Residual / Impossibility Trade-Off:** If a vaulted collateral permanently collapses to `$0.00` while held in `ReserveVault.sol`, `redeemBasket()` does not magically print free dollars to cover the loss — it shares both healthy and impaired reserves transparently and proportionally across all `BNUSD` holders instead of letting insiders drain 100% of healthy reserves first.
5. **Hinglish Explanation + Verification Check:**
   - *Asaan Samajh:* Agar `USDT` gir kar `$0.85` ka ho jaye, toh attackers sasta `USDT` dekar `$1` `BNUSD` mint kar sakte hain ya saara accha `USDC` pehle redeem karke bhaag sakte hain. `MintRedeem.sol` `$0.995–$1.005` ke bahar jaate hi naya `mint()` band kar deta hai, aur `$0.98–$1.02` toot-te hi single `redeem()` rok kar sabhi ke liye pro-rata `redeemBasket()` chalu kar deta hai taaki har holder ko healthy aur depegged collateral ka barabar hissa mile.
   - *Verification Check:* Confirm `isBasketModeActive()` returns `true` whenever any active collateral exits `[0.98e18, 1.02e18]` or `totalLiquidCollateralValue18() < BNUSD.totalSupply()`, causing `redeem()` to revert with `BasketModeActive()`.

---

#### Vulnerability `#13`: Centralized Issuer Blacklist Risk — USDT/USDC Freeze (Stablecoin, Contract, Quantum & Compliance)

1. **Attack Vector:** Tether or Circle invokes `blacklist(ReserveVault)` / `freeze` on Binance-Peg `USDT` (`0x55d398...`) or `USDC` (`0x8AC76a...`), immobilizing collateral inside `ReserveVault.sol` — which would normally revert `redeemBasket()` for all users (DoS) or let arbitrageurs drain 100% of unfrozen `USDC`/`FDUSD` via single-asset `redeem()`.
2. **Concrete On-Chain Defense:**
   - **Same-Block Freeze Detection & Liquid Solvency Accounting:** `ReserveVault.isVaultBlacklisted(token)` safely probes `isBlackListed` / `isBlacklisted` / `paused` via `staticcall`; `MintRedeem.syncCollateralFreeze(token)` latches persistent flags; and `MintRedeem.totalLiquidCollateralValue18()` excludes all vault-frozen reserves from liquid backing valuation. Whenever any collateral with `accountingReserve > 0` is frozen, `isBasketModeActive()` flips `true` immediately, blocking single-collateral `redeem()` drains.
   - **Non-Reverting Basket Isolation (`releaseOrEarmark` & `frozenClaims`):** During `redeemBasket()`, `MintRedeem` calls `ReserveVault.releaseOrEarmark(token, recipient, amountOut_i)`. Healthy collaterals (`USDC`, `FDUSD`) transfer immediately to `recipient`; any vault-blacklisted or recipient-blacklisted leg does **not** revert — instead it decrements `accountingReserve[token]`, increments `ReserveVault.frozenClaims[recipient][token]` and `totalFrozenClaims[token]`, and emits `FrozenClaimRecorded`.
   - **Clean-Address Recovery:** Affected users call `MintRedeem.claimFrozenCollateral(token, cleanTo)` -> `ReserveVault.releaseFrozenClaim()` to recover earmarked balances if the issuer unfreezes `ReserveVault` or to redirect a recipient-blacklisted claim to a clean `cleanTo` wallet. Single-asset `redeem()` also accepts an explicit `address recipient` and alternative healthy collateral selection.
   - **Diversification & Custody Lock:** `capBps` limits single-issuer concentration; `ReserveVault` still holds zero admin `withdraw()`/`sweep()`.
3. **Concrete Off-Chain / `blocknexa.in` Defense:**
   - `blocknexa.network` live PoR dashboard queries `ReserveVault.isVaultBlacklisted(token)` and `MintRedeem.totalLiquidCollateralValue18()` to display **Liquid Unfrozen Reserves** separately from **Issuer-Frozen Reserves** (`totalFrozenClaims`), while governance alerts prepare legal/issuer remediation or `72h`-timelocked collateral onboarding of decentralized/diversified reserves.
4. **Residual / Impossibility Trade-Off:** **Honest Impossibility:** On-chain Solidity cannot prevent centralized issuers (Tether/Circle) from blacklisting `ReserveVault` inside their own BEP-20 contracts. `releaseOrEarmark()` + `frozenClaims` ensures healthy reserves remain 100% withdrawable and frozen claims remain fairly accounted on-chain, rather than bricking the entire vault.
5. **Hinglish Explanation + Verification Check:**
   - *Asaan Samajh:* Agar Tether `ReserveVault.sol` ke `USDT` ko blacklist kar de, toh normal `redeemBasket()` transfer fail hone ki wajah se poora vault jam ho sakta hai, ya log saara accha `USDC` drain kar sakte hain. Isliye `MintRedeem.sol` mein `totalLiquidCollateralValue18()` frozen `USDT` ko alag ginta hai aur turant `redeemBasket()` chalu karta hai. `ReserveVault.releaseOrEarmark()` healthy `USDC`/`FDUSD` turant user ko bhej deta hai aur frozen `USDT` ko user ke naam `frozenClaims` mein earmark kar deta hai (jise baad mein `claimFrozenCollateral()` se clean address par nikaala ja sakta hai).
   - *Verification Check:* Confirm `redeemBasket()` succeeds and transfers healthy collaterals even when one collateral in `ReserveVault` reverts on `transfer()`, recording the exact shortfall in `frozenClaims[recipient][token]` and `totalFrozenClaims[token]`.

---

#### Vulnerability `#14`: Oracle Staleness / Manipulation / BSC Outage (Stablecoin, Contract, Quantum & Compliance)

1. **Attack Vector:** (a) A flash-loan manipulates a DEX spot price; (b) a hardcoded `3600s` staleness check falsely bricks BSC `USDT/USD` whose Chainlink heartbeat is `86400s` (24h); (c) an oracle goes stale or diverges; or (d) BSC validators halt for 20+ minutes, causing unfair `P2PEscrow` timeout expiries during downtime.
2. **Concrete On-Chain Defense:**
   - **Dual Decentralized Oracles (Zero DEX Spot):** `OracleRouter.getSafePrice(collateral)` combines **Chainlink `AggregatorV3Interface`** (`0xB97Ad0E74fa7d920791E90258A6E2085088b4320` for BSC USDT, `0x51597f405303C4377E36123cBc172b13269EA163` for BSC USDC) + **Pyth Network** on Mainnet `56`, using `MockV3Aggregator` (identical ABI) on BSC Chapel Testnet `97`.
   - **Per-Feed `maxStaleness` & Strict Bounds:** Configures `maxStaleness = 86700s` (`24h + 5m`) for USDT and `maxStaleness = 1200s` (`15m + 5m`) for USDC (never hardcoded `3600s`), checks `answer > 0`, `updatedAt <= block.timestamp`, `answeredInRound >= roundId`, and enforces max cross-oracle divergence `maxDeviationBps = 30` (`0.3%`).
   - **BSC Outage Liveness Protection (`P2PEscrow.sol`):** `_trackChainLiveness()` maintains `uint64 lastBlockTime` and `uint64 lastBlockNumber`, enforcing single-trigger non-re-pushing block-rate gating: `dt > 180 && (dt / db) > 5 && block.timestamp >= postOutageGraceEnd` (where `dt = block.timestamp - lastBlockTime` and `db = max(1, block.number - lastBlockNumber)`). Healthy low-traffic BSC Fermi intervals (`~0.45s/block`) satisfy `dt / db <= 5` (e.g., `300s / 667 blocks ≈ 0.45s`) and therefore do **not** self-DoS `reclaimExpired()`; only an authentic chain halt activates `postOutageGraceEnd = block.timestamp + 30 minutes` (`postOutageGraceWindow`). Moreover, in `reclaimExpired()` (and deadline-gated exits), if `_trackChainLiveness()` detects a new stall in that call (`newlyActivated == true`), it persists `postOutageGraceEnd`, `lastBlockTime`, and `lastBlockNumber` and returns early without reverting, protecting active orders against post-outage timeout escalations.
3. **Concrete Off-Chain / `blocknexa.in` Defense:**
   - Off-chain telemetry monitors Chainlink/Pyth heartbeat age, cross-oracle spread, and BSC block production; Control #2 halts new `blocknexa.in` quotes if `!isHealthy` or if BSC block lag exceeds threshold, and sends `ML-DSA-87`-authenticated status alerts to operators.
4. **Residual / Impossibility Trade-Off:** If both Chainlink and Pyth halt simultaneously (or diverge `> 30 bps`), `OracleRouter` fails closed (`isHealthy = false`): `mint()` and single-asset `redeem()` pause safely, while `redeemBasket()` remains available as a proportional exit valve using `accountingReserve` ratios without needing USD prices.
5. **Hinglish Explanation + Verification Check:**
   - *Asaan Samajh:* BSC Mainnet par Chainlink `USDT/USD` feed har `24 hours` (`86400s`) mein heartbeat update karta hai — agar koi developer galti se `1 hour` (`3600s`) staleness hardcode kar de, toh protocol roz fail hoga! Isliye `OracleRouter.sol` har feed ka alag `maxStaleness` (`86700s` USDT / `1200s` USDC) + Pyth se max `30 bps` (`0.3%`) difference check karta hai (Testnet `97` par `MockV3Aggregator` ke saath). Aur agar BSC chain kabhi sach-much ruk jaye, toh `P2PEscrow` ka `_trackChainLiveness()` (`dt > 180 && (dt / db) > 5 && block.timestamp >= postOutageGraceEnd`) `postOutageGraceWindow` (`30 min`) lagakar timeouts bacha leta hai — bina normal low-traffic intervals par `reclaimExpired()` ko self-DoS kiye (aur stall detect hone par `postOutageGraceEnd`, `lastBlockTime`, `lastBlockNumber` bina revert ke save karta hai).
   - *Verification Check:* Confirm `OracleRouter.getSafePrice()` returns `isHealthy == false` when `|primary18 - secondary18| / max > 30 bps` or `age > maxStaleness`, `_trackChainLiveness()` gates on `dt > 180 && (dt / db) > 5 && block.timestamp >= postOutageGraceEnd`, and `reclaimExpired()` returns early without reverting when `newlyActivated == true` (while reverting normal expired claims when `block.timestamp < postOutageGraceEnd`).

---

#### Vulnerability `#15`: Token Quirks & Precision Exploits in `MintRedeem.sol` (Stablecoin, Contract, Quantum & Compliance)

1. **Attack Vector:** (a) Onboarding a 6-decimal or 8-decimal collateral without scaling causes $10^{12}\times$ over-minting; (b) fee-on-transfer or rebasing tokens leave `ReserveVault` under-backed; (c) 1-wei rounding truncation allows looping dust mints/redeems to drain vault reserves; (d) non-standard BEP-20 tokens (like USDT missing `bool` return on `transfer`/`approve`) revert or suffer `approve` race attacks; (e) direct ERC-20 donations inflate basket shares.
2. **Concrete On-Chain Defense:**
   - **Decimal Normalization (`1..18`):** Onboarding enforces `1 <= decimals <= 18` and scales via `amountIn * 10**(18 - decimals)`.
   - **Balance-Delta Guard (`balAfter - balBefore`):** Both `ReserveVault` (`netCollateralIn`) and `feeTreasury` (`feeCollateral`) measure `balAfter - balBefore == expectedAmount` around `safeTransferFrom`, reverting with `FeeOnTransferNotSupported` on any transfer tax/slippage; rebasing tokens are excluded by governance onboarding policy.
   - **Directional Floor Rounding & `MIN_AMOUNT`:** `MIN_AMOUNT = 1e15` (`0.001 BNUSD`) rejects dust trades; `Math.mulDiv` rounds **DOWN (`Floor`)** on `bnusdOut`, `grossCollateralOut`, and `redeemBasket` `amountOut_i`, and rounds **UP (`Ceil`)** on `feeCollateral` — ensuring every rounding remainder favors vault solvency.
   - **`SafeERC20` & Anti-Donation `accountingReserve`:** Uses OpenZeppelin `SafeERC20` (`safeTransferFrom`, `safeTransfer`, `forceApprove`) + `ReentrancyGuardTransient` (`EIP-1153`); `MintRedeem` reads strictly `ReserveVault.accountingReserve[token]` (ignoring `excessDonation(token)`).
3. **Concrete Off-Chain / `blocknexa.in` Defense:**
   - `blocknexa.in` Control #2 replicates identical `Math.Rounding.Floor`/`Ceil` and `MIN_AMOUNT = 1e15` checks before signing quotes, and governance onboarding requires Foundry invariant fuzzing across `6`, `8`, and `18` decimal mock tokens.
4. **Residual / Impossibility Trade-Off:** Zero residual mathematical drain exists when `SafeERC20`, `balAfter - balBefore`, `MIN_AMOUNT = 1e15`, directional rounding, and `accountingReserve` isolation are enforced and verified by stateful Foundry invariant testing. (Any newly proposed non-standard token still requires 72h governance audit to exclude rebasing behavior.)
5. **Hinglish Explanation + Verification Check:**
   - *Asaan Samajh:* Agar koi collateral 6 decimals ka ho ya transfer par fee kaate, ya koi 1-wei rounding bug se vault lootne ki koshish kare, toh stablecoin ki 1:1 backing toot sakti hai. `MintRedeem.sol` `1..18` decimals normalize karta hai, `balAfter - balBefore == expectedAmount` check karta hai, `MIN_AMOUNT = 1e15` se neeche dust reject karta hai, user outputs ko hamesha `Floor` aur protocol fees ko `Ceil` round karta hai, `SafeERC20` use karta hai, aur direct vault donations ko `accountingReserve[token]` se alag rakhta hai.
   - *Verification Check:* Confirm `totalVerifiedCollateralValue18() >= BNUSD.totalSupply()` is an unbroken post-condition on every `mint()`, `redeem()`, and `redeemBasket()`, and unsolicited ERC-20 `transfer(vault, X)` changes `excessDonation(token)` without changing `accountingReserve[token]`.

---

#### Vulnerability `#16`: Gasless Relayer Griefing (`0 BNB` UX) (Stablecoin, Contract, Quantum & Compliance)

1. **Attack Vector:** Attackers spam `RelayerForwarder.sol` with reverting meta-transactions, arbitrary external contract calls, replayed permits, or sybil `lockOrder` calls to drain the Relayer's `BNB` gas wallet; or mempool observers front-run `EIP-2612` `permit()` calls to make user `withPermit` transactions revert.
2. **Concrete On-Chain Defense:**
   - **Two-Tier `0 BNB` Architecture:**
     - *Path A (`USDT`/`USDC` mints):* BSC Pascal **`EIP-7702`** + **`ERC-4337 EntryPoint v0.7`** (`0x0000000071727De22E5E9d8BAf0edAc6f37da032`) Verifying Paymaster atomically batches `approve + mint + fee` (with `Permit2` `0x000000000022D473030F116dDEE9F6B43aC78BA3` support for pre-approved wallets).
     - *Path B (`BNUSD` redemptions/escrow):* `BNUSD.sol` (`ERC20Permit` `EIP-2612` + `ERC2771Context`) + `RelayerForwarder.sol` (`ERC2771Forwarder`).
   - **Scoped Allowlist & Fee Binding:** `RelayerForwarder.sol` enforces `allowedSelectors[target][selector]` (only whitelisted `MintRedeem`, `BNUSD`, and `P2PEscrow` methods), `nonces[signer]`, `deadline`, `FeePolicy` (`gasToken`, `maxFee`, `deadline`), `PermitParams`, and `executeWithFee()` (`actualFee <= feePolicy.maxFee`).
   - **Sequential Nonce `k` / `k+1` & Permit Front-Run Immunity:** Combined `executeWithFee` + `redeemWithPermit`/`redeemBasketWithPermit` uses sequential `BNUSD` `EIP-2612` nonces (`k` for `RelayerForwarder` `feePermit`, `k+1` for `MintRedeem`), while `MintRedeem` wraps `permit()` in `allowance < required` + `try/catch` so mempool `permit()` front-running cannot DoS the transaction.
3. **Concrete Off-Chain / `blocknexa.in` Defense:**
   - Relayer MUST execute `eth_call` pre-broadcast simulation against head/finalized BSC state and drop any reverting request at `0` gas cost.
   - Per-address rate limits (e.g., `5 tx/min`), global daily `BNB` gas circuit breaker, and session/VPA-hash quotas on `lockOrder` sponsorship (since unpaid `EXPIRED_REFUNDED` orders yield no `BNUSD` fee recovery).
4. **Residual / Impossibility Trade-Off:** Because a brand-new `0`-crypto Buyer has `0 BNUSD` before `SETTLED`, sponsored `lockOrder`/`markPaid` transactions that expire unpaid (`EXPIRED_REFUNDED`) consume small relayer gas (`~0.0001–0.0003 BNB`) — bounded strictly by relayer rate quotas and `1h -> 24h -> 7d` exponential cooldowns.
5. **Hinglish Explanation + Verification Check:**
   - *Asaan Samajh:* Agar gasless relayer har fake signature ko blockchain par bhej de toh uska saara `BNB` khatam ho jayega. Isliye `RelayerForwarder.sol` pehle off-chain `eth_call` simulation karta hai, sirf `allowedSelectors` chalata hai, `FeePolicy` (`maxFee`, `deadline`, `nonces`) lock rakhta hai, aur `executeWithFee` + `redeemWithPermit` mein sequential nonces `k` / `k+1` aur `try/catch` permit check use karta hai. `USDT`/`USDC` ke liye `EIP-7702` + `EntryPoint v0.7` (`0x0000...da032`) aur `Permit2` (`0x0000...78BA3`) chalta hai.
   - *Verification Check:* Confirm `RelayerForwarder` rejects non-whitelisted selectors with `SelectorNotAllowed`, enforces `actualFee <= feePolicy.maxFee`, and `MintRedeem.*WithPermit` succeeds even if `permit()` was front-run in the mempool.

---

#### Vulnerability `#17`: Single-Key Compromise (Stablecoin, Contract, Quantum & Compliance)

1. **Attack Vector:** Compromise of a founder laptop key, hot server key, or backend API signing secret enables unbacked `BNUSD` minting, `ReserveVault` collateral theft, `P2PEscrow` fund seizure, or silent backend payout tampering.
2. **Concrete On-Chain Defense:**
   - **Zero-Privilege Immutability (`Core Invariant #2`):** `BNUSD.sol` (`0` initial supply) and `ReserveVault.sol` (`isProtectedCollateral`) have **zero** admin `mint()`, `withdraw()`, or `sweep()` functions — even compromising every governance key cannot steal existing vault collateral or mint unbacked `BNUSD`.
   - **Three-Tier Separation:**
     - *Tier 1 (`PauseGuardian`, `2-of-3` Hardware Multisig):* Pause-only on `MintRedeem.pauseMint()` and `P2PEscrow.pauseNewEscrow()`. **Cannot** pause `redeem()`, `redeemBasket()`, or active escrow settlements; **cannot** unpause.
     - *Tier 2 (`TimelockGovernance.sol`, `3-of-5` Hardware Multisig + `PQGuard.sol`):* Enforces `48h` (oracle/fee/unpause), `72h` (collateral onboarding/caps), and `7d` (`MintRedeem` migration / `IPQVerifier` rotation) public delays + `PQGuard` `VETO_TIMELOCK` / `QUANTUM_FREEZE`.
3. **Concrete Off-Chain / `blocknexa.in` Defense:**
   - *Tier 3 (`blocknexa.in` FIPS 140-3 Level 3 HSM / KMS):* Non-exportable keys; multi-key **`HMAC-SHA256` + `BLAKE3` + `ML-DSA-87`** (`30-day` zero-downtime `key_id` rotation); `3-of-5` Shamir-split `SLH-DSA` cold root shares encrypted per custodian with `X25519 + ML-KEM-1024` + cascade AEAD; 9 backend controls tripping `PAYOUTS_HALTED = true` on any 1-wei/1-paise tamper.
4. **Residual / Impossibility Trade-Off:** Simultaneous compromise of `>= 3 of 5` Tier 2 hardware keys **AND** `PQGuard` cold `WOTS+` custodians still cannot drain `ReserveVault.sol` directly, but could queue a malicious `MintRedeem` migration — mitigated by the mandatory **`7d` public timelock** giving all holders 7 days to exit via `redeem()` / `redeemBasket()`.
5. **Hinglish Explanation + Verification Check:**
   - *Asaan Samajh:* Single founder key chori hona crypto ka sabse bada risk hai. BlockNexa mein `BNUSD.sol` aur `ReserveVault.sol` immutable hain aur unmein koi admin `mint()` ya `withdraw()` hai hi nahi. Powers 3 tiers mein banti hain: `2-of-3` `PauseGuardian` sirf naya mint/escrow rok sakta hai (`redeem` kabhi nahi), `3-of-5` Multisig par `48h/72h/7d` Timelock + `PQGuard` veto lagta hai, aur `blocknexa.in` HSM mein multi-key `HMAC-SHA256 + ML-DSA-87` aur tamper par `PAYOUTS_HALTED = true` chalta hai.
   - *Verification Check:* Confirm static AST analysis finds zero `withdraw`/`sweep`/`mint` entrypoints on `BNUSD`/`ReserveVault` callable by any EOA, `PauseGuardian`, `TimelockGovernance`, or `blocknexa.in` address.

---

#### Vulnerability `#18`: Quantum Transition Risk (Stablecoin, Contract, Quantum & Compliance)

1. **Attack Vector:** (a) Adversaries record TLS traffic, encrypted dispute evidence, and VPA payloads today for CRQC decryption in 5–15 years (**Harvest Now, Decrypt Later — HNDL**); (b) a future CRQC breaks `secp256k1` ECDSA keys, forging BSC governance transactions or backend signatures; (c) single PQC lattice assumptions (`ML-KEM`/`ML-DSA`) weaken unexpectedly.
2. **Concrete On-Chain Defense:**
   - **`PQGuard.sol` (Deployable Today on BSC):** Hash-based **`Keccak-256 WOTS+`** (`n=32, w=16, len=67` = `2,144 B`) + `h=10` Merkle path (`320 B` = **`2,464 B`** total, `~130k–200k` gas), atomic `uint256[4]` `usedLeafBitmap` marked before external calls, domain-bound digest (`chainid`, `address(this)`, `rootEpoch`, `actionType`, `nonce`, `payloadHash`), protecting `QUANTUM_FREEZE` (`freezeECDSAAdmins()`), `VETO_TIMELOCK`, `ROTATE_PQ_VERIFIER`, `ROTATE_GUARDIAN`, and `ROTATE_MERKLE_ROOT` (rotated <= `75%` / leaf `1,000`).
   - **`IPQVerifier.sol` (`ERC-7913` + `EIP-712`):** Pluggable `PQVerifierRegistry` rotated via `7d` timelock + `PQGuard` so Phase 2 native BSC PQC precompiles (`EIP-7885`-style) drop in with zero vault redeployment.
   - **`QuantumFreeze` Recovery:** `PQGuard` acts as fallback proposer/executor in `TimelockGovernance` when `ecdsaAdminsFrozen == true`, while `redeem()` and `redeemBasket()` stay open.
3. **Concrete Off-Chain / `blocknexa.in` Defense:**
   - **Standards-Based Hybrid Stack (Active Day 1):** Edge TLS 1.3 **`X25519MLKEM768`** (`0x11EC`) & internal mTLS **`SecP384r1MLKEM1024`** (`0x11ED`, RFC 10024); application hybrid KEM **`X25519 + ML-KEM-1024`** + `SHA3-512` combiner (`1,600 B`); **`ML-DSA-87`** (`4,627 B` sig, FIPS 204) operational signing; hash-only **`SLH-DSA`** (`FIPS 205`) cold root/recovery signing; HKDF-separated **`AES-256-GCM` + `XChaCha20-Poly1305`** cascade AEAD (`N1` `< 2^30` rotation / single-use, `192-bit N2`); **`SHA3-512` + `BLAKE3`** dual-hash ledger chaining.
4. **Residual / Impossibility Trade-Off:** Individual user wallets (MetaMask/Trust Wallet EOAs) still rely on classical `secp256k1` ECDSA at the L1 account layer until wallet providers and BSC consensus adopt native PQC account verification (`EIP-7702` + `ERC-7913` + native precompiles). Zero "quantum-proof forever" or "unbreakable" claims are made.
5. **Hinglish Explanation + Verification Check:**
   - *Asaan Samajh:* Quantum computer aane par purane `ECDSA`/`X25519` locks toot sakte hain aur aaj chori kiya gaya encrypted VPA/evidence data future mein padha ja sakta hai (HNDL). Isliye off-chain mein Day 1 se `ML-KEM-1024 + X25519`, `ML-DSA-87`, `SLH-DSA`, dual AEAD (`AES-256-GCM` + `XChaCha20-Poly1305`), aur dual hash (`SHA3-512` + `BLAKE3`) lagaya gaya hai. On-chain `PQGuard.sol` (`WOTS+` + `h=10` Merkle, `uint256[4]` `usedLeafBitmap`) `QuantumFreeze` karke ECDSA admins ko freeze kar sakta hai aur `IPQVerifier` (`ERC-7913`) Phase 2 precompiles ke liye ready hai. User ke normal `secp256k1` EOAs tab tak classical rahenge jab tak wallets aur BSC L1 PQC precompiles na laayein.
   - *Verification Check:* Confirm `PQGuard.sol` marks `usedLeafBitmap` prior to external calls, never blocks `redeem()`/`redeemBasket()` during `QuantumFreeze`, and off-chain mTLS rejects classical-only fallback.

---

#### Vulnerability `#19`: Protocol Neutrality & Centralized Intermediation Risk (Scope Boundary)

1. **Attack Vector:** Injecting centralized KYC gates, compliance middleware, admin `freeze()`/`seize()` backdoors, or tax-withholding hooks into `BNUSD.sol`, `ReserveVault.sol`, `MintRedeem.sol`, or `P2PEscrow.sol` would break non-custodial neutrality, introduce centralized single points of failure, and enable unauthorized asset confiscation.
2. **Concrete On-Chain Defense:**
   - `BNUSD.sol`, `ReserveVault.sol`, `MintRedeem.sol`, and `P2PEscrow.sol` remain strictly non-custodial, decentralized BSC infrastructure with **zero** centralized admin `freeze()`, `seize()`, `ReserveVault.withdraw()`, compliance middleware, or tax-withholding hooks.
   - All mint/redeem/escrow settlements emit transparent, deterministic BSC events (`Minted`, `Redeemed`, `BasketRedeemed`, `OrderSettled`, `OrderResolvedToBuyer`) enabling independent `blocknexa.network` Proof-of-Reserves auditing and user-side record keeping.
3. **Scope Note:**
   - Centralized VDA obligations (such as FIU-IND registration, PMLA KYC, or 1% TDS collection) are out of scope for this strictly non-custodial, decentralized protocol, which operates no fiat rails or centralized intermediation.
4. **Hinglish Explanation + Verification Check:**
   - *Asaan Samajh:* Agar `ReserveVault.sol` ya `BNUSD.sol` mein koi centralized compliance middleware, freeze button, ya tax-withholding hook daal diya jaye, toh protocol non-custodial aur decentralized nahi rahega. Isliye yeh protocol strictly non-custodial hai (koi fiat rails ya centralized intermediation nahi) — centralized VDA obligations is protocol ke scope se bahar hain.
   - *Verification Check:* Confirm `BNUSD.sol`, `ReserveVault.sol`, `MintRedeem.sol`, and `P2PEscrow.sol` contain zero admin blacklist/seizure functions, zero compliance middleware, and zero tax-withholding hooks.

---

## Section 3 — Non-Custodial Protocol Neutrality & Scope Boundary

### 3.1 Formal On-Chain Neutrality Proof (Zero Backdoor in `ReserveVault.sol` & `BNUSD.sol`)

BlockNexa / BNUSD is architected as a **strictly non-custodial, decentralized protocol** (`BNUSD.sol`, `ReserveVault.sol`, `MintRedeem.sol`, `P2PEscrow.sol`, `blocknexa.network`) with no fiat rails, no centralized intermediation, no compliance middleware, and no tax-withholding hooks:

1. `BNUSD.sol` inherits OpenZeppelin `ERC20`, `ERC20Permit`, and `ERC2771Context`. It exposes **no** `blacklist()`, `freezeAccount()`, `clawback()`, `pauseTransfers()`, KYC gate, or tax-withholding hook. Only `MintRedeem.sol` can call `mint()` (backed 1:1 by `ReserveVault`) or `burnFrom()` (requiring explicit user `approve` or `EIP-2612` `permit`).
2. `ReserveVault.sol` latches `isProtectedCollateral[token] = true` irrevocably upon registration. It exposes **zero** admin `withdraw()`, `sweep()`, or `seize()` functions on protected collaterals (`ProtectedCollateralCannotBeSwept`).
3. Therefore, neither `TimelockGovernance.sol`, nor `PauseGuardian`, nor any off-chain relayer can freeze a user's `BNUSD` balance, confiscate collateral inside `ReserveVault.sol`, or divert user funds.

> **Out-of-Scope Note:** Centralized VDA obligations (such as FIU-IND registration, PMLA KYC, or 1% TDS collection) are out of scope for this strictly non-custodial, decentralized protocol.

### 3.2 Asaan Samajh / Hinglish Walkthrough (Section 3)

- **Protocol Boundary Kya Hai?**
  `BNUSD.sol`, `ReserveVault.sol`, `MintRedeem.sol`, `P2PEscrow.sol`, aur `blocknexa.network` strictly non-custodial aur decentralized hain — inmein **koi KYC gate, koi blacklist/seizure button, koi compliance middleware, ya tax-withholding hook nahi hai**. Har `BNUSD` holder bina kisi permission ke apna collateral `1:1` (`redeem`) ya pro-rata (`redeemBasket`) wapas le sakta hai. Centralized VDA obligations is non-custodial protocol ke scope se bahar hain.
- **Verification Check:** Confirm `ReserveVault.sol`, `BNUSD.sol`, `MintRedeem.sol`, and `P2PEscrow.sol` expose zero KYC/freeze modifiers and zero tax-withholding hooks.

---

## Section 4 — Phase 1 (`BSC Testnet 97` MVP) → Phase 2 (`BSC Mainnet 56` Trustless Upgrade) Roadmap & Migration Safety

### 4.1 Clear Phase Separation Matrix

| Layer / Module | Phase 1: BSC Chapel Testnet (`Chain ID 97`) MVP | Phase 2: BSC Mainnet (`Chain ID 56`) Full Trustless Upgrade |
|---|---|---|
| **Core Stablecoin (`BNUSD`, `ReserveVault`, `MintRedeem`)** | Full immutable `BNUSD.sol` (`0` initial supply), `ReserveVault.sol`, and `MintRedeem.sol` deployed on Testnet `97` with 18-dec & 6-dec test collateral mocks. | Clean deployment of identical audited architecture on BSC Mainnet `56` with Binance-Peg **USDT** (`0x55d398...`), Binance-Peg **USDC** (`0x8AC76a...`), and `72h`-timelocked diversified collateral (e.g., **FDUSD** `0xc5f0f7...`). |
| **Oracle Infrastructure (`OracleRouter.sol`)** | **`MockV3Aggregator`** (identical `AggregatorV3Interface` ABI) + Pyth Testnet feed (`86700s` / `1200s` staleness, `<= 30 bps` deviation tests, depeg & outage drills). | **Zero-code-change config switch** to Chainlink Mainnet proxies (`0xB97Ad0E74fa7d920791E90258A6E2085088b4320` USDT `86700s`; `0x51597f405303C4377E36123cBc172b13269EA163` USDC `1200s`) + Pyth Mainnet. |
| **Gasless `0 BNB` UX (`RelayerForwarder.sol`)** | `ERC2771Forwarder` gasless `BNUSD` flows + `EntryPoint v0.7` (`0x0000...da032`) / `EIP-7702` Paymaster prototype + `Permit2` (`0x0000...78BA3`) test integration. | Production multi-relayer `EIP-7702` + `EntryPoint v0.7` Paymaster for `0 BNB` USDT/USDC mints on MetaMask/Trust Wallet + universal `EIP-2612`/`EIP-2771` `BNUSD` operations. |
| **P2P Escrow Settlement (`P2PEscrow.sol`)** | Cooperative `sellerRelease()` + `blocknexa.in` `ML-DSA-87`-signed webhook / RBI AA attestations (`finalizeRelease()`) + `3-of-5` staked blind `ArbitratorRegistry.sol` fallback (`5-of-7` appeal, `T_appeal = 24h`). Zero founder video review. | Primary trustless settlement via on-chain **`IZkTlsVerifier`** (`settleWithZkTls()` using Reclaim Protocol / TLSNotary desktop circuits + RBI AA signed JSON verifiers); `ArbitratorRegistry.sol` reserved strictly for edge disputes. |
| **Cryptography & Governance** | Off-chain PQC (`ML-KEM-1024`, `ML-DSA-87`, `SLH-DSA`, cascade AEAD, dual-hash ledger, RFC 10024 TLS) **100% live from Day 1**; `PQGuard.sol` (`WOTS+`) & `IPQVerifier.sol` exercised in testnet `QuantumFreeze` drills. | Live `2-of-3` `PauseGuardian` + `3-of-5` Hardware Multisig + `TimelockGovernance.sol` (`48h`/`72h`/`7d`) + audited `PQGuard.sol` cold ceremony `merkleRoot`; `IPQVerifier.sol` ready for native BSC PQC precompiles. |
| **Web3 Portals** | Staging `blocknexa.network` pointed at Testnet `97` RPC; full off-chain relayer & PoR tamper drills. | Decentralized multi-CDN / IPFS CID / ENS `blocknexa.network` Web3 dApp & live PoR portal (no fiat rails or centralized intermediation). |

### 4.2 Quantitative Phase 1 → Phase 2 Upgrade & Launch Gates

No component advances from Phase 1 (Testnet `97`) to Phase 2 (Mainnet `56` / Trustless `zkTLS`) on calendar dates alone. Every transition requires **all five quantitative gates**:

1. **Formal Security & Invariant Verification Gate:**
   - `0` Critical, `0` High, and `0` unresolved Medium findings across **>= 2 independent smart-contract security audits** covering `BNUSD.sol`, `ReserveVault.sol`, `MintRedeem.sol`, `OracleRouter.sol`, `P2PEscrow.sol`, `ArbitratorRegistry.sol`, `RelayerForwarder.sol`, `TimelockGovernance.sol`, and `PQGuard.sol`.
   - `100%` pass rate across `>= 100,000` stateful Foundry invariant fuzzing runs verifying Core Invariants `#1`–`#5`, precision rounding (`1..18` dec), blacklist `releaseOrEarmark`, and `QuantumFreeze` recovery.
2. **Adversarial Red-Team & Bug Bounty Gate:**
   - Successful execution of public Testnet `97` adversarial drills: (i) simulated `USDT` depeg (`$0.85` -> `redeemBasket()`), (ii) simulated issuer blacklist of `ReserveVault` (`releaseOrEarmark()` -> `claimFrozenCollateral()`), (iii) BSC outage simulation (`_trackChainLiveness()` -> `postOutageGraceWindow`), (iv) `QuantumFreeze` + `VETO_TIMELOCK` via `PQGuard.sol`, and (v) Control #9 1-byte ledger mutation triggering `PAYOUTS_HALTED = true`.
   - Active public bug bounty program running `>= 30 days` with zero unpatched solvency/escrow exploits.
3. **Oracle Uptime & Deviation Telemetry Gate:**
   - `>= 99.9%` continuous uptime and `0` false depeg triggers or false staleness halts over a **30-day Testnet/Mainnet shadow soak** verifying Chainlink (`86700s` / `1200s`) + Pyth (`<= 30 bps`) parity.
4. **zkTLS / RBI AA Verifier Maturity Gate:**
   - `defaultZkTlsVerifier` promotion from Phase 1 attestation mode to Phase 2 `IZkTlsVerifier` requires **`>= 99.0%` deterministic proof verification success** across `>= 1,000` shadow/testnet runs on target NetBanking portals + RBI AA FIP JSON feeds, **`0` false `SUCCESS_COMPLETED`** on synthetic `PENDING` / `REVERSED` / tampered-VPA test vectors, and gas cost within bounded relayer limits.
5. **Progressive TVL & Order-Value Exposure Caps:**
   - *Mainnet Stage 2A (Initial Guarded Launch):* Vault TVL cap `$250,000`, `capBps <= 6000` (`60%` max single collateral post-bootstrap), `maxOrderValueBnusd <= 500 BNUSD` (`~₹42k`), and `ArbitratorRegistry` active slashable stake `>= 50,000 BNUSD` (`>= 100x` max order value).
   - *Mainnet Stage 2B (Post-30-Day Clean Operation):* Vault TVL cap `$2,000,000`, `maxOrderValueBnusd <= 2,500 BNUSD` (`~₹2L`), `ArbitratorRegistry` active stake `>= 250,000 BNUSD`.
   - *Mainnet Stage 2C (Full Trustless Scale):* Caps lifted via `72h` `TimelockGovernance` only while maintaining `maxOrderValueBnusd < totalActiveSlashableStake()` and `perDisputeBondBnusd > 2 * orderValue / quorum`.

### 4.3 Zero-Code-Change Oracle Switchover (`MockV3Aggregator` → Mainnet Feeds)

- On BSC Chapel Testnet (`97`), Chainlink hosts **no official `USDT/USD` or `USDC/USD` Data Feeds**. Therefore, Phase 1 deploys `MockV3Aggregator` implementing Chainlink's exact `AggregatorV3Interface` (`decimals()`, `latestRoundData()`), paired with Pyth Testnet feeds.
- For Phase 2 on BSC Mainnet (`56`), `OracleRouter.sol` requires **zero Solidity bytecode changes**: deployment configuration simply binds `FeedConfig.chainlinkFeed` to `0xB97Ad0E74fa7d920791E90258A6E2085088b4320` (`USDT/USD`, `8` dec, `maxStaleness = 86700s`) and `0x51597f405303C4377E36123cBc172b13269EA163` (`USDC/USD`, `8` dec, `maxStaleness = 1200s`), alongside Mainnet Pyth price IDs (`maxDeviationBps = 30`).

### 4.4 Order-Pinned `IZkTlsVerifier` Migration Safety (`P2PEscrow.sol`)

- Upgrading `defaultZkTlsVerifier` (e.g., updating a Reclaim/TLSNotary circuit after a bank portal layout change or upgrading to a new RBI AA verifier) runs through `TimelockGovernance.sol` (`48h`–`72h`) + `PQGuard.sol`.
- **In-Flight Order Pinning:** `P2PEscrow.createOrder()` writes `order.pinnedZkTlsVerifier = defaultZkTlsVerifier` immutably into the `EscrowOrder` struct. Upgrading `defaultZkTlsVerifier` affects **only newly created future orders**. Every active `OPEN`, `LOCKED`, `PAID_PENDING_VERIFY`, or `HOLD_BANK_SETTLEMENT` order continues settling under the exact verifier pinned at creation—preventing mid-trade rule substitution.
- **Dispute Registry Pinning:** Similarly, `DISPUTED` orders complete under the `ArbitratorRegistry` parameters active at `openDispute()`.

### 4.5 Permanent Engine Immutability (`BNUSD.sol` & `ReserveVault.sol` — Zero Migration Backdoor)

- Both `BNUSD.sol` and `ReserveVault.sol` are **permanently immutable** (zero proxy upgrades and **zero** `scheduleMintRedeemMigration` / `executeMintRedeemMigration` functions). `mintRedeem` is bound once via `initializeMintRedeem()` at deployment and can never be replaced by any founder, multisig, timelock, or `PQGuard`.
- **Voluntary V2 Opt-In Only:** Because `PauseGuardian` can never pause `MintRedeem.redeem()`, `MintRedeem.redeemBasket()`, or `MintRedeem.claimFrozenCollateral()`, any future V2 protocol deploys cleanly as an independent contract set and users migrate strictly voluntarily by redeeming V1 collateral and minting V2. Remaining narrow governance powers (adding collateral, updating unlocked oracle feeds until `OracleRouter.lockFeedPermanently()`, adjusting fees `<= 1%`, and pausing new mints) are publicly disclosed on the `networks.blocknexa.in` **Protocol** page (no Governance tab).

### 4.6 Phase 1 Solidity Implementation-Readiness Checklist (All 6 Advisories from M1, M2, M3)

Before any Solidity code is written for Phase 1 deployment, implementers MUST incorporate all **6 non-blocking architectural advisories** identified across Milestones M1, M2, and M3:

| # | Source Milestone | Contract / Function | Exact Requirement to Implement in Phase 1 Solidity |
|---|---|---|---|
| **1** | **M1 Advisory 1** | `ReserveVault._safeTransferOut()` | Add an explicit **`onlySelf` modifier** (`if (msg.sender != address(this)) revert OnlySelf(msg.sender);`) on `_safeTransferOut(address token, address recipient, uint256 amount)` so external addresses can never call the `try this._safeTransferOut(...)` fallback helper directly. |
| **2** | **M1 Advisory 2** | `RelayerForwarder.executeWithFee()` + `MintRedeem.redeemWithPermit()` / `redeemBasketWithPermit()` | Enforce sequential `EIP-2612` `BNUSD` **nonce `k` / `k+1` ordering**: `executeWithFee()` consumes **`BNUSD` nonce `k`** for `feePermit` (`spender = address(RelayerForwarder)`), and `MintRedeem` consumes **`BNUSD` nonce `k + 1`** for `redeemWithPermit()` / `redeemBasketWithPermit()` (`spender = address(MintRedeem)`), paired with UI/SDK preflight nonce sequencing. |
| **3** | **M2 Advisory 3** | `ArbitratorRegistry.redrawQuorumOrFallback()` | Ensure **`appealBondBnusd` is deterministically refunded** to the appellant whenever `redrawQuorumOrFallback()` executes due to juror non-reveal or quorum failure (appellants must never forfeit appeal bonds due to jury liveness failures). |
| **4** | **M2 Advisory 4** | `ArbitratorRegistry.sol` / `P2PEscrow.sol` dispute bond validation | Enforce **`perDisputeBondBnusd > 2 * orderValue / quorum`** in contract validation alongside `maxOrderValueBnusd < totalActiveSlashableStake()`, ensuring bribing `quorum` out of `N` jurors always destroys strictly more than `2x` the order value in slashable bond. |
| **5** | **M3 Advisory 5** | `PQGuard.sol` (`usedLeafBitmap`) | Declare **`uint256[4]` fixed-size array** per `rootEpoch` (`mapping(uint32 => uint256[4]) private usedLeafBitmap`) for `h = 10` (`1,024` leaves = `4 * 256` bits) instead of dynamic `uint256[]`, eliminating dynamic length SLOAD/allocation overhead and enforcing strict compile-time bounds. |
| **6** | **M3 Advisory 6** | `TimelockGovernance.sol` (`QuantumFreeze` fallback) | Register **`PQGuard.sol` as an authorized fallback proposer and executor** in `TimelockGovernance.sol` gated to `ecdsaAdminsFrozen == true`, so governance recovery, `IPQVerifier` rotation, and incident unpause remain executable via `WOTS+` leaves after compromised ECDSA multisig proposers/executors are frozen. |

### 4.7 Asaan Samajh / Hinglish Walkthrough (Section 4)

- **Kya Problem Hai?**
  Agar Testnet se Mainnet aur Phase 1 se Phase 2 trustless `zkTLS` mein bina clear rules ke jump karein, toh chalte hue P2P orders toot sakte hain, oracle feeds mismatch ho sakte hain, ya `QuantumFreeze` ke baad governance deadlock ho sakta hai.
- **Migration Safety Kaise Kaam Karti Hai?**
  1. **Quantitative Gates:** Mainnet aur Phase 2 tabhi unlock honge jab >= 2 audits, `100,000+` Foundry invariant tests, `99.9%` oracle uptime, `>= 99%` zkTLS shadow accuracy, aur TVL caps pass honge.
  2. **Zero-Code Oracle Switch:** Testnet `97` par `MockV3Aggregator` bilkul Mainnet Chainlink ABI jaisa hai — Mainnet `56` par sirf config addresses badalte hain.
  3. **Pinned zkTLS + `7d` Opt-Out:** Har `P2PEscrow` order apna `pinnedZkTlsVerifier` lock rakhta hai (purane orders ke rules nahi badalte), aur `MintRedeem` migration par **`7 days` timelock** milta hai jisme `redeem()` / `redeemBasket()` hamesha khula rehta hai.
  4. **6 Phase-1 Implementation Advisories:** `_safeTransferOut` par `onlySelf`, `BNUSD` nonces `k`/`k+1`, `redrawQuorumOrFallback` par `appealBondBnusd` refund, `perDisputeBondBnusd > 2 * orderValue / quorum`, `PQGuard` mein `uint256[4]` `usedLeafBitmap`, aur `QuantumFreeze` par `TimelockGovernance` mein `PQGuard` fallback proposer/executor — yeh 6 checks Day 1 Solidity build mein mandatory hain.
- **Verification Check:** Confirm all 6 implementation advisories appear as explicit pre-deployment checklist gates and every upgrade path respects `pinnedZkTlsVerifier` or `MIN_MIGRATION_DELAY = 7 days`.

---

## Section 5 — Bilingual Hinglish Comprehensive Walkthrough & Self-Verification

### 5.1 Poori Threat Model Aur Roadmap Ki Asaan Samajh (Complete Hinglish Synthesis)

1. **Protocol Ki Sabse Badi Guarantee (`Core Invariants #1–#5`):**
   - `BNUSD.sol` `0` supply se start hota hai aur `ReserveVault.sol` immutable hai. Koi bhi founder, server, ya `blocknexa.in` admin key bina collateral ke `BNUSD` mint nahi kar sakti aur na hi `ReserveVault` se user ka `USDT`/`USDC` nikaal sakti hai.
   - `Verified On-Chain Collateral Value >= BNUSD.totalSupply()` har waqt enforce hota hai. Agar koi token depeg ho ya issuer `ReserveVault` ko blacklist kar de, toh `redeemBasket()` sabko barabar pro-rata hissa deta hai aur frozen hissa `frozenClaims` mein alag safe rakhta hai (`claimFrozenCollateral()` se baad mein clean address par nikaalne ke liye).
2. **19 Khatre Aur Unka Asli Ilaaj (`#1`–`#19`):**
   - **P2P & Fiat (`#1`–`#6`):** Buyer se `0` crypto deposit (no MAD) aur `0 BNB` gas (`RelayerForwarder.sol` + `EIP-2612`/`EIP-2771`). Free-wallet griefing rokne ke liye `T_pay = 15 min` + `1` active order + `1h -> 24h -> 7d` cooldown; late-click race ke liye `T_reclaim_grace = 5 min` + `_trackChainLiveness()` (`dt > 180 && (dt / db) > 5`) / `postOutageGraceWindow` (`30 min`); Seller walk-away ke liye permissionless `settleWithZkTls()` / `finalizeRelease()`; extension QR spoofing ke liye native wallet `EIP-712` + SRI/CSP + `ML-DSA-87` signed QR.
   - **India UPI (`#7`–`#11`):** Triangle / NCRP bank freeze se bachne ke liye `sellerVpaHash` + ephemeral `X25519 + ML-KEM-1024` VPA delivery aur peer-level third-party payment rejection UX; UTR replay ke liye `usedUtrNullifiers` + `usedUtrGlobal` + `BNX-<shortOrderId>`; `PENDING` UPI ke liye `HOLD_BANK_SETTLEMENT` (`T_bank_hold = 24h..120h`); Sybil ke liye per-trade cryptographic `zkTLS` verification (reputation sirf informational); bribery ke liye `ArbitratorRegistry.sol` (`3-of-5` commit-reveal, `5-of-7` appeal, `T_appeal = 24h`, `perDisputeBondBnusd > 2 * orderValue / quorum`, zero founder video review).
   - **Stablecoin, Contract & Quantum (`#12`–`#18`):** Depeg par mint halt (`[$0.995, $1.005]`) aur `redeemBasket()` (`[$0.98, $1.02]`); blacklist par `totalLiquidCollateralValue18()` + `releaseOrEarmark()`; oracle par `86700s` USDT / `1200s` USDC + `<= 30 bps` Pyth check; token quirks par `1..18` dec, `balAfter - balBefore`, floor rounding, `MIN_AMOUNT = 1e15`; relayer griefing par `eth_call` simulation + `allowedSelectors` + nonces `k`/`k+1`; single-key compromise par 3-tier hardware governance + `PAYOUTS_HALTED`; quantum risk par off-chain `ML-KEM-1024`, `ML-DSA-87`, `SLH-DSA`, dual AEAD/hash aur on-chain `PQGuard.sol` (`Keccak-256 WOTS+` `uint256[4]` `usedLeafBitmap`) + `IPQVerifier.sol` (`ERC-7913`).
   - **Non-Custodial Scope (`#19` & Section 3):** `BNUSD.sol`, `ReserveVault.sol`, `MintRedeem.sol`, aur `P2PEscrow.sol` strictly non-custodial aur decentralized hain (zero KYC gates, zero compliance middleware, zero tax-withholding hooks, zero "100% unbreakable" jhoote daave); centralized VDA obligations is protocol ke scope se bahar hain.

### 5.2 Self-Verification Matrix (Document Completeness Check)

| Verification Item | Requirement Check | Verified Target in `04` |
|---|---|---|
| Trust boundaries across all 7 architectural domains + impossibility stance | Required in §1 | §1.1–§1.4 |
| All 19 vulnerabilities (`#1`–`#19`) with all 5 subsections (Attack, On-Chain, Off-Chain, Residual, Hinglish + Check) | Required in §2 | §2.1 & §2.2 (`#1`–`#19`) |
| Exact synced symbols (`totalLiquidCollateralValue18`, `releaseOrEarmark`, `frozenClaims`, `claimFrozenCollateral`, `_trackChainLiveness`, `lastBlockTime`, `lastBlockNumber`, `postOutageGraceWindow`, `shortOrderId`, `claimDisputePayout`, `redrawQuorumOrFallback`, `T_appeal = 24h`, `86700s`/`1200s`, `30 bps`, `EntryPoint v0.7`, `Permit2`, `k`/`k+1`) | Synced with `PROJECT.md`, `01`, `02`, `03` | Verified across §1–§4 |
| Strictly non-custodial protocol neutrality (zero KYC/freeze backdoors, zero compliance middleware or tax-withholding hooks; centralized VDA obligations noted out of scope) | Required in §3 | §3.1–§3.2 |
| Phase 1→2 quantitative triggers, zero-code oracle switch, pinned `IZkTlsVerifier`, `7d` user opt-out exit, and all 6 M1–M3 advisories | Required in §4 | §4.1–§4.7 |
| Zero "unbreakable" / "100% hack-proof" claims & zero non-`.md` files | Required by R6 | Verified throughout |
