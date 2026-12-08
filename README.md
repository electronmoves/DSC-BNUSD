# BlockNexa / BNUSD Protocol — Production Engineering Blueprint

> **Document Type:** Architectural, Cryptographic, and Threat-Model Specification Blueprint (Specification Documents Only — No Deployable Source Code)
> **Target Network:** BNB Smart Chain (BEP-20) — Phase 1: BSC Chapel Testnet (`Chain ID 97`) → Phase 2: BSC Mainnet (`Chain ID 56`)
> **Architecture Status:** Core Blueprint Specifications Complete (`README.md` + Modules `01`–`04` Complete; Module `05_AUDIT_AND_VERIFICATION_RUBRIC.md` designated as the Independent Audit & Verification Rubric Module)

---

## 1. Executive System Overview

### 1.1 Normative English Specification

The **BlockNexa / BNUSD Protocol** is a defense-in-depth digital dollar and INR liquidity architecture on **BNB Smart Chain (BEP-20)** composed of three tightly bounded pillars:

1. **BNUSD Multi-Collateral 1:1 Redeemable Stablecoin (`R1`):**
   An immutable BEP-20 stablecoin (`BNUSD.sol`, `18` decimals) initialized with **`0` genesis supply** (`BNUSD.totalSupply() == 0`). No founder, administrator, backend server, or corporate entity can ever mint unbacked BNUSD or withdraw protected collateral from `ReserveVault.sol`. Every circulating BNUSD is backed at all times by on-chain verified collateral enforcing the solvency invariant:
   `sum_i(ReserveVault.accountingReserve[i] * min(1e18, OracleRouter.price18(i))) >= BNUSD.totalSupply()` (under healthy peg mode, failing over deterministically to pro-rata `redeemBasket()` if `totalLiquidCollateralValue18() < BNUSD.totalSupply()`, any active collateral exits `[0.98e18, 1.02e18]`, or any vaulted asset becomes issuer-frozen — isolating frozen legs via `releaseOrEarmark()` and `frozenClaims` for recovery through `claimFrozenCollateral()`).
   Supported initial collaterals are Binance-Peg **USDT** (`0x55d398326f99059fF775485246999027B3197955`) and Binance-Peg **USDC** (`0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d`), with timelocked extensibility for diversified collateral such as **FDUSD** (`0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409`), plus `0 BNB` gasless MetaMask and Trust Wallet compatibility via `EIP-7702` + `ERC-4337 EntryPoint v0.7` and native `EIP-2612` + `EIP-2771`.

2. **Non-Custodial P2P INR (UPI) ↔ BNUSD Escrow (`R2`):**
   A deterministic 10-state machine contract (`P2PEscrow.sol`) allowing a Seller to lock `X BNUSD` on-chain so a `0`-crypto Buyer can pay INR via UPI and receive `X BNUSD` with **zero buyer crypto security deposit** (explicitly rejecting Mutually Assured Destruction / double-deposit schemes), zero manual founder bank-video review, global 12-digit UTR nullifiers (`usedUtrNullifiers` + `usedUtrGlobal`), BSC outage liveness tracking (`_trackChainLiveness()` + `postOutageGraceWindow`), Phase 2 `IZkTlsVerifier` (Reclaim Protocol / TLSNotary + RBI Account Aggregator), and a staked blind commit-reveal `ArbitratorRegistry.sol` fallback (`3-of-5` initial jury, `5-of-7` appeal with `T_appeal = 24h`).

3. **Post-Quantum & Defense-in-Depth Cryptography (`R3` & `R4`):**
   Standards-based off-chain protection against classical and "Harvest Now, Decrypt Later" (HNDL) threats (`ML-KEM-1024` FIPS 203 hybrid KEM, `ML-DSA-87` FIPS 204, `SLH-DSA` FIPS 205, `AES-256-GCM` + `XChaCha20-Poly1305` HKDF-separated AEAD cascade, `SHA3-512` + `BLAKE3` dual-hash chained ledgers), combined with practical EVM quantum readiness via `PQGuard.sol` (`Keccak-256 WOTS+` + Merkle root guard for high-privilege governance/emergency actions) and `IPQVerifier.sol` (`ERC-7913` + `EIP-712` crypto-agile registry), backed by a complete 19-vulnerability threat model and strict India regulatory boundary (`FIU-IND`, `PMLA`, `Sec 115BBH`, `Sec 194S 1% TDS`). Zero "unbreakable" cryptographic or escrow claims are made anywhere.

