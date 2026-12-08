# 01 — BNUSD Multi-Collateral 1:1 Stablecoin Core Specification (R1 & R5)

> **Scope:** Formal smart-contract architectural specification (interfaces, state layouts, structs, events, custom errors, modifiers, math/rounding formulas, and formal invariants — specification only, no deployable Solidity repo code) for **`BNUSD.sol`**, **`ReserveVault.sol`**, **`MintRedeem.sol`**, **`OracleRouter.sol`**, **`RelayerForwarder.sol`**, and the **`blocknexa.in` / `blocknexa.network`** dual-portal boundary.
> **Target Chain:** BNB Smart Chain (`BEP-20`) — Phase 1: BSC Chapel Testnet (`Chain ID 97`) → Phase 2: BSC Mainnet (`Chain ID 56`, post-Pascal `EIP-7702` / `EIP-1153` / Fermi fast finality).

---

## 1. Core Invariants & Immutability Model

### 1.1 Normative English Specification

The BNUSD stablecoin layer enforces two primary protocol invariants from `PROJECT.md § Interface Contracts`:

1. **100% Solvency Invariant:**
   $$\sum_{i} \left(\text{ReserveVault.accountingReserve}[i] \cdot 10^{18 - d_i} \cdot \min(10^{18},\; \text{OracleRouter.price18}(i))\right) / 10^{18} \;\ge\; \text{BNUSD.totalSupply}()$$
   Under normal peg health, every circulating `BNUSD` is backed `>= 1:1` by verified on-chain collateral inside `ReserveVault.sol`. If this inequality is ever violated (or if any active collateral exits `[0.98e18, 1.02e18]` or any collateral with `accountingReserve > 0` becomes issuer-frozen/blacklisted on `ReserveVault`), single-asset `redeem()` deterministically yields to pro-rata `redeemBasket()` so all holders exit proportionally without a first-mover bank run.
2. **Zero-Privilege Custody Invariant:**
   No EOA, multisig, governance timelock, or `blocknexa.in` backend service can ever call `BNUSD.mint()`, `BNUSD.burnFrom()`, `ReserveVault.deposit()`, or `ReserveVault.release()`. Exclusively `MintRedeem.sol` holds that authority.
3. **Immutability & Upgrade Boundaries:**
   - **`BNUSD.sol`**: Permanently immutable BEP-20 ledger (`0` initial supply). `mintRedeem` is bound **once** at deployment via `initializeMintRedeem()` and can **never** be replaced by governance, multisig, or `PQGuard` (zero engine-migration backdoor).
   - **`ReserveVault.sol`**: Immutable custody contract. Zero proxy, zero `delegatecall`, and zero admin `withdraw()` or `sweep()` for any token with `isProtectedCollateral[token] == true`.
   - **`MintRedeem.sol`**: Non-upgradeable, permanently bound engine (future protocol versions deploy independently with voluntary user opt-in via V1 redeem → V2 mint).
   - **`OracleRouter.sol`**: `48h` timelocked feed bindings and staleness parameters; `72h` timelocked collateral onboarding.
   - **`PauseGuardian` (2-of-3 Hardware Multisig)**: May trigger an emergency pause **exclusively on `mint()`** (and `P2PEscrow` new order creation). `PauseGuardian` **CANNOT** pause `redeem()` or `redeemBasket()` — user exit is permanently uncensorable.

### 1.2 Asaan Samajh / Hinglish Walkthrough

- **Kya Problem Hai?**
  Bahut se stablecoins mein founder ya admin key ke paas hidden `mint()` ya `withdraw()` power hoti hai — jisse bina collateral ke tokens chhaape ja sakte hain ya user ka reserve nikaala ja sakta hai.
- **Protocol Kaise Bachata Hai?**
  `BNUSD.sol` aur `ReserveVault.sol` dono **immutable** contracts hain. `BNUSD` genesis par **`0` supply** se start hota hai aur sirf `MintRedeem.sol` hi `BNUSD` mint/burn ya vault se collateral release kar sakta hai. Agar kabhi `MintRedeem.sol` ka naya version laana bhi pade, toh minimum **`7 days` ka Timelock + `PQGuard` check** hota hai taaki har user usse pehle apna `BNUSD` 1:1 redeem kar sake. Agar kisi collateral ka price depeg ho ya issuer `ReserveVault` ko blacklist kar de, toh `redeemBasket()` turant chalu hokar healthy collateral ko bachata hai. Emergency `PauseGuardian` sirf `mint()` rok sakta hai — `redeem()` aur `redeemBasket()` kabhi pause nahi ho sakte.
- **Invariant / Sach Kya Hai?**
  `Verified On-Chain Collateral Value >= BNUSD.totalSupply()` har transaction par enforce hota hai, aur koi bhi admin `ReserveVault` se protected collateral nahi nikaal sakta.

---

## 2. `BNUSD.sol` — Immutable BEP-20 Stablecoin Specification

### 2.1 Normative Architectural Specification

`BNUSD.sol` inherits OpenZeppelin v5 `ERC20`, `ERC20Permit` (`EIP-2612`), and `ERC2771Context` (`EIP-2771`).

- **Token Metadata & Genesis State:**
  - `name()`: `"BlockNexa USD"`
  - `symbol()`: `"BNUSD"`
  - `decimals()`: `18`
  - Genesis supply: `totalSupply() == 0` (constructor performs zero `_mint` calls).
- **Access Control & Migration Boundary:**
  - `mintRedeem` (address): set at construction (`address _mintRedeem`, `address _trustedForwarder`, `address _timelockGovernance`).
  - `mintRedeem` + `initializer`: bound **once** at deployment via `initializeMintRedeem(address)` and permanently immutable afterward — zero `scheduleMintRedeemMigration()` or `executeMintRedeemMigration()` functions exist.
  - **Zero founder/admin minting path:** No `owner`, `MINTER_ROLE` EOA, or backend signer exists.

```solidity
// ARCHITECTURAL SPECIFICATION ONLY — NOT DEPLOYABLE CODE
interface IBNUSD /* is IERC20, IERC20Metadata, IERC20Permit */ {
    // --- Custom Errors ---
    error OnlyMintRedeem(address caller);
    error OnlyGovernance(address caller);
    error ZeroAddress();
    error MigrationDelayTooShort(uint256 delay);
    error MigrationNotReady(uint256 effectiveAt, uint256 currentTime);

    // --- Events ---
    event MintRedeemMigrationScheduled(address indexed currentEngine, address indexed nextEngine, uint256 effectiveAt);
    event MintRedeemMigrated(address indexed previousEngine, address indexed newEngine);

    // --- State View Functions ---
    function mintRedeem() external view returns (address);
    function trustedForwarder() external view returns (address);
    function governance() external view returns (address);
    function pendingMintRedeem() external view returns (address);
    function mintRedeemEffectiveAt() external view returns (uint256);

    // --- Strictly Gated Supply Functions (modifier: onlyMintRedeem) ---
    function mint(address to, uint256 amount) external;
    function burnFrom(address from, uint256 amount) external;

    // --- One-Time Permanent Engine Binding (modifier: onlyInitializer, callable once) ---
    function initializeMintRedeem(address initialMintRedeem) external;
    // Note: Engine migration functions are intentionally omitted so governance can never swap MintRedeem.
}
```

- **Key Modifier & Execution Rules:**
  - `onlyMintRedeem`: `if (msg.sender != mintRedeem) revert OnlyMintRedeem(msg.sender);` (Note: `mint()` and `burnFrom()` inspect raw `msg.sender`, NOT `_msgSender()`, so an `ERC2771Forwarder` can NEVER spoof `mintRedeem`!)
  - `burnFrom(address from, uint256 amount)`: Callable **only** by `MintRedeem.sol` (`msg.sender == mintRedeem`), and **always** enforces `_spendAllowance(from, msg.sender, amount)` (standard `ERC20Burnable` semantics). Neither a direct caller nor a future `7d`-migrated `MintRedeem` can ever burn a user's `BNUSD` without explicit user `approve()` or `EIP-2612` `permit()`. For seamless `0 BNB` / 1-click UX, `MintRedeem` provides `redeemWithPermit()` and `redeemBasketWithPermit()` alongside `RelayerForwarder` batched `ERC-2771` calls.
  - `ERC2771Context` override: `_msgSender()` and `_msgData()` resolve the original user signer only when `msg.sender == trustedForwarder` (immutable `RelayerForwarder.sol`).

