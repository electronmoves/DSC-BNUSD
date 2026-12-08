// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

/**
 * @title ReserveVault
 * @notice Immutable multi-collateral vault backing BNUSD.
 *         Core guarantees:
 *           - ZERO admin withdraw(), sweep(), or seize() on protected collaterals.
 *           - isProtectedCollateral[token] latches true irrevocably upon registration.
 *           - accountingReserve[token] isolates protocol backing from unsolicited donations.
 *           - releaseOrEarmark() isolates issuer-blacklisted tokens into frozenClaims so
 *             redeemBasket() never bricks healthy collateral exits.
 *           - _safeTransferOut() enforces explicit onlySelf (M1 Advisory #1).
 */
contract ReserveVault {
    using SafeERC20 for IERC20;

    uint256 public constant MIN_MIGRATION_DELAY = 7 days;

    address public immutable timelock;
    address public mintRedeem;
    address public pendingMintRedeem;
    uint256 public mintRedeemEffectiveAt;

    mapping(address => bool) public isProtectedCollateral;
    mapping(address => uint256) public accountingReserve;
    mapping(address => mapping(address => uint256)) public frozenClaims;
    mapping(address => uint256) public totalFrozenClaims;

    error OnlyMintRedeem(address caller);
    error OnlyTimelock(address caller);
    error OnlySelf(address caller);
    error ZeroAddress();
    error AlreadyInitialized();
    error UnregisteredCollateral(address token);
    error InsufficientAccountingReserve(address token, uint256 requested, uint256 available);
    error BackingShortfall(address token, uint256 expected, uint256 actual);
    error NoFrozenClaim(address user, address token);
    error NoPendingMigration();
    error MigrationDelayNotElapsed(uint256 effectiveAt);

    event MintRedeemInitialized(address indexed mintRedeem);
    event CollateralRegistered(address indexed token);
    event CollateralDeposited(address indexed token, uint256 amount, uint256 newAccountingReserve);
    event CollateralReleased(address indexed token, address indexed recipient, uint256 amount);
    event FrozenClaimRecorded(address indexed recipient, address indexed token, uint256 amount);
    event FrozenClaimReleased(address indexed user, address indexed cleanTo, address indexed token, uint256 amount);
    event MintRedeemMigrationScheduled(address indexed nextMintRedeem, uint256 effectiveAt);
    event MintRedeemMigrationExecuted(address indexed previousMintRedeem, address indexed newMintRedeem);

    modifier onlyMintRedeem() {
        if (msg.sender != mintRedeem) revert OnlyMintRedeem(msg.sender);
        _;
    }

    modifier onlyTimelock() {
        if (msg.sender != timelock) revert OnlyTimelock(msg.sender);
        _;
    }

    /// @dev M1 Advisory #1: Prevent external callers from invoking the try/catch transfer helper directly.
    modifier onlySelf() {
        if (msg.sender != address(this)) revert OnlySelf(msg.sender);
        _;
    }

    constructor(address timelock_) {
        if (timelock_ == address(0)) revert ZeroAddress();
        timelock = timelock_;
    }

    function initializeMintRedeem(address initialMintRedeem) external onlyTimelock {
        if (mintRedeem != address(0)) revert AlreadyInitialized();
        if (initialMintRedeem == address(0)) revert ZeroAddress();
        mintRedeem = initialMintRedeem;
        emit MintRedeemInitialized(initialMintRedeem);
    }

    function registerCollateral(address token) external onlyMintRedeem {
        if (token == address(0)) revert ZeroAddress();
        if (!isProtectedCollateral[token]) {
            isProtectedCollateral[token] = true;
            emit CollateralRegistered(token);
        }
    }

    function recordDeposit(address token, uint256 amount) external onlyMintRedeem {
        if (!isProtectedCollateral[token]) revert UnregisteredCollateral(token);
        uint256 newReserve = accountingReserve[token] + amount;
        uint256 actualBal = IERC20(token).balanceOf(address(this));
        if (actualBal < newReserve + totalFrozenClaims[token]) {
            revert BackingShortfall(token, newReserve + totalFrozenClaims[token], actualBal);
        }
        accountingReserve[token] = newReserve;
        emit CollateralDeposited(token, amount, newReserve);
    }

    function release(address token, address recipient, uint256 amount) external onlyMintRedeem {
        if (!isProtectedCollateral[token]) revert UnregisteredCollateral(token);
        uint256 avail = accountingReserve[token];
        if (amount > avail) revert InsufficientAccountingReserve(token, amount, avail);
        accountingReserve[token] = avail - amount;
        IERC20(token).safeTransfer(recipient, amount);
        emit CollateralReleased(token, recipient, amount);
    }

    /**
     * @notice Non-reverting collateral exit for redeemBasket().
     *         Transfers healthy collateral immediately; if an issuer blacklisted the vault
     *         or recipient, earmarks the exact amount in frozenClaims instead of bricking redemption.
     */
    function releaseOrEarmark(
        address token,
        address recipient,
        uint256 amount
    ) external onlyMintRedeem returns (uint256 transferred, uint256 earmarked) {
        if (!isProtectedCollateral[token]) revert UnregisteredCollateral(token);
        uint256 avail = accountingReserve[token];
        if (amount > avail) revert InsufficientAccountingReserve(token, amount, avail);
        accountingReserve[token] = avail - amount;

        if (amount == 0) return (0, 0);

        try this._safeTransferOut(token, recipient, amount) {
            transferred = amount;
            emit CollateralReleased(token, recipient, amount);
        } catch {
            earmarked = amount;
            frozenClaims[recipient][token] += amount;
            totalFrozenClaims[token] += amount;
            emit FrozenClaimRecorded(recipient, token, amount);
        }
    }

    /**
     * @notice Internal-only self-call helper wrapped by try/catch in releaseOrEarmark().
     */
    function _safeTransferOut(address token, address recipient, uint256 amount) external onlySelf {
        IERC20(token).safeTransfer(recipient, amount);
    }

    /**
     * @notice Allows a user to claim previously earmarked frozen collateral to a clean address
     *         once the issuer unfreezes the vault or recipient restriction is lifted.
     */
    function releaseFrozenClaim(
        address token,
        address user,
        address cleanTo
    ) external onlyMintRedeem returns (uint256 amount) {
        if (cleanTo == address(0)) revert ZeroAddress();
        amount = frozenClaims[user][token];
        if (amount == 0) revert NoFrozenClaim(user, token);
        frozenClaims[user][token] = 0;
        totalFrozenClaims[token] -= amount;
        IERC20(token).safeTransfer(cleanTo, amount);
        emit FrozenClaimReleased(user, cleanTo, token, amount);
    }

    /**
     * @notice Best-effort static probe for common issuer blacklist/pause selectors on BEP-20 stablecoins.
     */
    function isVaultBlacklisted(address token) external view returns (bool) {
        // Check isBlackListed(address) (USDT style)
        (bool ok1, bytes memory d1) = token.staticcall(
            abi.encodeWithSignature("isBlackListed(address)", address(this))
        );
        if (ok1 && d1.length >= 32 && abi.decode(d1, (bool))) return true;

        // Check isBlacklisted(address) (USDC style)
        (bool ok2, bytes memory d2) = token.staticcall(
            abi.encodeWithSignature("isBlacklisted(address)", address(this))
        );
        if (ok2 && d2.length >= 32 && abi.decode(d2, (bool))) return true;

        // Check paused()
        (bool ok3, bytes memory d3) = token.staticcall(abi.encodeWithSignature("paused()"));
        if (ok3 && d3.length >= 32 && abi.decode(d3, (bool))) return true;

        return false;
    }

    /**
     * @notice Returns unsolicited ERC-20 tokens sent directly to the vault outside MintRedeem.
     *         Never counted toward BNUSD backing or basket shares.
     */
    function excessDonation(address token) external view returns (uint256) {
        uint256 bal = IERC20(token).balanceOf(address(this));
        uint256 accounted = accountingReserve[token] + totalFrozenClaims[token];
        return bal > accounted ? bal - accounted : 0;
    }

    function scheduleMintRedeemMigration(address nextMintRedeem) external onlyTimelock {
        if (nextMintRedeem == address(0)) revert ZeroAddress();
        pendingMintRedeem = nextMintRedeem;
        mintRedeemEffectiveAt = block.timestamp + MIN_MIGRATION_DELAY;
        emit MintRedeemMigrationScheduled(nextMintRedeem, mintRedeemEffectiveAt);
    }

    function executeMintRedeemMigration() external onlyTimelock {
        if (pendingMintRedeem == address(0)) revert NoPendingMigration();
        if (block.timestamp < mintRedeemEffectiveAt) {
            revert MigrationDelayNotElapsed(mintRedeemEffectiveAt);
        }
        address prev = mintRedeem;
        mintRedeem = pendingMintRedeem;
        pendingMintRedeem = address(0);
        mintRedeemEffectiveAt = 0;
        emit MintRedeemMigrationExecuted(prev, mintRedeem);
    }
}