### 1.2 Asaan Samajh / Hinglish Walkthrough

- **Kya System Hai?**
  BlockNexa / BNUSD teen core parts ka ek production architecture hai jo **BNB Smart Chain (BEP-20)** par chalta hai:
  1. **`BNUSD` Stablecoin:** Ek 1:1 USD-backed stablecoin jo **0 initial supply** se start hota hai. Koi bhi founder, admin, ya company bina asli collateral (`USDT` / `USDC`) `ReserveVault.sol` mein lock kiye ek bhi `BNUSD` mint nahi kar sakti, aur na hi koi admin vault se user ka collateral nikaal sakta hai. Depeg ya issuer blacklist hone par `redeemBasket()` + `releaseOrEarmark()` + `frozenClaims` (`claimFrozenCollateral()`) healthy collateral ko turant bachate hain.
  2. **`P2PEscrow.sol` (INR UPI ↔ BNUSD):** Ek non-custodial escrow jahan Seller apna `BNUSD` smart contract mein lock karta hai aur `0`-crypto Buyer seedha UPI se INR bhej kar `BNUSD` paa sakta hai — bina kisi buyer security deposit (no MAD scheme) aur bina founder ke manual bank-video check ke. Outage par `_trackChainLiveness()` / `postOutageGraceWindow` aur disputes par `ArbitratorRegistry.sol` (`T_appeal = 24h`) safety deta hai.
  3. **Post-Quantum Defense-in-Depth & 19-Vuln Threat Model:** Off-chain APIs, KYC vaults, aur audit ledgers ko `ML-KEM-1024`, `ML-DSA-87`, `SLH-DSA`, dual AEAD (`AES-256-GCM` + `XChaCha20-Poly1305`), aur dual hashing (`SHA3-512` + `BLAKE3`) se protect kiya gaya hai, on-chain governance par `PQGuard.sol` (`WOTS+` Merkle guard) lagaya gaya hai, aur `04_THREAT_MODEL_19_VULN_AND_COMPLIANCE.md` mein sabhi 19 threats aur India `FIU-IND`/`PMLA`/`1% TDS` boundary ka exact defense diya gaya hai.
- **Verification Check:**
  `BNUSD.totalSupply()` genesis par `0` hota hai, aur har live state par `Verified Collateral Value >= BNUSD.totalSupply()` (ya depeg/freeze stress mein pro-rata `redeemBasket()` + `releaseOrEarmark()`) enforce hota hai.

---

## 2. Dual-Portal Boundary Map (`blocknexa.in` vs `blocknexa.network`)

### 2.1 Normative Boundary Matrix

BlockNexa enforces a strict architectural, cryptographic, and legal separation between its **Regulated Fiat Ramp (`blocknexa.in`)** and its **Permissionless Web3 & Proof-of-Reserves Portal (`blocknexa.network`)**:

| Dimension | `blocknexa.in` (Centralized Regulated Fiat Ramp) | `blocknexa.network` (Permissionless Web3 dApp & PoR Portal) |
|---|---|---|
| **Primary Role** | INR UPI/IMPS fiat ramp, user onboarding, order matching, tax & AML compliance, direct-to-wallet BNUSD delivery. | Permissionless static/IPFS+ENS frontend reading live BSC RPC state and executing direct wallet/gasless contract calls. |
| **Custody & Minting Authority** | **Zero unbacked minting or `ReserveVault.sol` withdrawal rights.** Delivers BNUSD strictly by funding collateral into `MintRedeem.sol` or matching `P2PEscrow.sol` orders. | **Zero backend custody.** Users interact directly from MetaMask / Trust Wallet (`EIP-7702`, `EIP-2612`, `EIP-2771`) with `MintRedeem.sol` and `P2PEscrow.sol`. |
| **India Regulatory Scope** | Enforces FIU-IND VDA registration obligations, PMLA KYC/AML (PAN/Aadhaar binding, UPI VPA name match, 5-year encrypted record retention, STR/CTR), and Income Tax Act Section 194S (`1% TDS`) / Section 115BBH reporting. | Neutral, permissionless smart-contract UI & live Proof-of-Reserves telemetry; no centralized KYC/freeze backdoor inside `ReserveVault.sol` or `BNUSD.sol`. |
| **9 Backend Financial Controls** | Enforces: (1) server-side session auth, (2) server-side amount/balance validation, (3) multi-key `HMAC-SHA256` order auth (paired with `BLAKE3` + `ML-DSA-87`), (4) cryptographically chained financial ledger (`SHA3-512` + `BLAKE3`), (5) atomic DB balance deductions, (6) duplicate-txn prevention, (7) withdrawal payout locking, (8) blockchain payout reconciliation, (9) automatic payout disabling on tamper detection (`PAYOUTS_HALTED = true`). | Publicly verifies on-chain parity independent of `blocknexa.in`: queries `BNUSD.totalSupply()`, `ReserveVault.accountingReserve(token)`, `ReserveVault.totalFrozenClaims(token)`, `MintRedeem.solvencyRatioBps()`, `MintRedeem.liquidSolvencyRatioBps()`, `OracleRouter.getSafePrice()`, and USDT/USDC `isBlacklisted` / `isFrozen` status. |
| **Failure / Outage Independence** | If `blocknexa.in` is offline or `PAYOUTS_HALTED = true` due to backend tamper detection, on-chain reserves remain untouched and unwithdrawable by admins. | Users holding `BNUSD` can redeem 1:1 (or via `redeemBasket()` / `claimFrozenCollateral()`) directly through `blocknexa.network` (or IPFS/ENS mirror / direct BSCScan contract call) at any time. |

### 2.2 Asaan Samajh / Hinglish Walkthrough

- **Kya Problem Hai?**
  Agar fiat website (`blocknexa.in`) aur Web3 stablecoin contracts ko ek hi centralized bucket mein mix kar diya jaye, toh ek website hack ya server outage pure user collateral ko risk mein daal sakta hai — aur compliance rules protocol ki permissionless neutrality ko tod sakte hain.
- **Protocol Kaise Alag Rakhta Hai?**
  - **`blocknexa.in`** ek regulated INR ↔ BNUSD gateway hai jo Indian KYC/AML (`FIU-IND`, `PMLA`, `1% TDS u/s 194S`) aur apni **9 existing backend security controls** (atomic deductions, multi-key HMAC + `ML-DSA-87`, chained ledger, tamper auto-halt) chalata hai. Lekin iske paas `BNUSD` bina collateral mint karne ya `ReserveVault.sol` se paise nikaalne ki **koi power nahi hai**.
  - **`blocknexa.network`** ek static/IPFS Web3 dApp aur live Proof-of-Reserves (PoR) dashboard hai jo seedha BSC blockchain RPC se data padhta hai. Agar `blocknexa.in` down bhi ho jaye, toh bhi koi bhi `BNUSD` holder `blocknexa.network` se apna collateral `1:1` redeem kar sakta hai.
- **Verification Check:**
  `blocknexa.in` keys have `0` mint/withdraw privileges on `BNUSD.sol` and `ReserveVault.sol`; `blocknexa.network` operates purely client-side over BSC JSON-RPC.

---

## 3. 8-Module Smart-Contract Topology (BNB Smart Chain BEP-20)

### 3.1 Architecture Topology Diagram