### 2.2 Asaan Samajh / Hinglish Walkthrough

- **Kya Problem Hai?**
  Agar token contract mein `ERC2771Context` aur `onlyMintRedeem` ko dhyan se alag na rakha jaye, ya admin ko `mint()` role de diya jaye, toh gasless relayer spoof ho sakta hai ya koi bhi bina collateral ke `BNUSD` bana sakta hai.
- **Protocol Kaise Kaam Karta Hai?**
  `BNUSD.sol` mein `totalSupply()` deploy hote hi `0` rehta hai. `mint(to, amount)` aur `burnFrom(from, amount)` sirf `MintRedeem.sol` ke direct `msg.sender` se hi chal sakte hain, aur `burnFrom()` hamesha user ki explicit `approve` / `EIP-2612` `permit` allowance check karta hai. Saath hi `ERC20Permit` (`EIP-2612`) aur `ERC2771Context` ki wajah se koi bhi `BNUSD` holder bina `BNB` gas ke MetaMask ya Trust Wallet se sirf sign karke redeem ya transfer kar sakta hai.
- **Invariant / Sach Kya Hai?**
  `BNUSD.totalSupply()` sirf tab badhta hai jab `MintRedeem.sol` `ReserveVault.sol` mein verified collateral lock kar leta hai.

---

## 3. `ReserveVault.sol` — Immutable Collateral Custody Specification

### 3.1 Normative Architectural Specification

`ReserveVault.sol` is an **immutable, non-upgradeable custody contract** whose sole purpose is holding verified collateral BEP-20 tokens (`USDT`, `USDC`, and timelocked future approved collaterals) and tracking exact protocol-owned reserves.

- **Core Storage Layout:**
  - `address public mintRedeem;` — bound **once** at deployment via `initializeMintRedeem(address)` and permanently immutable forever (zero engine migration or admin custody keys), paired with `effectiveReserve(token)` reconciling `accountingReserve` against actual `IERC20(token).balanceOf(address(this))`.
  - `mapping(address => uint256) public accountingReserve;` — canonical ledger of protocol-backed collateral deposited via `ReserveVault.deposit()`.
  - `mapping(address => uint256) public totalFrozenClaims;` — aggregate earmarked balance across all claimants whose basket redemption leg could not be transferred due to vault or recipient issuer blacklisting.
  - `mapping(address => mapping(address => uint256)) public frozenClaims;` — per-claimant, per-token earmarked balance recoverable via `releaseFrozenClaim()`.
  - `mapping(address => bool) public isProtectedCollateral;` — latched `true` irrevocably the moment a token is registered as collateral (remains `true` **even after collateral offboarding** so historical/offboarded collateral can never be swept by governance).
  - `address[] private _trackedCollaterals;` — enumerable list for `blocknexa.network` Proof-of-Reserves and `redeemBasket()`.

```solidity
// ARCHITECTURAL SPECIFICATION ONLY — NOT DEPLOYABLE CODE
interface IReserveVault {
    // --- Custom Errors ---
    error OnlyMintRedeem(address caller);
    error ProtectedCollateralCannotBeSwept(address token);
    error InsufficientAccountingReserve(address token, uint256 requested, uint256 available);
    error ZeroFrozenClaim(address claimant, address token);
    error ZeroAddress();

    // --- Events ---
    event CollateralRegistered(address indexed token);
    event CollateralDeposited(address indexed token, uint256 amount, uint256 newAccountingReserve);
    event CollateralReleased(address indexed token, address indexed to, uint256 amount, uint256 newAccountingReserve);
    event FrozenClaimRecorded(address indexed claimant, address indexed token, uint256 amount);
    event FrozenClaimReleased(address indexed claimant, address indexed token, address indexed to, uint256 amount);
    event NonCollateralSwept(address indexed token, address indexed to, uint256 amount);

    // --- Strictly Gated Custody Functions (modifier: onlyMintRedeem) ---
    function registerCollateral(address token) external;
    function deposit(address token, uint256 amount) external;
    function release(address token, address to, uint256 amount) external;
    function releaseOrEarmark(address token, address recipient, uint256 amount) external returns (bool released);
    function releaseFrozenClaim(address claimant, address token, address to) external;

    // --- Read-Only PoR & Anti-Donation Views ---
    function accountingReserve(address token) external view returns (uint256);
    function totalFrozenClaims(address token) external view returns (uint256);
    function frozenClaims(address claimant, address token) external view returns (uint256);
    function isProtectedCollateral(address token) external view returns (bool);
    function trackedCollaterals() external view returns (address[] memory);
    function rawBalance(address token) external view returns (uint256);
    function excessDonation(address token) external view returns (uint256);
    function isVaultBlacklisted(address token) external view returns (bool supportedCheck, bool isFrozen);

    // --- Non-Collateral Dust Recovery ONLY (Reverts if isProtectedCollateral[token] == true) ---
    function sweepNonCollateral(address token, address to) external;
}
```

- **Anti-Donation Accounting Separation (`accountingReserve[token]` vs `balanceOf(address(this))`):**
  1. Direct ERC-20 `transfer()` donations to `ReserveVault` increase `token.balanceOf(address(this))` **without** increasing `accountingReserve[token]` or `totalFrozenClaims[token]`. `excessDonation(token)` returns `rawBalance(token) > accountingReserve[token] + totalFrozenClaims[token] ? rawBalance(token) - (accountingReserve[token] + totalFrozenClaims[token]) : 0`.
  2. `MintRedeem.sol` computes solvency, basket shares (`redeemBasket`), and collateral caps strictly from `ReserveVault.accountingReserve[token]` — **never** from `token.balanceOf(address(this))`. This completely neutralizes donation-based share inflation and flash-donation solvency spoofing.
  3. On `MintRedeem.mint()`, `MintRedeem` first computes `feeCollateral` and `netCollateralIn = amountIn - feeCollateral`, executes `safeTransferFrom(payer, address(vault), netCollateralIn)` measuring `balAfter - balBefore == netCollateralIn` on `ReserveVault`, and then calls `vault.deposit(collateral, netCollateralIn)` which increments `accountingReserve[collateral] += netCollateralIn` and verifies `token.balanceOf(address(this)) >= accountingReserve[collateral] + totalFrozenClaims[collateral]`. (When `feeCollateral > 0`, `MintRedeem` transfers `feeCollateral` directly from `payer` to `feeTreasury` with its own `balAfter - balBefore == feeCollateral` check—`feeCollateral` never enters `ReserveVault`.)
  4. **Zero Admin `withdraw()` / `sweep()` on Protected Collaterals:** Calling `sweepNonCollateral(token, to)` when `isProtectedCollateral[token] == true` **unconditionally reverts** with `ProtectedCollateralCannotBeSwept(token)`. Even for unsolicited non-collateral spam tokens, `sweepNonCollateral` is gated behind `TimelockGovernance`.
  5. **Blacklist Isolation & Read-Only Monitoring:** `isVaultBlacklisted(address token)` performs a safe `staticcall` probing `isBlackListed(address)` (Binance-Peg USDT / Tether ABI) and `isBlacklisted(address)` / `paused()` (USDC / FDUSD proxy ABI) so `blocknexa.network` PoR and `MintRedeem` immediately distinguish frozen vs liquid reserves without altering core custody immutability.
  6. **Frozen-Claim Isolation (`releaseOrEarmark` & `releaseFrozenClaim`):**
     When `redeemBasket()` calls `releaseOrEarmark(token, recipient, amountOut_i)`, `ReserveVault` decrements `accountingReserve[token] -= amountOut_i` and first checks `(, bool isFrozen) = isVaultBlacklisted(token)` to avoid wasted revert gas; if not pre-flagged frozen, it attempts an internal self-call `try this._safeTransferOut(token, recipient, amountOut_i)`. If the token is vault-blacklisted or the transfer reverts (e.g., `recipient` is issuer-blacklisted), `ReserveVault` does **not** revert; instead it increments `frozenClaims[recipient][token] += amountOut_i` and `totalFrozenClaims[token] += amountOut_i` and emits `FrozenClaimRecorded(recipient, token, amountOut_i)`. Later, if the issuer unfreezes `ReserveVault` (or a blacklisted recipient nominates a clean `to` address via `MintRedeem.claimFrozenCollateral(token, to)`), `releaseFrozenClaim` decrements `frozenClaims[claimant][token]` and `totalFrozenClaims[token]`, transfers the earmarked balance cleanly via `SafeERC20`, and emits `FrozenClaimReleased(claimant, token, to, amount)`.

