// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin/contracts/utils/math/Math.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {ERC2771Context} from "@openzeppelin/contracts/metatx/ERC2771Context.sol";
import {IBNUSD, IOracleRouter, IReserveVault} from "../interfaces/IBlockNexa.sol";

/**
 * @title MintRedeem
 * @notice Permissionless, strictly non-custodial 1:1 multi-collateral mint & redeem engine for BNUSD.
 *         - Enforces Core Invariant: totalVerifiedCollateralValue18() >= BNUSD.totalSupply().
 *         - Decimal normalization (1..18), balAfter - balBefore fee-on-transfer guard, MIN_AMOUNT = 1e15.
 *         - Directional rounding: Floor on user outputs, Ceil on protocol fees.
 *         - Auto-switches to pro-rata redeemBasket() if any active collateral exits [0.98e18, 1.02e18],
 *           becomes oracle-unhealthy, or is blacklisted by its issuer.
 *         - PauseGuardian can ONLY pause mint(); redeem() and redeemBasket() are NEVER pausable.
 */
contract MintRedeem is ReentrancyGuardTransient, ERC2771Context {
    using SafeERC20 for IERC20;

    uint256 public constant MIN_AMOUNT = 1e15; // 0.001 BNUSD dust floor
    uint256 public constant BASKET_PEG_MIN = 0.98e18;
    uint256 public constant BASKET_PEG_MAX = 1.02e18;
    uint256 public constant BPS_DENOM = 10_000;
    uint256 public constant MAX_FEE_BPS = 100; // Hard cap 1.00%

    struct CollateralConfig {
        bool enabled;
        uint8 decimals;
        uint16 capBps; // Max share of total vault value in bps (e.g., 6000 = 60%, 10000 during bootstrap)
        bool frozenLatched;
    }

    IBNUSD public immutable bnusd;
    IReserveVault public immutable vault;
    IOracleRouter public oracleRouter;
    address public immutable timelock;
    address public pauseGuardian;
    address public feeTreasury;

    uint16 public mintFeeBps;
    uint16 public redeemFeeBps;
    bool public mintPaused;

    address[] public collateralList;
    mapping(address => CollateralConfig) public collaterals;
    mapping(bytes32 => bool) public processedOrderIds;

    error OnlyTimelock(address caller);
    error OnlyPauseGuardian(address caller);
    error ZeroAddress();
    error MintIsPaused();
    error CollateralNotEnabled(address token);
    error InvalidDecimals(uint8 dec);
    error InvalidFeeBps(uint16 feeBps);
    error InvalidCapBps(uint16 capBps);
    error AmountBelowMinimum(uint256 amount, uint256 minimum);
    error FeeOnTransferNotSupported(uint256 expected, uint256 actual);
    error OracleUnhealthy(address token);
    error CollateralDepeggedForMint(address token, uint256 price18);
    error CollateralFrozen(address token);
    error CollateralCapExceeded(address token);
    error BasketModeActive();
    error OrderAlreadyProcessed(bytes32 orderId);
    error SolvencyInvariantViolated(uint256 collateralVal18, uint256 supply);
    error ZeroOutput();

    event CollateralAdded(address indexed token, uint8 decimals, uint16 capBps);
    event CollateralCapUpdated(address indexed token, uint16 capBps);
    event CollateralFreezeSynced(address indexed token, bool frozen);
    event MintPausedSet(bool paused);
    event FeesUpdated(uint16 mintFeeBps, uint16 redeemFeeBps);
    event Minted(
        address indexed payer,
        address indexed recipient,
        address indexed collateral,
        uint256 netCollateralIn,
        uint256 feeCollateral,
        uint256 bnusdOut,
        bytes32 orderId
    );
    event Redeemed(
        address indexed user,
        address indexed recipient,
        address indexed collateral,
        uint256 bnusdIn,
        uint256 netCollateralOut,
        uint256 feeCollateral
    );
    event BasketRedeemed(address indexed user, address indexed recipient, uint256 bnusdIn);

    modifier onlyTimelock() {
        if (msg.sender != timelock) revert OnlyTimelock(msg.sender);
        _;
    }

    modifier onlyPauseGuardian() {
        if (msg.sender != pauseGuardian) revert OnlyPauseGuardian(msg.sender);
        _;
    }

    constructor(
        address bnusd_,
        address vault_,
        address oracleRouter_,
        address timelock_,
        address pauseGuardian_,
        address feeTreasury_,
        address trustedForwarder_
    ) ERC2771Context(trustedForwarder_) {
        if (
            bnusd_ == address(0) ||
            vault_ == address(0) ||
            oracleRouter_ == address(0) ||
            timelock_ == address(0) ||
            pauseGuardian_ == address(0) ||
            feeTreasury_ == address(0)
        ) revert ZeroAddress();

        bnusd = IBNUSD(bnusd_);
        vault = IReserveVault(vault_);
        oracleRouter = IOracleRouter(oracleRouter_);
        timelock = timelock_;
        pauseGuardian = pauseGuardian_;
        feeTreasury = feeTreasury_;
    }

    // --- Governance & Guarded Controls ---

    function addCollateral(address token, uint16 capBps) external onlyTimelock {
        if (token == address(0)) revert ZeroAddress();
        if (capBps == 0 || capBps > BPS_DENOM) revert InvalidCapBps(capBps);
        uint8 dec = IERC20Metadata(token).decimals();
        if (dec < 1 || dec > 18) revert InvalidDecimals(dec);

        if (!collaterals[token].enabled) {
            collateralList.push(token);
        }
        collaterals[token] = CollateralConfig({
            enabled: true,
            decimals: dec,
            capBps: capBps,
            frozenLatched: false
        });
        vault.registerCollateral(token);
        emit CollateralAdded(token, dec, capBps);
    }

    function setCollateralCap(address token, uint16 capBps) external onlyTimelock {
        if (!collaterals[token].enabled) revert CollateralNotEnabled(token);
        if (capBps == 0 || capBps > BPS_DENOM) revert InvalidCapBps(capBps);
        collaterals[token].capBps = capBps;
        emit CollateralCapUpdated(token, capBps);
    }

    function setFees(uint16 newMintFeeBps, uint16 newRedeemFeeBps) external onlyTimelock {
        if (newMintFeeBps > MAX_FEE_BPS) revert InvalidFeeBps(newMintFeeBps);
        if (newRedeemFeeBps > MAX_FEE_BPS) revert InvalidFeeBps(newRedeemFeeBps);
        mintFeeBps = newMintFeeBps;
        redeemFeeBps = newRedeemFeeBps;
        emit FeesUpdated(newMintFeeBps, newRedeemFeeBps);
    }

    /// @notice PauseGuardian can ONLY pause mint(); never redeem() or redeemBasket().
    function pauseMint() external onlyPauseGuardian {
        mintPaused = true;
        emit MintPausedSet(true);
    }

    /// @notice Only TimelockGovernance can unpause mint().
    function unpauseMint() external onlyTimelock {
        mintPaused = false;
        emit MintPausedSet(false);
    }

    /// @notice Permissionless sync of issuer-blacklist status on any registered collateral.
    function syncCollateralFreeze(address token) public returns (bool frozen) {
        if (!collaterals[token].enabled) revert CollateralNotEnabled(token);
        frozen = vault.isVaultBlacklisted(token);
        collaterals[token].frozenLatched = frozen;
        emit CollateralFreezeSynced(token, frozen);
    }

    // --- Core Minting ---

    function mint(address collateral, uint256 collateralAmountIn) external nonReentrant returns (uint256) {
        return _mintInternal(_msgSender(), _msgSender(), collateral, collateralAmountIn, bytes32(0));
    }

    /**
     * @notice Direct-to-wallet minting with optional replay-proof orderId.
     */
    function mintTo(
        address collateral,
        uint256 collateralAmountIn,
        address recipient,
        bytes32 orderId
    ) external nonReentrant returns (uint256) {
        if (recipient == address(0)) revert ZeroAddress();
        if (orderId != bytes32(0)) {
            if (processedOrderIds[orderId]) revert OrderAlreadyProcessed(orderId);
            processedOrderIds[orderId] = true;
        }
        return _mintInternal(_msgSender(), recipient, collateral, collateralAmountIn, orderId);
    }

    function _mintInternal(
        address payer,
        address recipient,
        address collateral,
        uint256 amountIn,
        bytes32 orderId
    ) internal returns (uint256 bnusdOut) {
        if (mintPaused) revert MintIsPaused();
        CollateralConfig memory cfg = collaterals[collateral];
        if (!cfg.enabled) revert CollateralNotEnabled(collateral);
        if (cfg.frozenLatched || vault.isVaultBlacklisted(collateral)) revert CollateralFrozen(collateral);

        (uint256 price18, bool isHealthy, bool isDepegged) = oracleRouter.getSafePrice(collateral);
        if (!isHealthy) revert OracleUnhealthy(collateral);
        if (isDepegged) revert CollateralDepeggedForMint(collateral, price18);

        uint256 scale = 10 ** (18 - cfg.decimals);
        uint256 amount18 = amountIn * scale;
        if (amount18 < MIN_AMOUNT) revert AmountBelowMinimum(amount18, MIN_AMOUNT);

        // Ceil rounding on fee favors vault solvency
        uint256 feeCollateral = Math.mulDiv(amountIn, mintFeeBps, BPS_DENOM, Math.Rounding.Ceil);
        uint256 netCollateralIn = amountIn - feeCollateral;

        // Exact balance-delta check around transfers (rejects fee-on-transfer tokens)
        if (feeCollateral > 0) {
            uint256 feeBalBefore = IERC20(collateral).balanceOf(feeTreasury);
            IERC20(collateral).safeTransferFrom(payer, feeTreasury, feeCollateral);
            uint256 feeReceived = IERC20(collateral).balanceOf(feeTreasury) - feeBalBefore;
            if (feeReceived != feeCollateral) revert FeeOnTransferNotSupported(feeCollateral, feeReceived);
        }

        uint256 vaultBalBefore = IERC20(collateral).balanceOf(address(vault));
        IERC20(collateral).safeTransferFrom(payer, address(vault), netCollateralIn);
        uint256 vaultReceived = IERC20(collateral).balanceOf(address(vault)) - vaultBalBefore;
        if (vaultReceived != netCollateralIn) revert FeeOnTransferNotSupported(netCollateralIn, vaultReceived);

        vault.recordDeposit(collateral, netCollateralIn);

        // Conservative pricing: min(1e18, price18), rounded DOWN (Floor) on user output
        uint256 effectivePrice = price18 < 1e18 ? price18 : 1e18;
        bnusdOut = Math.mulDiv(netCollateralIn * scale, effectivePrice, 1e18, Math.Rounding.Floor);
        if (bnusdOut < MIN_AMOUNT) revert AmountBelowMinimum(bnusdOut, MIN_AMOUNT);

        // Enforce per-collateral concentration cap when >1 collateral has reserves
        _checkCollateralCap(collateral, cfg.capBps);

        bnusd.mint(recipient, bnusdOut);

        // Post-condition solvency invariant check
        uint256 totalVal = totalLiquidCollateralValue18();
        uint256 supply = bnusd.totalSupply();
        if (totalVal < supply) revert SolvencyInvariantViolated(totalVal, supply);

        emit Minted(payer, recipient, collateral, netCollateralIn, feeCollateral, bnusdOut, orderId);
    }

    // --- Core Single-Asset & Basket Redemptions (NEVER Pausable) ---

    function redeem(
        address collateral,
        uint256 bnusdIn,
        address recipient
    ) external nonReentrant returns (uint256) {
        return _redeemInternal(_msgSender(), collateral, bnusdIn, recipient);
    }

    function redeemWithPermit(
        address collateral,
        uint256 bnusdIn,
        address recipient,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant returns (uint256) {
        address user = _msgSender();
        _tryPermit(user, bnusdIn, deadline, v, r, s);
        return _redeemInternal(user, collateral, bnusdIn, recipient);
    }

    function _redeemInternal(
        address user,
        address collateral,
        uint256 bnusdIn,
        address recipient
    ) internal returns (uint256 netCollateralOut) {
        if (recipient == address(0)) revert ZeroAddress();
        if (bnusdIn < MIN_AMOUNT) revert AmountBelowMinimum(bnusdIn, MIN_AMOUNT);
        if (isBasketModeActive()) revert BasketModeActive();

        CollateralConfig memory cfg = collaterals[collateral];
        if (!cfg.enabled) revert CollateralNotEnabled(collateral);

        (uint256 price18, bool isHealthy,) = oracleRouter.getSafePrice(collateral);
        if (!isHealthy) revert OracleUnhealthy(collateral);

        uint256 scale = 10 ** (18 - cfg.decimals);
        // Conservative redeem price: max(1e18, price18), rounded DOWN (Floor)
        uint256 effectivePrice = price18 > 1e18 ? price18 : 1e18;
        uint256 grossOut18 = Math.mulDiv(bnusdIn, 1e18, effectivePrice, Math.Rounding.Floor);
        uint256 grossCollateralOut = grossOut18 / scale;

        uint256 feeCollateral = Math.mulDiv(grossCollateralOut, redeemFeeBps, BPS_DENOM, Math.Rounding.Ceil);
        netCollateralOut = grossCollateralOut - feeCollateral;
        if (netCollateralOut == 0) revert ZeroOutput();

        bnusd.burnFrom(user, bnusdIn);

        if (feeCollateral > 0) {
            vault.release(collateral, feeTreasury, feeCollateral);
        }
        vault.release(collateral, recipient, netCollateralOut);

        emit Redeemed(user, recipient, collateral, bnusdIn, netCollateralOut, feeCollateral);
    }

    /**
     * @notice Pro-rata exit across all vaulted collaterals. Always open (even during depegs,
     *         oracle outages, or issuer blacklists via ReserveVault.releaseOrEarmark).
     */
    function redeemBasket(uint256 bnusdIn, address recipient) external nonReentrant {
        _redeemBasketInternal(_msgSender(), bnusdIn, recipient);
    }

    function redeemBasketWithPermit(
        uint256 bnusdIn,
        address recipient,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external nonReentrant {
        address user = _msgSender();
        _tryPermit(user, bnusdIn, deadline, v, r, s);
        _redeemBasketInternal(user, bnusdIn, recipient);
    }

    function _redeemBasketInternal(address user, uint256 bnusdIn, address recipient) internal {
        if (recipient == address(0)) revert ZeroAddress();
        if (bnusdIn < MIN_AMOUNT) revert AmountBelowMinimum(bnusdIn, MIN_AMOUNT);

        uint256 supplyBeforeBurn = bnusd.totalSupply();
        bnusd.burnFrom(user, bnusdIn);

        uint256 len = collateralList.length;
        for (uint256 i = 0; i < len; i++) {
            address token = collateralList[i];
            uint256 res = vault.accountingReserve(token);
            if (res == 0) continue;

            uint256 grossOut = Math.mulDiv(res, bnusdIn, supplyBeforeBurn, Math.Rounding.Floor);
            if (grossOut == 0) continue;

            uint256 fee = Math.mulDiv(grossOut, redeemFeeBps, BPS_DENOM, Math.Rounding.Ceil);
            uint256 netOut = grossOut - fee;
            if (fee > 0) {
                vault.releaseOrEarmark(token, feeTreasury, fee);
            }
            if (netOut > 0) {
                vault.releaseOrEarmark(token, recipient, netOut);
            }
        }

        emit BasketRedeemed(user, recipient, bnusdIn);
    }

    /**
     * @notice Claims previously earmarked frozen collateral to a clean wallet address.
     */
    function claimFrozenCollateral(address token, address cleanTo) external nonReentrant returns (uint256) {
        return vault.releaseFrozenClaim(token, _msgSender(), cleanTo);
    }

    // --- Live On-Chain Proof-of-Reserves Views (for blocknexa.network) ---

    function totalLiquidCollateralValue18() public view returns (uint256 totalVal18) {
        uint256 len = collateralList.length;
        for (uint256 i = 0; i < len; i++) {
            address token = collateralList[i];
            uint256 res = vault.accountingReserve(token);
            if (res == 0) continue;
            if (collaterals[token].frozenLatched || vault.isVaultBlacklisted(token)) continue;

            (uint256 price18, bool isHealthy,) = oracleRouter.getSafePrice(token);
            if (!isHealthy) continue;

            uint256 scale = 10 ** (18 - collaterals[token].decimals);
            totalVal18 += Math.mulDiv(res * scale, price18, 1e18, Math.Rounding.Floor);
        }
    }

    function isBasketModeActive() public view returns (bool) {
        uint256 supply = bnusd.totalSupply();
        if (supply == 0) return false;
        if (totalLiquidCollateralValue18() < supply) return true;

        uint256 len = collateralList.length;
        for (uint256 i = 0; i < len; i++) {
            address token = collateralList[i];
            if (vault.accountingReserve(token) == 0) continue;
            if (collaterals[token].frozenLatched || vault.isVaultBlacklisted(token)) return true;

            (uint256 price18, bool isHealthy,) = oracleRouter.getSafePrice(token);
            if (!isHealthy || price18 < BASKET_PEG_MIN || price18 > BASKET_PEG_MAX) {
                return true;
            }
        }
        return false;
    }

    function solvencyRatioBps() external view returns (uint256) {
        uint256 supply = bnusd.totalSupply();
        if (supply == 0) return BPS_DENOM;
        return Math.mulDiv(totalLiquidCollateralValue18(), BPS_DENOM, supply, Math.Rounding.Floor);
    }

    function getCollateralCount() external view returns (uint256) {
        return collateralList.length;
    }

    // --- Internal Helpers ---

    /// @dev Allowance pre-check + try/catch prevents mempool permit() front-running DoS.
    function _tryPermit(
        address owner,
        uint256 requiredAmount,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) internal {
        if (bnusd.allowance(owner, address(this)) < requiredAmount) {
            try bnusd.permit(owner, address(this), requiredAmount, deadline, v, r, s) {} catch {}
        }
    }

    function _checkCollateralCap(address collateral, uint16 capBps) internal view {
        if (capBps >= BPS_DENOM) return;
        uint256 totalVal = totalLiquidCollateralValue18();
        if (totalVal == 0) return;

        // Only enforce concentration cap once at least 2 collaterals hold reserves
        uint256 activeAssets;
        uint256 len = collateralList.length;
        for (uint256 i = 0; i < len; i++) {
            if (vault.accountingReserve(collateralList[i]) > 0) activeAssets++;
        }
        if (activeAssets < 2) return;

        (uint256 price18,,) = oracleRouter.getSafePrice(collateral);
        uint256 scale = 10 ** (18 - collaterals[collateral].decimals);
        uint256 assetVal = Math.mulDiv(
            vault.accountingReserve(collateral) * scale,
            price18,
            1e18,
            Math.Rounding.Floor
        );
        if ((assetVal * BPS_DENOM) > (totalVal * capBps)) {
            revert CollateralCapExceeded(collateral);
        }
    }
}