```text
+---------------------------------------------------------------------------------------------------+
|                                   PORTAL & USER ACCESS LAYER                                      |
|                                                                                                   |
|  [ blocknexa.in (Regulated INR Ramp) ]           [ blocknexa.network (Static/IPFS Web3 + PoR) ]   |
|  - KYC/PMLA, FIU-IND, 1% TDS (Sec 194S)          - Direct RPC PoR (solvencyRatioBps, blacklist)   |
|  - 9 Backend Controls + PQC Auth/Ledger          - MetaMask / Trust Wallet (0 BNB EIP-7702/2771)  |
+-------------------+----------------------------------------------------+--------------------------+
                    | (Funded collateral / matched orders only)          | (EIP-712 / EIP-2612 /
                    v                                                    |  EIP-7702 / UserOp)
+------------------------------------------------------------------------+--------------------------+
|                             MODULE 7: RelayerForwarder.sol                                        |
|  - ERC2771Forwarder (executeWithFee, sequential BNUSD nonces k / k+1)                             |
|  - ERC-4337 EntryPoint v0.7 (0x0000000071727De22E5E9d8BAf0edAc6f37da032) & EIP-7702 Paymaster     |
|  - Permit2 (0x000000000022D473030F116dDEE9F6B43aC78BA3) helper; pre-broadcast eth_call sim        |
+--------------------+---------------------------------------------------+--------------------------+
                     |                                                   |
                     v                                                   v
+--------------------------------------------+    +-------------------------------------------------+
|   STABLECOIN ENGINE (MODULES 1 - 4)        |    |   NON-CUSTODIAL P2P LAYER (MODULES 5 - 6)       |
|                                            |    |                                                 |
|  +--------------------------------------+  |    |  +-------------------------------------------+  |
|  | MODULE 3: MintRedeem.sol             |  |    |  | MODULE 5: P2PEscrow.sol                   |  |
|  | - mint(), redeem(), redeemBasket()   |  |    |  | - Non-MAD FSM (0 buyer crypto deposit)    |  |
|  | - claimFrozenCollateral()            |  |    |  | - usedUtrNullifiers[bytes32]              |  |
|  | - 1..18 dec norm, balDelta guard     |  |    |  | - IZkTlsVerifier + _trackChainLiveness()  |  |
|  | - Floor rounding, MIN_AMOUNT = 1e15  |  |    |  | - postOutageGraceWindow (30 min)          |  |
|  +----+----------------+-------------+--+  |    |  +---------------------+---------------------+  |
|       |                |             |     |    |                        |                        |
|       | onlyMintRedeem | onlyMR      |     |    |                        v                        |
|       v                v             |     |    |  +-------------------------------------------+  |
|  +-----------+  +----------------+   |     |    |  | MODULE 6: ArbitratorRegistry.sol          |  |
|  | MODULE 1: |  | MODULE 2:      |   |     |    |  | - 3-of-5 commit-reveal staked BNUSD jury |  |
|  | BNUSD.sol |  | ReserveVault   |   |     |    |  | - 5-of-7 appeal (T_appeal = 24h)          |  |
|  | - 0 init  |  | - Immutable    |   |     |    |  | - perDisputeBondBnusd > 2*order/quorum    |  |
|  | - EIP2612 |  | - No withdraw/ |   |     |    |  +-------------------------------------------+  |
|  | - EIP2771 |  |   sweep        |   |     |    +-------------------------------------------------+
|  +-----------+  | - releaseOrEar |   |     |
|                 |   mark/frozen  |   |     |
|                 +----------------+   v     |
|  +--------------------------------------+  |
|  | MODULE 4: OracleRouter.sol           |  |
|  | - getSafePrice() -> (p18, ok, depeg) |  |
|  | - Chainlink (86700s USDT / 1200s     |  |
|  |   USDC) + Pyth/2nd (<= 30 bps diff)  |  |
|  | - MockV3Aggregator on Testnet 97     |  |
|  +--------------------------------------+  |
+--------------------------------------------+
                     ^
                     | (48h / 72h / 7d Timelock + PQGuard; PauseGuardian pauses mint/newEscrow ONLY)
+--------------------+------------------------------------------------------------------------------+
|   MODULE 8: GOVERNANCE & ON-CHAIN PQC LAYER                                                       |
|  - TimelockGovernance.sol (3-of-5 Multisig + 48h/72h/7d Timelock + 2-of-3 PauseGuardian)          |
|  - PQGuard.sol (Keccak-256 WOTS+ n=32,w=16,len=67 + h=10 Merkle = 2,464 B, uint256[4] bitmap)     |
|  - IPQVerifier.sol (ERC-7913 + EIP-712 crypto-agile pluggable verifier registry)                  |
+---------------------------------------------------------------------------------------------------+
```