### 3.2 Asaan Samajh / Hinglish Walkthrough

- **Kya Problem Hai?**
  Agar vault contract mein `emergencyWithdraw()` jaisa admin function ho, toh compromised key se user ka paisa chori ho sakta hai. Aur agar vault apna balance `token.balanceOf(vault)` se ginta hai, toh attacker direct donation bhej kar basket redemption math ko manipulate kar sakta hai.
- **Protocol Kaise Bachata Hai?**
  `ReserveVault.sol` ek locked safe hai jiski chaabi sirf `MintRedeem.sol` ke paas hai (`deposit`, `release`, `releaseOrEarmark`, aur `releaseFrozenClaim`). Kisi bhi active ya purane collateral (`isProtectedCollateral[token] == true`) ke liye koi admin `withdraw()` ya `sweep()` function **exist hi nahi karta**. Saath hi vault har token ka asli deposit `accountingReserve[token]` mein alag track karta hai aur frozen basket claims ko `totalFrozenClaims[token]` mein alag rakhta hai taaki random direct transfers ya blacklist hone par bhi protocol math kabhi kharab na ho.
- **Invariant / Sach Kya Hai?**
  `isProtectedCollateral[token]` ek baar `true` hone ke baad kabhi `false` nahi hota, aur `accountingReserve[token] + totalFrozenClaims[token] <= token.balanceOf(address(vault))` hamesha hold karta hai.

---

## 4. `MintRedeem.sol` — Multi-Collateral Mint, Redeem & Circuit-Breaker Engine

### 4.1 Exact Interfaces, State & Modifiers

`MintRedeem.sol` inherits OpenZeppelin `ReentrancyGuardTransient` (utilizing EVM `EIP-1153` `TLOAD`/`TSTORE` opcodes live on BSC since the Tycho/Cancun upgrade for ~100-gas reentrancy protection) and `ERC2771Context` (for `0 BNB` gasless redemptions via `RelayerForwarder.sol`), using `SafeERC20` (`safeTransferFrom`, `safeTransfer`, `forceApprove`) and `Math.mulDiv` everywhere.

```solidity
// ARCHITECTURAL SPECIFICATION ONLY — NOT DEPLOYABLE CODE
interface IMintRedeem {
    // --- Structs ---
    struct CollateralConfig {
        uint8 decimals;          // Must satisfy 1 <= decimals <= 18
        uint16 capBps;           // Max % of total vault value allowed in this asset (10000 = 100%)
        uint16 mintFeeBps;       // Protocol mint fee in bps (e.g., 0..50 bps; capped <= MAX_FEE_BPS = 100)
        uint16 redeemFeeBps;     // Protocol redeem fee in bps (e.g., 0..50 bps; capped <= MAX_FEE_BPS = 100)
        bool isRegistered;       // True once onboarded via 72h Timelock
        bool mintEnabled;        // Can be disabled on offboarding or PauseGuardian pause
        bool redeemEnabled;      // Remains true on offboarding until accountingReserve == 0
    }

    // --- Custom Errors ---
    error InvalidCollateral(address collateral);
    error InvalidDecimals(uint8 decimals);
    error MintDisabled(address collateral);
    error MintIsPaused();
    error RedeemDisabled(address collateral);
    error BasketModeActive();
    error BasketModeNotActive();
    error BelowMinAmount(uint256 amount18, uint256 minAmount18);
    error SlippageExceeded(uint256 actualOut, uint256 minOut);
    error CollateralCapExceeded(address collateral, uint256 newValue18, uint256 maxAllowedValue18);
    error FeeOnTransferNotSupported(address collateral, uint256 expected, uint256 actual);
    error FeeTreasuryInvalid(address treasury);
    error OracleUnhealthy(address collateral);
    error CollateralDepeggedForMint(address collateral, uint256 price18);
    error CollateralIsFrozen(address collateral);
    error ZeroFrozenClaim(address claimant, address token);
    error SolvencyInvariantViolated(uint256 totalCollateralValue18, uint256 totalSupply18);
    error OnlyGuardianOrGovernance(address caller);
    error OnlyGovernance(address caller);

    // --- Events ---
    event CollateralOnboarded(address indexed collateral, uint8 decimals, uint16 capBps);
    event CollateralOffboarded(address indexed collateral);
    event CollateralFreezeSynced(address indexed collateral, bool frozen);
    event FeeTreasuryUpdated(address indexed previousTreasury, address indexed newTreasury);
    event Minted(
        address indexed user,
        address indexed collateral,
        address indexed recipient,
        uint256 collateralIn,
        uint256 bnusdOut,
        uint256 feeCollateral
    );
    event Redeemed(
        address indexed user,
        address indexed collateral,
        address indexed recipient,
        uint256 bnusdIn,
        uint256 collateralOut,
        uint256 feeCollateral
    );
    event BasketRedeemed(
        address indexed user,
        address indexed recipient,
        uint256 bnusdIn,
        address[] collaterals,
        uint256[] amountsOut
    );
    event MintPausedByGuardian(address indexed guardian, bool paused);

    // --- Canonical User Entrypoints (Exact Signatures per PROJECT.md) ---
    function mint(
        address collateral,
        uint256 amountIn,
        uint256 minBnusdOut,
        address recipient
    ) external returns (uint256 bnusdOut);

    function redeem(
        address collateral,
        uint256 bnusdIn,
        uint256 minCollateralOut,
        address recipient
    ) external returns (uint256 collateralOut);

    function redeemBasket(
        uint256 bnusdIn,
        address recipient
    ) external returns (address[] memory collaterals, uint256[] memory amountsOut);

    // --- Permit / Gasless Convenience & Frozen-Claim Entrypoints ---
    function mintWithPermit(
        address collateral,
        uint256 amountIn,
        uint256 minBnusdOut,
        address recipient,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external returns (uint256 bnusdOut);

    function redeemWithPermit(
        address collateral,
        uint256 bnusdIn,
        uint256 minCollateralOut,
        address recipient,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external returns (uint256 collateralOut);

    function redeemBasketWithPermit(
        uint256 bnusdIn,
        address recipient,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external returns (address[] memory collaterals, uint256[] memory amountsOut);

    function claimFrozenCollateral(address token, address to) external returns (uint256 claimed);
    function syncCollateralFreeze(address collateral) external returns (bool frozen);

    // --- Guardian Pause-Only & Timelocked Unpause ---
    function pauseMint() external;    // modifier: onlyGuardianOrGovernance (NEVER pauses redeem/redeemBasket)
    function unpauseMint() external;  // modifier: onlyGovernance (48h Timelock + PQGuard)
    function mintPaused() external view returns (bool);

    // --- Live PoR, Liquid Solvency & Config Views ---
    function isBasketModeActive() external view returns (bool active, string memory reason);
    function totalVerifiedCollateralValue18() external view returns (uint256 value18);
    function totalLiquidCollateralValue18() external view returns (uint256 liquidValue18);
    function solvencyRatioBps() external view returns (uint256 ratioBps);
    function liquidSolvencyRatioBps() external view returns (uint256 ratioBps);
    function isCollateralFrozen(address collateral) external view returns (bool);
    function feeTreasury() external view returns (address);
}
```