### 3.2 Canonical Module Summary

| Module # | Contract / Interface | Immutability / Governance Tier | Core Responsibility |
|---|---|---|---|
| **1** | `BNUSD.sol` | **Permanently Immutable** (`mintRedeem` bound once at deploy — zero migration backdoor) | BEP-20 (`18` dec), `0` initial supply, `ERC20Permit` (EIP-2612), `ERC2771Context`; `mint`/`burnFrom` exclusively via the permanently bound `MintRedeem.sol`. |
| **2** | `ReserveVault.sol` | **Immutable** | Holds approved collaterals (`USDT`, `USDC`, future whitelisted stables); `deposit`/`release`/`releaseOrEarmark`/`releaseFrozenClaim` only by `MintRedeem.sol`; zero admin `withdraw`/`sweep` for `isProtectedCollateral[token] == true`; tracks `accountingReserve[token]` and `frozenClaims` / `totalFrozenClaims`. |
| **3** | `MintRedeem.sol` | **Non-upgradeable & Permanently Bound** (zero governance replacement path) | Multi-collateral 1:1 `mint()`, `mintTo()`, `redeem()`, `redeemBasket()`, `claimFrozenCollateral()`; `1..18` decimal normalization; `balAfter - balBefore` fee-on-transfer guard; floor rounding; `effectiveReserve()` & depeg/freeze circuit breaker. |
| **4** | `OracleRouter.sol` | **Timelocked (`48h`)** feed updates | `getSafePrice(address collateral) -> (uint256 price18, bool isHealthy, bool isDepegged)` using Chainlink + Pyth/secondary (`<= 30 bps` deviation), per-feed `maxStaleness` (`86700s` USDT / `1200s` USDC), `MockV3Aggregator` on Testnet `97`. |
| **5** | `P2PEscrow.sol` | **Immutable core FSM** (`IZkTlsVerifier` timelocked for *future* orders only) | Non-custodial INR UPI ↔ BNUSD 10-state FSM (`OPEN`..`CANCELLED`); `0` buyer crypto deposit; rejects MAD; `usedUtrNullifiers[bytes32]` & `usedUtrGlobal[bytes32]`; `_trackChainLiveness()` + `postOutageGraceWindow` (`30 min`). |
| **6** | `ArbitratorRegistry.sol` | **Timelocked (`48h–72h`)** parameter bounds | `3-of-5` commit-reveal staked `BNUSD` jury (`5-of-7` appeal, `T_appeal = 24h`, `appealBondBnusd` refund on `redrawQuorumOrFallback`); slashing; `maxOrderValueBnusd < totalActiveSlashableStake()` and `perDisputeBondBnusd > 2 * orderValue / quorum`. |
| **7** | `RelayerForwarder.sol` | **Stateless forwarder** + timelocked paymaster policy | `ERC2771Forwarder` (`executeWithFee`, sequential `BNUSD` nonces `k`/`k+1`) + `EntryPoint v0.7` / `EIP-7702` Paymaster policy + `Permit2` integration for `0 BNB` MetaMask & Trust Wallet UX. |
| **8** | `TimelockGovernance.sol` + `PQGuard.sol` + `IPQVerifier.sol` | **3-of-5 Multisig + Timelock + WOTS+ Merkle** | `48h` oracle/fee/unpause, `72h` collateral onboarding, `7d` `IPQVerifier` rotation (zero `MintRedeem` replacement power); 2-of-3 `PauseGuardian` (pause `mint`/`newEscrow` only — **never** `redeem`/`redeemBasket`); Keccak-256 `WOTS+` (`2,464 B`, `uint256[4]` `usedLeafBitmap`) + `QuantumFreeze` fallback + `ERC-7913` crypto-agility. |