- **EIP-2612 Permit Mempool Front-Running Protection:**
  `mintWithPermit()`, `redeemWithPermit()`, and `redeemBasketWithPermit()` always use `_msgSender()` as `payer`/`owner` and wrap `permit()` inside an allowance pre-check + `try/catch` block:
  `if (token.allowance(_msgSender(), address(this)) < requiredAmount) { try IERC20Permit(token).permit(_msgSender(), address(this), requiredAmount, deadline, v, r, s) {} catch {} }`
  before executing `safeTransferFrom` or `bnusd.burnFrom(_msgSender(), bnusdIn)`. If a mempool attacker front-runs the `permit()` transaction to increment the user's nonce, `allowance` is already `>= requiredAmount` and the user's transaction succeeds cleanly instead of reverting; conversely, if no valid `permit` or pre-existing allowance exists, `safeTransferFrom` / `burnFrom` fails closed deterministically.

### 4.2 Token Quirk Defenses, Precision Math & Protocol Fee Invariant

Every mathematical operation in `MintRedeem.sol` is designed to eliminate precision loss, fee-on-transfer drains, and token quirks:

1. **Decimal Normalization (`1 <= tokenDecimals <= 18`):**
   - At onboarding (`72h` timelock), `decimals = IERC20Metadata(collateral).decimals()` is validated: `require(decimals >= 1 && decimals <= 18)`.
   - Scaling factor: $\text{scaleFactor} = 10^{18 - \text{decimals}}$.
   - For BSC USDT (`0x55d398...`, 18 dec), BSC USDC (`0x8AC76a...`, 18 dec), and FDUSD (`0xc5f0f7...`, 18 dec), `scaleFactor == 1`. For any future 6-decimal or 8-decimal collateral, `scaleFactor == 10^{12}` or `10^{10}`.
   - Normalized 18-decimal input:
     $$\text{amountIn18} = \text{amountIn} \times 10^{18 - d}$$

2. **Fee-on-Transfer & Rebasing Guard (`balAfter - balBefore == expectedAmount`):**
   - Prior to each collateral transfer: `uint256 balBefore = IERC20(collateral).balanceOf(target);`
   - Execute: `IERC20(collateral).safeTransferFrom(payer, target, expectedAmount);` (where `target` is `address(reserveVault)` for `netCollateralIn`, and `feeTreasury` for `feeCollateral > 0`).
   - Verify: `uint256 balAfter = IERC20(collateral).balanceOf(target);`
   - Enforce: `if (balAfter - balBefore != expectedAmount) revert FeeOnTransferNotSupported(collateral, expectedAmount, balAfter - balBefore);`
   - Rebasing tokens are forbidden by governance onboarding policy; even if a token unexpectedly reduces balance on transfer, `mint()` reverts atomically.

3. **Minimum Threshold (`MIN_AMOUNT = 1e15`) & Directional Floor Rounding:**
   - **Anti-Dust Floor:** Both `mint()` and `redeem()` / `redeemBasket()` require the normalized 18-decimal input (`amountIn18` or `bnusdIn`) to satisfy `>= MIN_AMOUNT` (`1e15` = `0.001 BNUSD`). Dust trades attempting to exploit 1-wei truncation revert immediately.
   - **Mint Math (Floor Rounding Against Protocol Over-Mint):**
     - Require `!mintPaused()`, `cfg.mintEnabled == true`, `!isCollateralFrozen[collateral]`, and `!isVaultFrozen` (where `(, bool isVaultFrozen) = reserveVault.isVaultBlacklisted(collateral)`).
     - Query `(uint256 price18, bool isHealthy, bool isDepegged) = oracleRouter.getSafePrice(collateral);`
     - Require `isHealthy == true` and `!isDepegged` (depeg mint halt triggers whenever `price18 < 0.995e18 || price18 > 1.005e18`).
     - Compute conservative mint price:
       $$\text{effectiveMintPrice} = \min(10^{18},\; \text{price18})$$
       *(If USDT trades at `$1.004`, user still receives at most `$1.00` worth of `BNUSD`, preventing over-minting above par.)*
     - **Protocol Fee Invariant (Direct Split at Mint, Zero Vault Mismatch):**
       If `mintFeeBps > 0` (bounded by `MAX_FEE_BPS = 100`, requiring `feeTreasury != address(0) && feeTreasury != address(reserveVault)`), the fee is deducted **in collateral units** rounded **UP** (`Math.Rounding.Ceil`) in favor of the treasury, never creating unbacked `BNUSD`:
       $$\text{feeCollateral} = \text{Math.mulDiv}(\text{amountIn},\; \text{mintFeeBps},\; 10000,\; \text{Math.Rounding.Ceil})$$
       $$\text{netCollateralIn} = \text{amountIn} - \text{feeCollateral}$$
       1. `MintRedeem` executes `safeTransferFrom(payer, address(reserveVault), netCollateralIn)` with `balAfter - balBefore == netCollateralIn`, then calls `reserveVault.deposit(collateral, netCollateralIn)` (`accountingReserve[collateral] += netCollateralIn`).
       2. If `feeCollateral > 0`, `MintRedeem` executes `safeTransferFrom(payer, feeTreasury, feeCollateral)` with `balAfter - balBefore == feeCollateral`.
       $$\text{bnusdOut} = \text{Math.mulDiv}(\text{netCollateralIn} \times 10^{18 - d},\; \text{effectiveMintPrice},\; 10^{18},\; \text{Math.Rounding.Floor})$$
     - Require `bnusdOut >= MIN_AMOUNT` and `bnusdOut >= minBnusdOut`.
     - Post-mint assert: `totalVerifiedCollateralValue18() >= BNUSD.totalSupply()`.
   - **Single-Collateral Redeem Math (Healthy Mode, Floor Rounding Against Vault Drain):**
     - Require `!isBasketModeActive()` (which already enforces `!isCollateralFrozen[collateral]` and `!isVaultFrozen` for every collateral with `accountingReserve > 0`).
     - Require `cfg.redeemEnabled == true`, `!isCollateralFrozen[collateral]`, `!isVaultFrozen`, `isHealthy == true`, and `price18 >= 0.98e18 && price18 <= 1.02e18`.
     - Conservative redeem valuation:
       $$\text{effectiveRedeemPrice} = \max(10^{18},\; \text{price18})$$
       *(Under healthy `[0.995, 1.005]` / `[0.98, 1.02]` bounds, if collateral is `$1.003`, `BNUSD` redeems for `$1.00` / `effectiveRedeemPrice` worth of collateral so arbitrageurs cannot drain `$1.003` for `$1.00`.)*
     - Gross collateral before fee (rounded **DOWN** via `Math.Rounding.Floor`):
       $$\text{grossCollateralOut} = \text{Math.mulDiv}(\text{bnusdIn},\; 10^{18},\; \text{effectiveRedeemPrice} \times 10^{18 - d},\; \text{Math.Rounding.Floor})$$
     - Protocol fee in collateral (rounded **UP** via `Math.Rounding.Ceil` so protocol never loses rounding dust):
       $$\text{feeCollateral} = \text{Math.mulDiv}(\text{grossCollateralOut},\; \text{redeemFeeBps},\; 10000,\; \text{Math.Rounding.Ceil})$$
       $$\text{collateralOut} = \text{grossCollateralOut} - \text{feeCollateral}$$
     - Require `collateralOut > 0` and `collateralOut >= minCollateralOut`.
     - Burn via `bnusd.burnFrom(_msgSender(), bnusdIn)` (consuming approved/`EIP-2612` allowance), call `reserveVault.release(collateral, recipient, collateralOut)`, and if `feeCollateral > 0`, call `reserveVault.release(collateral, feeTreasury, feeCollateral)`. (Total `accountingReserve` decrement equals `collateralOut + feeCollateral == grossCollateralOut`, ensuring offboarded collaterals drain cleanly to `0`.)
     - Note: Every single-collateral `redeem()` strictly preserves or improves the solvency ratio!

### 4.3 Collateral Onboarding, Caps, Safe Offboarding & Blacklist-Safe Exit

1. **Onboarding (`72h` Timelock + `PQGuard`):**
   Governance adds a new collateral (e.g., `FDUSD` `0xc5f0f7...`) with explicit `decimals`, Chainlink + Pyth oracle feeds in `OracleRouter`, `capBps`, and `mintEnabled = true, redeemEnabled = true`.
2. **Per-Collateral Exposure Caps (`capBps`):**
   - On `mint()`, after adding `netCollateralIn`, verify:
     `collateralValue18(collateral) <= totalVerifiedCollateralValue18() * cfg.capBps / 10000` (with a bootstrap floor exception, e.g., during initial bootstrap below `$1,000,000` TVL or first collateral deposit, transitioning to strict `5000–6000 bps` / `50%–60%` caps once multi-collateral TVL exceeds bootstrap threshold).
3. **Safe Offboarding (Never Trap User Collateral):**
   - To phase out a collateral (e.g., due to issuer risk), governance sets `mintEnabled = false` and `capBps = 0`.
   - **`redeemEnabled` MUST remain `true` until `ReserveVault.accountingReserve[collateral] == 0`**. Users can always redeem out of an offboarded collateral cleanly.
4. **Blacklist-Safe Redemption (Recipient vs `ReserveVault` Issuer Freeze):**
   - **(a) Recipient Blacklist:** Because Binance-Peg USDT (`0x55d398...`), Binance-Peg USDC (`0x8AC76a...`), and FDUSD (`0xc5f0f7...`) support issuer address blacklisting, if a `recipient` address is blacklisted, `redeem(collateral, bnusdIn, minOut, blacklistedRecipient)` will revert on `safeTransfer`. Because `MintRedeem.redeem()` accepts an explicit **`address recipient`** parameter AND supports **multi-collateral selection**, an affected user can immediately redeem into an **alternative healthy collateral** (e.g., `USDC` or `FDUSD`) OR route the redemption to a clean `recipient` wallet. If a recipient is blacklisted during `redeemBasket()`, the failed collateral leg is automatically earmarked into `ReserveVault.frozenClaims[recipient][token]` and can be recovered later to a clean `to` address via `MintRedeem.claimFrozenCollateral(token, cleanTo)`.
   - **(b) `ReserveVault` Issuer Blacklist:** If an issuer blacklists `ReserveVault` itself on a collateral (e.g., Tether freezes `ReserveVault` on BSC USDT), `mint()` rejects the frozen collateral immediately, `totalLiquidCollateralValue18()` excludes all vault-frozen reserves from liquid backing valuation, and `isBasketModeActive()` flips to `true` **in the same block**—preventing arbitrageurs from draining 100% of healthy `USDC`/`FDUSD` via 1:1 `redeem()`.

### 4.4 Depeg Mint Halt & Pro-Rata `redeemBasket()` Circuit Breaker

- **Soft Depeg Mint Halt (`[$0.995, $1.005]`):**
  If `OracleRouter.getSafePrice(collateral)` reports `price18 < 0.995e18` or `price18 > 1.005e18` (`isDepegged == true`), `mint(collateral, ...)` reverts with `CollateralDepeggedForMint`. Arbitrageurs cannot dump `$0.96` depegged collateral to mint `$1.00` `BNUSD`.
- **Hard Stress Mode (`redeemBasket(uint256 bnusdIn, address recipient)`):**
  `isBasketModeActive()` returns `true` whenever ANY of the following holds:
  1. `totalLiquidCollateralValue18() < BNUSD.totalSupply()` (covers price-driven solvency deficits **and** frozen-collateral liquidity gaps, while `totalVerifiedCollateralValue18()` continues reporting total accounted reserves per `PROJECT.md`), **OR**
  2. Any collateral with `accountingReserve[i] > 0` has `price18 < 0.98e18` (`$0.98`) or `price18 > 1.02e18` (`$1.02`), or its dual oracle has failed closed (`!isHealthy`) with non-zero vault balance, **OR**
  3. Any collateral with `accountingReserve[i] > 0` has `isCollateralFrozen[i] == true` or `reserveVault.isVaultBlacklisted(i)` reports `isFrozen == true` (plus `syncCollateralFreeze(collateral)` as a permissionless latch for persistent flagging after probing `ReserveVault.isVaultBlacklisted(collateral)`, and `TimelockGovernance` override for non-standard freeze ABIs).
  - When `isBasketModeActive() == true`:
    - Single-collateral `redeem()` reverts with `BasketModeActive()` (stopping bank-run draining of healthy `USDC` while leaving depegged or frozen `USDT` behind).
    - `redeemBasket(bnusdIn, recipient)` activates and burns `bnusd.burnFrom(_msgSender(), bnusdIn)` (requires `bnusdIn >= MIN_AMOUNT` and approved/`EIP-2612` allowance), computing each tracked collateral's pro-rata share **rounded DOWN**:
      $$\text{amountOut}_i = \text{Math.mulDiv}\left(\text{ReserveVault.accountingReserve}[i],\; \text{bnusdIn},\; \text{totalSupplyBeforeBurn},\; \text{Math.Rounding.Floor}\right)$$
    - For every collateral `i` with `amountOut_i > 0`, `MintRedeem` calls `reserveVault.releaseOrEarmark(collateral_i, recipient, amountOut_i)`: healthy collaterals (`USDC`, `FDUSD`) transfer immediately to `recipient` without reverting, while any frozen/blacklisted asset is earmarked into `ReserveVault.frozenClaims[recipient][collateral_i]` (and `accountingReserve[collateral_i]` is decremented by `amountOut_i` so remaining `BNUSD` holders keep the exact proportional share of both liquid and frozen reserves).
    - **Frozen-Claim Recovery (`claimFrozenCollateral(token, to)`):** Callable via `ERC2771Context` (`0 BNB` gasless); verifies `reserveVault.frozenClaims(_msgSender(), token) > 0` and invokes `reserveVault.releaseFrozenClaim(_msgSender(), token, to)`, allowing claimants to withdraw once the issuer unfreezes `ReserveVault` or to redirect a recipient-blacklisted claim to a clean `to` address.
    - **Why This Stops Bank Runs & Blacklist DoS:** Every redeemer receives the exact same proportional slice of healthy + stressed/frozen collateral (`reserve_i * bnusdIn / totalSupply`), healthy assets exit cleanly without reverting on frozen tokens, and remaining `BNUSD` holders retain an identical or slightly improved (due to floor rounding) backing per token.

### 4.5 Asaan Samajh / Hinglish Walkthrough

- **Kya Problem Hai?**
  1. Agar collateral 6-decimal ya fee-on-transfer token ho, toh math mein `10^12` guna galti ya vault balance chori ho sakta hai.
  2. Agar koi stablecoin `$0.90` par depeg ho jaye ya issuer `ReserveVault` ko blacklist kar de, toh log saste token se `$1` `BNUSD` mint kar lenge ya saara accha `USDC` redeem karke kharab/frozen token vault mein chhod denge (bank run / DoS).
- **Protocol Kaise Bachata Hai?**
  - **Precision, Fees & Token Quirks:** `MintRedeem.sol` `1..18` decimals ko normalize karta hai, `mint()` par `netCollateralIn` seedha `ReserveVault` mein aur `feeCollateral` seedha `feeTreasury` ko alag-alag `balAfter - balBefore` check ke saath bhejta hai, `MIN_AMOUNT = 1e15` enforce karta hai, aur har output **protocol ke favor mein neeche round (floor)** karta hai taaki 1-wei dust drain na ho sake. `ReentrancyGuardTransient` (`EIP-1153`) aur `SafeERC20` har call ko protect karte hain.
  - **Depeg & Blacklist Circuit Breaker:** Agar kisi collateral ka price `[$0.995, $1.005]` se bahar gaya toh uska **mint turant ruk jata hai**. Aur agar price `[$0.98, $1.02]` se bahar gaya, liquid vault value `BNUSD.totalSupply()` se kam hui, ya kisi collateral par `ReserveVault` issuer-blacklisted ho jaye, toh `isBasketModeActive()` turant `true` ho jata hai taaki koi healthy `USDC`/`FDUSD` akela drain na kar sake. `redeemBasket()` har user ko sabhi collaterals ka barabar pro-rata hissa (`reserve_i * bnusdIn / totalSupply`) deta hai: healthy assets turant transfer hote hain aur frozen hissa `frozenClaims` mein alag safe rakha jata hai (`claimFrozenCollateral` se baad mein clean address par nikaalne ke liye).
- **Verification Check:**
  `mint()` aur `redeem()` ke baad `totalVerifiedCollateralValue18() >= BNUSD.totalSupply()` hamesha pass hona chahiye; stress ya vault-freeze mode mein `redeemBasket()` healthy reserves transfer karke frozen hissa `frozenClaims` mein safely earmark karta hai.