### 3.3 Asaan Samajh / Hinglish Walkthrough

- **8 Modules Kyon Banaye Hain?**
  Har contract ka kaam alag aur strictly limited hai (separation of concerns). `BNUSD.sol` sirf token ledger hai aur `ReserveVault.sol` sirf locker hai — dono immutable hain, yani deploy hone ke baad unke rules koi admin badal nahi sakta. Sirf `MintRedeem.sol` hi `BNUSD` mint/burn kar sakta hai aur `ReserveVault` se collateral deposit/release/`releaseOrEarmark` kar sakta hai. `OracleRouter.sol` price verify karta hai, `P2PEscrow.sol` aur `ArbitratorRegistry.sol` INR UPI trades aur `T_appeal = 24h` disputes handle karte hain, `RelayerForwarder.sol` `0 BNB` gasless transactions chalata hai, aur `TimelockGovernance.sol` + `PQGuard.sol` har sensitive change par time-delay aur post-quantum signature lagate hain.

---

## 4. Core System Invariants (Protocol-Wide Guarantees)

Every module across the BlockNexa / BNUSD blueprint MUST preserve all five canonical invariants simultaneously:

1. **100% Solvency Invariant:**
   `sum_i(ReserveVault.accountingReserve[i] * min(1e18, OracleRouter.price18(i))) >= BNUSD.totalSupply()`
   *(Enforced under healthy mode; if `totalLiquidCollateralValue18() < BNUSD.totalSupply()`, any active collateral exits `[0.98e18, 1.02e18]`, or any vaulted asset is issuer-blacklisted, single-asset `redeem()` transitions deterministically to pro-rata `redeemBasket()` with `releaseOrEarmark()` so every holder can exit proportionally.)*
2. **Zero-Privilege Custody Invariant:**
   No address outside `MintRedeem.sol` can call `BNUSD.mint()`, `BNUSD.burnFrom()`, `ReserveVault.deposit()`, `ReserveVault.release()`, or `ReserveVault.releaseOrEarmark()` on any protected collateral (`isProtectedCollateral[token] == true`).
3. **Zero-Buyer-Deposit Escrow Invariant:**
   `P2PEscrow.sol` never requires crypto collateral from `0`-crypto buyers and explicitly rejects Mutually Assured Destruction (MAD) / bilateral slash bonds.
4. **UTR Replay-Immunity Invariant:**
   Each 12-digit UPI UTR hash can transition at most one `P2PEscrow` order to `SETTLED` or `RESOLVED_TO_BUYER`, enforced globally via `usedUtrNullifiers[keccak256(abi.encode(utrHash, sellerVpaHash, amountInrPaise))]` and `usedUtrGlobal[utrHash]`.
5. **Dual-Defense PQC Invariant:**
   No single cryptographic primitive failure (classical ECDLP/ECDSA, lattice ML-KEM/ML-DSA, or a single AEAD/hash function) collapses off-chain confidentiality, integrity, or high-privilege governance safety; zero "unbreakable" claims are made.

**Hinglish Summary (5 Core Sach):**
1. Vault mein hamesha total `BNUSD.totalSupply()` ke barabar ya usse zyada verified collateral rahega.
2. `MintRedeem.sol` ke alawa koi bhi `BNUSD` mint nahi kar sakta aur na hi `ReserveVault.sol` se collateral nikaal sakta hai.
3. `P2PEscrow.sol` `0`-crypto buyer se kabhi bhi security deposit nahi maangega.
4. Ek 12-digit UPI `UTR` number poore protocol mein sirf ek hi baar `BNUSD` release karwa sakega.
5. Koi ek cryptographic algorithm tootne par bhi off-chain data aur protocol governance safe rehte hain (dual-layer defense, bina kisi fake "unbreakable" daave ke).

---

## 5. Phase 1 (BSC Chapel Testnet `97` MVP) vs Phase 2 (BSC Mainnet `56` Trustless Upgrade)