---

## 5. `OracleRouter.sol` — Dual-Oracle & BSC Heartbeat Specification

### 5.1 Normative Architectural Specification

`OracleRouter.sol` aggregates a **primary Chainlink AggregatorV3 feed** and a **secondary decentralized oracle (Pyth Network price feed on BSC, or audited secondary feed — NEVER a flash-loan-manipulable DEX spot price)**, normalizing all outputs to `18` decimals (`1e18 = $1.00`).

```solidity
// ARCHITECTURAL SPECIFICATION ONLY — NOT DEPLOYABLE CODE
interface IOracleRouter {
    struct FeedConfig {
        address chainlinkFeed;      // AggregatorV3Interface (Mainnet proxy or Testnet MockV3Aggregator)
        bytes32 pythPriceId;        // Pyth Network price feed ID on BSC
        address pythContract;       // Pyth EVM contract address
        uint32 maxStaleness;        // Per-feed staleness bound in seconds (CRITICAL: NOT hardcoded 3600s!)
        uint16 maxDeviationBps;     // Max cross-oracle divergence (default: 30 bps = 0.30%)
        uint8 chainlinkDecimals;    // Expected 8 decimals on Chainlink USD feeds
        bool configured;
    }

    error FeedNotConfigured(address collateral);
    error StalePrimaryOracle(address collateral, uint256 updatedAt, uint256 maxStaleness);
    error StaleSecondaryOracle(address collateral, uint256 publishTime, uint256 maxStaleness);
    error InvalidOraclePrice(address collateral, int256 rawPrice);
    error IncompleteOracleRound(address collateral, uint80 roundId, uint80 answeredInRound);
    error OracleDeviationExceeded(address collateral, uint256 primary18, uint256 secondary18, uint256 diffBps);

    event FeedConfigured(address indexed collateral, address chainlinkFeed, bytes32 pythPriceId, uint32 maxStaleness);

    // --- Canonical Price Query (Exact Signature per PROJECT.md) ---
    function getSafePrice(address collateral)
        external
        view
        returns (uint256 price18, bool isHealthy, bool isDepegged);

    // --- Timelocked Configuration (48h TimelockGovernance) ---
    function setFeedConfig(address collateral, FeedConfig calldata cfg) external;
}
```

### 5.2 Per-Feed `maxStaleness` & Verified BSC Oracle Realities

| Network | Collateral / Pair | Chainlink Feed Address | Decimals | Deviation Threshold | Heartbeat | Canonical `maxStaleness` |
|---|---|---|---|---|---|---|
| **BSC Mainnet (`56`)** | `USDT / USD` | `0xB97Ad0E74fa7d920791E90258A6E2085088b4320` | `8` | `0.1%` | `86400s` (24 hours) | **`86700s`** (24h + 5m grace) |
| **BSC Mainnet (`56`)** | `USDC / USD` | `0x51597f405303C4377E36123cBc172b13269EA163` | `8` | Per Chainlink proxy config (unverified in survey) | `900s` (15 minutes) | **`1200s`** (15m + 5m grace) |
| **BSC Chapel Testnet (`97`)** | `USDT / USD` & `USDC / USD` | **`MockV3Aggregator`** (Chainlink hosts NO official USDT/USDC feeds on BSC Testnet `97`) | `8` | Simulated | Simulated | Same `AggregatorV3Interface` ABI (`86700s` / `1200s`) |

- **Why Hardcoding `1h` (`3600s`) Breaks BSC USDT:**
  Chainlink's BSC Mainnet `USDT/USD` proxy (`0xB97Ad0E74fa7d920791E90258A6E2085088b4320`) only pushes an on-chain update when USDT deviates by `>= 0.1%` OR when its `86400s` (24-hour) heartbeat expires. During calm markets when USDT sits at `$0.9998`–`$1.0002`, `block.timestamp - updatedAt` routinely reaches `4h–23h`. A hardcoded `3600s` staleness check would falsely brick USDT mint/redeem almost every day! Configuring `maxStaleness` **per feed** (`86700s` for USDT, `1200s` for USDC) solves this completely.
- **Validation Rules inside `getSafePrice(collateral)`:**
  1. **Chainlink Primary Checks:** `answer > 0`, `updatedAt > 0`, `updatedAt <= block.timestamp`, `block.timestamp - updatedAt <= cfg.maxStaleness`, and `answeredInRound >= roundId`. Normalize 8-decimal `answer` to 18 decimals: `primary18 = uint256(answer) * 10**(18 - cfg.chainlinkDecimals)`.
  2. **Pyth / Secondary Cross-Check:** Read normalized `secondary18`, check secondary staleness (`<= cfg.maxStaleness`), `secondary18 > 0`, and cross-oracle divergence:
     $$\frac{|\text{primary18} - \text{secondary18}|}{\max(\text{primary18}, \text{secondary18})} \times 10000 \;\le\; \text{maxDeviationBps}\; (30\text{ bps} = 0.30\%)$$
  3. **Conservative Output & Depeg Flag:**
     - `price18 = min(primary18, secondary18)` (or conservative bound depending on direction, with `price18` strictly within `30 bps` of both oracles).
     - If any primary/secondary staleness, `roundId`, zero/negative, or `> 30 bps` check fails: `getSafePrice` returns `isHealthy = false` (never panicking view calls on `blocknexa.network` PoR; `MintRedeem` reverts `mint()`/`redeem()` cleanly and falls back to `redeemBasket()` if prolonged).
     - `isDepegged = (price18 < 0.995e18 || price18 > 1.005e18)`.
- **Zero-Code-Change Phase 1 → Phase 2 Switchover:**
  Because `MockV3Aggregator` on BSC Chapel Testnet (`97`) implements the identical `AggregatorV3Interface` (`decimals()`, `latestRoundData()`) as Chainlink Mainnet proxies, `OracleRouter.sol` requires **zero bytecode changes** when deploying to BSC Mainnet (`56`)—only the `FeedConfig` addresses differ.

### 5.3 Asaan Samajh / Hinglish Walkthrough

- **Kya Problem Hai?**
  1. Agar sirf ek oracle ya DEX pool spot price use karein, toh flash-loan attack se price manipulate ho sakta hai.
  2. Agar sabhi feeds par hardcoded `1 hour` (`3600s`) staleness check laga dein, toh BSC `USDT/USD` feed (`86400s` = 24h heartbeat) har roz bina kisi galti ke fail ho jayega!
  3. BSC Testnet (`97`) par Chainlink ke official USDT/USDC feeds nahi hain.
- **Protocol Kaise Kaam Karta Hai?**
  `OracleRouter.sol` Chainlink aur Pyth dono ko check karta hai aur dono ke beech max `30 bps` (`0.3%`) difference allow karta hai. Har token ka `maxStaleness` alag set hota hai — USDT ke liye **`86700s`** aur USDC ke liye **`1200s`**. Testnet `97` par `MockV3Aggregator` bilkul mainnet Chainlink interface ke saath chalta hai taaki Phase 2 mein code badalna na pade.
- **Verification Check:**
  `getSafePrice(USDT)` `8` decimals ko `18` decimals mein normalize karta hai aur `86700s` staleness + `<= 30 bps` Pyth deviation check karta hai.

---

## 6. `RelayerForwarder.sol` & `0 BNB` Gasless UX (MetaMask & Trust Wallet)

### 6.1 Verified BSC Collateral Realities & Why `0 BNB` Requires Two Paths

| Token on BSC Mainnet (`56`) | Contract Address | Decimals | Native `EIP-2612` `permit()`? | Issuer Blacklist Risk? |
|---|---|---|---|---|
| **Binance-Peg USDT** (`BSC-USD`) | `0x55d398326f99059fF775485246999027B3197955` | `18` (NOT 6) | **NO** | **Yes** |
| **Binance-Peg USDC** | `0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d` | `18` (NOT 6) | **NO** | **Yes** |
| **FDUSD** (Diversified Future Collateral) | `0xc5f0f7b66764F6ec8C8Dff7BA683102295E16409` | `18` | **YES** | **Yes** (First Digital) |
| **BNUSD** (`BNUSD.sol`) | Protocol Deployment | `18` | **YES** (`ERC20Permit`) + `ERC2771Context` | **No** (Immutable neutral BEP-20) |