| Capability / Layer | Phase 1: BSC Chapel Testnet (`Chain ID 97`) MVP | Phase 2: BSC Mainnet (`Chain ID 56`) Full Trustless Upgrade |
|---|---|---|
| **Core Stablecoin (`BNUSD`, `ReserveVault`, `MintRedeem`)** | Permanently immutable `BNUSD.sol` (`0` initial supply), `ReserveVault.sol` (`effectiveReserve` + `releaseOrEarmark` + `frozenClaims`), and `MintRedeem.sol` deployed with Mainnet-blocked test mocks (`18` & `6` dec); verified by `8/8` passing Hardhat security tests. | Same audited, permanently bound architecture deployed cleanly on BSC Mainnet (`56`) with Binance-Peg USDT (`0x55d398...`), Binance-Peg USDC (`0x8AC76a...`), and optional `OracleRouter.lockFeedPermanently()`. |

---

## Portal Architecture (`networks.blocknexa.in`) & Public Power Disclosure

- **Final Navigation Structure (No Governance Tab):** `Overview` · `Mint` · `Redeem` · `Transfer` · `Reserves` · `Protocol` · `Security` · `Developers` · `Docs`.
- **Transparent Disclosure on `Protocol` Page:**
  - **Permanently Impossible (Removed From Code):** Replacing `MintRedeem` on `BNUSD` or `ReserveVault`, minting unbacked `BNUSD`, withdrawing/sweeping `ReserveVault` collateral, pausing `redeem()`/`redeemBasket()`, or deploying test mocks on BSC Mainnet (`Chain ID 56`).
  - **Remaining Narrow Administrative Powers (Timelocked):** Approving new collateral (`addCollateral`), updating unlocked oracle feeds (until irrevocably locked via `OracleRouter.lockFeedPermanently()`), adjusting protocol fees within the hard `1%` cap, and pausing new minting (`PauseGuardian`).
| **Oracle Infrastructure (`OracleRouter.sol`)** | `MockV3Aggregator` (identical `AggregatorV3Interface` ABI) + Pyth Testnet feed (because Chainlink hosts NO official USDT/USDC Data Feeds on BSC Testnet `97`). | **Zero-code-change** configuration switch to official Chainlink Mainnet proxies (`0xB97Ad0...4320` USDT `86700s` staleness; `0x51597f...A163` USDC `1200s` staleness) + Pyth Mainnet (`<= 30 bps` deviation). |
| **Gasless `0 BNB` UX (`RelayerForwarder.sol`)** | `ERC2771Forwarder` (`executeWithFee` sequential nonces `k`/`k+1`) + `EntryPoint v0.7` (`0x0000...da032`) / `EIP-7702` Paymaster prototype + `Permit2` (`0x0000...78BA3`) + `blocknexa.in` test ramp. | Production `EIP-7702` + `EntryPoint v0.7` Paymaster for `0 BNB` USDT/USDC mints on supported MetaMask/Trust Wallet builds + universal `EIP-2612`/`EIP-2771` `BNUSD` gasless flows. |
| **P2P Escrow Settlement (`P2PEscrow.sol`)** | Cooperative `sellerRelease()` + `blocknexa.in` authenticated `ML-DSA-87` bank/webhook/AA rails (`finalizeRelease()`) + `_trackChainLiveness()` (`postOutageGraceWindow`) + `3-of-5` staked blind `ArbitratorRegistry.sol` (`5-of-7` appeal, `T_appeal = 24h`, zero founder video review). | On-chain order-pinned `IZkTlsVerifier` (`pinnedZkTlsVerifier` immutable per order; Reclaim Protocol / TLSNotary desktop circuits + RBI Account Aggregator signed JSON verifiers) + staked jury edge-case fallback. |
| **Cryptography & Governance** | Off-chain PQC (`ML-KEM-1024`, `ML-DSA-87`, `SLH-DSA`, cascade AEAD, dual-hash ledger, RFC 10024 TLS) **active from Day 1**; `TimelockGovernance` + `PQGuard` WOTS+ tested end-to-end. | Live 3-of-5 hardware multisig + `TimelockGovernance` (`48h`/`72h`/`7d`) + mandatory `PQGuard.sol` WOTS+ Merkle guard (`uint256[4]` `usedLeafBitmap`, `QuantumFreeze` fallback); `IPQVerifier.sol` ready for future BSC native PQC precompiles. |
| **Portal Deployment & Upgrade Gates** | Hosted staging `blocknexa.in` + `blocknexa.network` pointed at BSC Testnet `97` RPC; must pass >= 2 audits, `100k+` Foundry invariant runs, and `99.9%` oracle / `>= 99%` zkTLS shadow gates (see `04` §4.2 & §4.6). | FIU-IND compliant `blocknexa.in` ramp + decentralized multi-CDN / IPFS CID / ENS `blocknexa.network` PoR portal with progressive TVL/order-value caps. |