- **Why `Permit2` Alone Fails at `0 BNB` for USDT/USDC:**
  Canonical `Permit2` (`0x000000000022D473030F116dDEE9F6B43aC78BA3`) is deployed on BSC and supports gasless off-chain signatures *only after* the user has granted `Permit2` an initial on-chain `ERC20.approve(Permit2, type(uint256).max)`. Because Binance-Peg USDT and USDC lack native `EIP-2612` `permit()`, a fresh MetaMask or Trust Wallet user holding `100 USDT` and **`0 BNB`** cannot submit that initial `approve()` transaction on-chain!

### 6.2 Two-Tier `0 BNB` Gasless Architecture (`EIP-7702` + `EntryPoint v0.7` & `EIP-2612` + `EIP-2771`)

`RelayerForwarder.sol` combines two standards-based gasless rails covering **100% of MetaMask and Trust Wallet users**:

1. **Path A — `0 BNB` USDT / USDC → BNUSD Minting (BSC Pascal `EIP-7702` + `ERC-4337 EntryPoint v0.7`):**
   - Since the **Pascal hardfork (March 2025)**, BNB Smart Chain supports **`EIP-7702` (`BEP-441`)** alongside **`ERC-4337 EntryPoint v0.7`** (`0x0000000071727De22E5E9d8BAf0edAc6f37da032`).
   - **How it works for `0 BNB` USDT/USDC users:** The user's MetaMask/Trust Wallet EOA signs an `EIP-7702` delegation authorization temporarily delegating to an audited minimal batch executor, plus an `ERC-4337` `PackedUserOperation` that atomically batches:
     1. `USDT.approve(address(MintRedeem), amountIn)`
     2. `MintRedeem.mint(USDT, amountIn, minBnusdOut, user)`
     3. Optional gas-reimbursement transfer of a bounded BNUSD/collateral fee (`<= maxRelayerFee`) to the BlockNexa Verifying Paymaster (or subsidized onboarding quota).
   - The `EntryPoint v0.7` Paymaster pays the `BNB` gas upfront and executes the batch in **one atomic transaction** — zero `BNB` ever required in the user's wallet.
   - **Legacy Wallet Fallback (Pre-`EIP-7702` Wallet Builds):** If a user's older MetaMask/Trust Wallet version does not expose `EIP-7702` signing yet:
     - For `FDUSD` (and any `EIP-2612` collateral): use single-click `MintRedeem.mintWithPermit()` via `RelayerForwarder` (`0 BNB`).
     - For legacy `USDT`/`USDC` at `0 BNB`: either (i) route through `blocknexa.in` micro-gas sponsor (one-time `~0.0002 BNB` dust grant strictly scoped to KYC/rate-limited users to execute `approve(Permit2)` once, after which all future swaps use `Permit2` gaslessly), or (ii) use `blocknexa.in` fiat-to-BNUSD direct ramp.

2. **Path B — 100% Universal `0 BNB` BNUSD Redemptions, Transfers & `P2PEscrow` Locks (`EIP-2612` + `EIP-2771`):**
   - Because `BNUSD.sol` natively implements **`ERC20Permit` (`EIP-2612`)** AND **`ERC2771Context` (`EIP-2771`)**, **every** `BNUSD` outflow works with `0 BNB` on **all** MetaMask & Trust Wallet versions (no `EIP-7702` required):
     - User signs an `EIP-2612` permit(s) + `ERC2771Forwarder.ForwardRequestData` (`EIP-712`) off-chain.
     - `RelayerForwarder.sol` verifies signature, `nonces[from]`, `deadline`, `block.chainid`, and target selector, then forwards to `MintRedeem.redeemWithPermit(...)` / `MintRedeem.redeemBasketWithPermit(...)` / `MintRedeem.redeem(...)` or `P2PEscrow.createOrder(...)`.

### 6.3 Relayer Anti-Griefing Specification

```solidity
// ARCHITECTURAL SPECIFICATION ONLY — NOT DEPLOYABLE CODE
interface IRelayerForwarder /* is ERC2771Forwarder */ {
    struct FeePolicy {
        address gasToken;          // BNUSD or whitelisted collateral
        uint256 maxFee;            // User-signed hard cap inside EIP-712 request
        uint256 deadline;          // Strict expiry timestamp
    }

    struct PermitParams {
        bool usePermit;
        uint256 value;             // >= feePolicy.maxFee
        uint256 deadline;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    error SelectorNotAllowed(address target, bytes4 selector);
    error RateLimitExceeded(address signer, uint256 windowRemaining);
    error FeeExceedsUserMax(uint256 actualFee, uint256 maxFee);

    event RelayedCallExecuted(address indexed signer, address indexed target, bytes4 indexed selector, uint256 gasUsed, uint256 feeCharged);

    function allowedSelectors(address target, bytes4 selector) external view returns (bool);
    function nonces(address owner) external view returns (uint256);
    function executeWithFee(
        bytes calldata forwardRequest,
        FeePolicy calldata feePolicy,
        PermitParams calldata feePermit,
        bytes calldata feeSignature
    ) external;
}
```

- **Fee-Pull & Sequential `EIP-2612` Nonce Rules:**
  - **Permit-Enabled Fee Tokens (`BNUSD`, `FDUSD`):** If `IERC20(feePolicy.gasToken).allowance(signer, address(this)) < actualFee` and `feePermit.usePermit == true`, `executeWithFee()` executes `try IERC20Permit(feePolicy.gasToken).permit(signer, address(this), feePermit.value, feePermit.deadline, feePermit.v, feePermit.r, feePermit.s) {} catch {}` before calling `safeTransferFrom(signer, feeRecipient, actualFee)` (`actualFee <= feePolicy.maxFee`).
  - **Non-Permit Fee Tokens (`USDT`, `USDC`) at `0 BNB`:** Reimbursement runs inside the atomic `EIP-7702` + `EntryPoint v0.7` Paymaster batch (Path A above), never requiring an external pre-approval transaction.
  - **Sequential `BNUSD` Nonces (`k` and `k+1`) for Combined `executeWithFee` + `redeemWithPermit` / `redeemBasketWithPermit`:** When a `0 BNB` user pays the relayer fee in `BNUSD` **and** invokes `MintRedeem.redeemWithPermit(...)` or `MintRedeem.redeemBasketWithPermit(...)` in one relayed transaction, `BNUSD` requires **two separate `EIP-2612` permits** signed against consecutive `BNUSD.nonces(signer)` values because `BNUSD` nonces increment strictly sequentially:
    1. `feePermit` authorizes `spender = address(RelayerForwarder)` (`value >= feePolicy.maxFee`) using **`BNUSD` nonce `k`** (consumed first inside `executeWithFee`).
    2. `redeemWithPermit` / `redeemBasketWithPermit` authorizes `spender = address(MintRedeem)` (`value = bnusdIn`) using **`BNUSD` nonce `k + 1`** (consumed second inside `MintRedeem`).
    *(If sufficient prior allowance already exists for either spender, its allowance pre-check skips `permit()` cleanly.)*

- **Mandatory Relayer Anti-Griefing Rules:**
  1. **Pre-Broadcast `eth_call` Simulation:** The off-chain relayer MUST simulate every meta-tx and `UserOperation` against the latest finalized/head BSC block via `eth_call` before spending `BNB` gas; reverting or zero-balance requests are dropped off-chain at zero cost.
  2. **Strict Target & Selector Allowlist:** `RelayerForwarder.sol` sponsors calls **only** to allowlisted protocol targets and selectors (`MintRedeem.mint`, `MintRedeem.mintWithPermit`, `MintRedeem.redeem`, `MintRedeem.redeemWithPermit`, `MintRedeem.redeemBasket`, `MintRedeem.redeemBasketWithPermit`, `MintRedeem.claimFrozenCollateral`, `BNUSD.permit`, `P2PEscrow` user transitions). Arbitrary external contract calls are rejected.
  3. **EIP-712 Replay & Fee Binding:** Every request binds `block.chainid`, `address(this)`, `nonces[signer]`, `deadline`, `gasToken`, and `maxFee` inside the user's `EIP-712` typed signature.
  4. **Per-Address & Global Rate Limits:** Relayer enforces per-address per-minute quotas (`e.g., 5 tx/min`) and a global daily `BNB` gas budget circuit breaker to bound free-tier onboarding DoS.

### 6.4 Asaan Samajh / Hinglish Walkthrough

- **Kya Problem Hai?**
  BSC par `USDT` (`0x55d398...`) aur `USDC` (`0x8AC76a...`) `18` decimals ke hain aur unke paas `permit()` function **nahi** hai. Isliye agar naye user ke MetaMask ya Trust Wallet mein `0 BNB` hai, toh woh `Permit2` ko pehli `approve()` transaction bhi nahi bhej sakta!
- **Protocol Kaise Solve Karta Hai?**
  - **USDT/USDC → BNUSD Mint (`0 BNB`):** BSC ke Pascal hardfork ke **`EIP-7702`** + **`EntryPoint v0.7` Paymaster** se user ek hi off-chain signature mein `approve + mint` atomically batch kar sakta hai aur gas Paymaster bharta hai. Agar wallet purana hai, toh `FDUSD` (`permit()` supported) `mintWithPermit()` se seedha gasless mint hota hai, ya `blocknexa.in` micro-gas sponsor / direct ramp help karta hai.
  - **BNUSD Redeem & Escrow (`0 BNB` Universal):** `BNUSD.sol` mein native **`EIP-2612` (`permit`) + `EIP-2771`** hai — isliye kisi bhi MetaMask ya Trust Wallet user ko `BNUSD` redeem karne (`redeemWithPermit` / `redeemBasketWithPermit`), frozen claim nikaalne (`claimFrozenCollateral`), transfer karne, ya `P2PEscrow` mein lock karne ke liye **kabhi BNB ki zaroorat nahi padti**. Agar ek hi call mein relayer fee bhi `BNUSD` se pay karni ho, toh user sequential nonces par do permits sign karta hai (`nonce k` `RelayerForwarder` ke `feePermit` ke liye aur `nonce k+1` `MintRedeem` ke liye).
  - **Relayer Safety:** Har request pehle `eth_call` se simulate hoti hai, sirf allowlisted functions chalte hain, aur `nonces + deadline + maxFee` EIP-712 mein lock rehte hain.

---

## 7. Dual-Portal Integration (`blocknexa.in` & `blocknexa.network`)

### 7.1 `blocknexa.in` — Compatibility with 9 Existing Backend Financial Controls

`blocknexa.in` acts as an unprivileged regulated INR ramp that acquires/delivers `BNUSD` exclusively via collateralized `MintRedeem.sol` calls or `P2PEscrow.sol` settlement — **never** holding `BNUSD.mint()` or `ReserveVault.release()` admin keys. Its 9 existing backend security controls map cleanly to on-chain execution:

| # | Existing `blocknexa.in` Control | On-Chain Stablecoin / P2P Integration |
|---|---|---|
| **1** | **Server-Side Session Auth** | Binds verified PMLA KYC/PAN identity to user's BSC wallet (`EIP-4361` / `EIP-712` wallet-link signature) and verified UPI VPA. |
| **2** | **Server-Side Amount / Balance Validation** | Validates INR limits, Sec 194S `1% TDS`, and live on-chain `MintRedeem` / `OracleRouter` / `ReserveVault` state before quoting. |
| **3** | **Multi-Key `HMAC-SHA256` Order Auth** | Signs internal ramp/payout orders with rotatable `key_id` HMACs (paired with `ML-DSA-87` in Module 03) before relayer dispatch. |
| **4** | **Cryptographically Chained Financial Ledger** | Appends every fiat receipt, TDS entry, and `MintRedeem` / `P2PEscrow` `txHash` into an immutable hash-chained ledger. |
| **5** | **Atomic Balance Deductions** | Executes serializable DB balance debits (`SELECT ... FOR UPDATE`) before triggering on-chain `MintRedeem` / payout calls. |
| **6** | **Duplicate-Transaction Prevention** | Enforces DB unique idempotency keys (`orderId`, `utrHash`) mirrored by on-chain `nonces[user]` and `P2PEscrow.usedUtrNullifiers`. |
| **7** | **Withdrawal Payout Locking** | Distributed advisory/row lock prevents concurrent workers from double-submitting `MintRedeem.redeem()` or INR payouts. |
| **8** | **Blockchain Payout Reconciliation** | Finality-aware BSC log reconciliation verifies `Minted`, `Redeemed`, `BasketRedeemed`, and `Transfer` receipts against ledger rows. |
| **9** | **Auto-Disable Payouts on Tamper Detection** | Any 1-wei/1-paise ledger or PoR discrepancy trips `PAYOUTS_HALTED = true` on `blocknexa.in` immediately; `ReserveVault` stays untouched. |

### 7.2 `blocknexa.network` — Permissionless Static/IPFS dApp & Live Proof-of-Reserves (PoR) Portal

`blocknexa.network` is deployed as a **stateless static bundle** (replicated across CDN + **IPFS CID + ENS** with Subresource Integrity `SRI`) that connects directly to user-selectable BSC JSON-RPC endpoints:

- **Live Proof-of-Reserves Telemetry (100% On-Chain, Zero Backend Trust):**
  1. Reads `BNUSD.totalSupply()`, `MintRedeem.totalVerifiedCollateralValue18()`, and `MintRedeem.totalLiquidCollateralValue18()`.
  2. Displays **`MintRedeem.solvencyRatioBps()`** (`10000 bps = 100.00%`), **`MintRedeem.liquidSolvencyRatioBps()`**, and `MintRedeem.isBasketModeActive()`.
  3. Iterates `ReserveVault.trackedCollaterals()` to show per-collateral `accountingReserve[token]`, `ReserveVault.totalFrozenClaims(token)`, `excessDonation(token)`, USD price (`OracleRouter.getSafePrice(token)`), staleness age (`block.timestamp - updatedAt`), and `capBps` utilization.
  4. **Real-Time Blacklist / Freeze Distinction (`USDT` / `USDC` / `FDUSD`):** Calls `ReserveVault.isVaultBlacklisted(token)` (checking `isBlackListed` / `isBlacklisted` / `paused` on underlying BEP-20 collateral contracts) and `MintRedeem.isCollateralFrozen(token)` to distinguish **Liquid Unfrozen Reserves** from **Issuer-Frozen Reserves** transparently.
- **Direct Permissionless Execution:** Every user can invoke `mint()`, `redeem()`, `redeemBasket()`, `claimFrozenCollateral()`, and `P2PEscrow` directly from `blocknexa.network` (or any block explorer) even if `blocknexa.in` is completely offline.

### 7.3 Asaan Samajh / Hinglish Walkthrough

- **Dono Portals Kaise Saath Kaam Karte Hain?**
  - **`blocknexa.in`** ek regulated INR ramp hai jahan KYC, `1% TDS`, aur **9 existing backend security controls** (atomic debit, multi-key HMAC, chained ledger, payout locking, tamper auto-halt) chalte hain — lekin server hack hone par bhi woh `ReserveVault` nahi chhoo sakta.
  - **`blocknexa.network`** ek pure Web3 + Proof-of-Reserves dashboard hai jo IPFS/ENS par bhi chal sakta hai. Ye seedha BSC RPC se `BNUSD.totalSupply()`, har collateral ka `accountingReserve[token]`, `totalFrozenClaims(token)`, `solvencyRatioBps()`, `liquidSolvencyRatioBps()`, oracle health, aur USDT/USDC ka live `isBlacklisted` status dikhata hai — taaki koi bhi user khud verify aur redeem kar sake.
- **Verification Check:**
  `blocknexa.in` keys hold zero `BNUSD.mint()` or `ReserveVault.release()` privileges, while `blocknexa.network` reads `BNUSD.totalSupply()`, `MintRedeem.solvencyRatioBps()`, `MintRedeem.totalLiquidCollateralValue18()`, and `ReserveVault.isVaultBlacklisted(token)` directly from BSC RPC.