---

## 6. Complete Blueprint Document Index

| Document | Milestone | Status | Primary Coverage |
|---|---|---|---|
| `README.md` | **M1 / M4** | **Complete (Active — Finalized)** | Executive overview, dual-portal map (`blocknexa.in` vs `blocknexa.network`), 8-module topology, 5 Core Invariants, Phase 1 vs Phase 2 roadmap, Hinglish walkthrough. |
| [`01_BNUSD_STABLECOIN_SPEC.md`](./01_BNUSD_STABLECOIN_SPEC.md) | **M1** | **Complete (Active)** | `BNUSD.sol`, `ReserveVault.sol` (`releaseOrEarmark`, `frozenClaims`), `MintRedeem.sol` (`totalLiquidCollateralValue18`, `claimFrozenCollateral`), `OracleRouter.sol`, `RelayerForwarder.sol` (`0 BNB` UX, sequential nonces `k`/`k+1`), BSC token/feed realities, dual-portal PoR & 9-control integration, Hinglish walkthroughs. |
| [`02_P2P_ESCROW_AND_ZKTLS_SPEC.md`](./02_P2P_ESCROW_AND_ZKTLS_SPEC.md) | **M2** | **Complete (Active)** | `P2PEscrow.sol` exact 10-state FSM, non-MAD guarantees, `_trackChainLiveness()` / `postOutageGraceWindow`, `IZkTlsVerifier` + RBI AA + mobile cert-pinning reality, `ArbitratorRegistry.sol` (`3-of-5`, `5-of-7` appeal, `T_appeal = 24h`, `redrawQuorumOrFallback`), impossibility trade-offs, Hinglish walkthroughs. |
| [`03_CRYPTOGRAPHY_AND_KEY_MANAGEMENT_SPEC.md`](./03_CRYPTOGRAPHY_AND_KEY_MANAGEMENT_SPEC.md) | **M3** | **Complete (Active)** | Off-chain PQC (`ML-KEM-1024`, `ML-DSA-87`, `SLH-DSA`, RFC 10024 TLS), cascade AEAD (`AES-256-GCM` + `XChaCha20-Poly1305`), dual-hash ledgers (`SHA3-512` + `BLAKE3`), `PQGuard.sol` (`WOTS+`, `QuantumFreeze`), `IPQVerifier.sol` (`ERC-7913` + `EIP-712`), key tiers, `blocknexa.in` 9 controls, Hinglish walkthroughs. |
| [`04_THREAT_MODEL_19_VULN_AND_COMPLIANCE.md`](./04_THREAT_MODEL_19_VULN_AND_COMPLIANCE.md) | **M4** | **Complete (Active)** | Trust boundary matrix, full 19-vulnerability mitigation matrix (`#1`–`#19`), India `FIU-IND` / `PMLA` / `Sec 115BBH` / `Sec 194S 1% TDS` compliance boundary, Phase 1→2 quantitative upgrade triggers, migration safety (`7d` opt-out, pinned `IZkTlsVerifier`), and 6 Phase-1 Solidity implementation-readiness advisories, Hinglish walkthroughs. |
| `05_AUDIT_AND_VERIFICATION_RUBRIC.md` | **M5** | *Audit & Verification Rubric Module* | Independent protocol-auditor & adversarial red-team point-by-point verification rubric across `README.md` and `01`–`04`, invariant parity checks, and workspace hygiene verification. |
