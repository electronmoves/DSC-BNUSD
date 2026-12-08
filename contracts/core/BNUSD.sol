// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Context} from "@openzeppelin/contracts/utils/Context.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import {ERC2771Context} from "@openzeppelin/contracts/metatx/ERC2771Context.sol";

/**
 * @title BNUSD
 * @notice Strictly non-custodial, immutable BEP-20 stablecoin starting at 0 supply.
 *         Zero founder minting, zero blacklist/freeze backdoors, zero tax-withholding hooks.
 *         Only the active MintRedeem engine can mint (strictly backed 1:1 by ReserveVault).
 *         Engine migration requires TimelockGovernance + mandatory 7-day public opt-out delay.
 */
contract BNUSD is ERC20, ERC20Burnable, ERC20Permit, ERC2771Context {
    uint256 public constant MIN_MIGRATION_DELAY = 7 days;

    address public immutable timelock;
    address public mintRedeem;
    address public pendingMintRedeem;
    uint256 public mintRedeemEffectiveAt;

    error OnlyMintRedeem(address caller);
    error OnlyTimelock(address caller);
    error ZeroAddress();
    error AlreadyInitialized();
    error NoPendingMigration();
    error MigrationDelayNotElapsed(uint256 effectiveAt);

    event MintRedeemInitialized(address indexed mintRedeem);
    event MintRedeemMigrationScheduled(address indexed nextMintRedeem, uint256 effectiveAt);
    event MintRedeemMigrationExecuted(address indexed previousMintRedeem, address indexed newMintRedeem);
    event MintRedeemMigrationCancelled(address indexed cancelledMintRedeem);

    modifier onlyMintRedeem() {
        if (msg.sender != mintRedeem) revert OnlyMintRedeem(msg.sender);
        _;
    }

    modifier onlyTimelock() {
        if (msg.sender != timelock) revert OnlyTimelock(msg.sender);
        _;
    }

    constructor(
        address timelock_,
        address trustedForwarder_
    ) ERC20("BlockNexa USD", "BNUSD") ERC20Permit("BlockNexa USD") ERC2771Context(trustedForwarder_) {
        if (timelock_ == address(0)) revert ZeroAddress();
        timelock = timelock_;
        // Initial supply is strictly 0.
    }

    /**
     * @notice One-time binding to the initial MintRedeem engine during deployment.
     */
    function initializeMintRedeem(address initialMintRedeem) external onlyTimelock {
        if (mintRedeem != address(0)) revert AlreadyInitialized();
        if (initialMintRedeem == address(0)) revert ZeroAddress();
        mintRedeem = initialMintRedeem;
        emit MintRedeemInitialized(initialMintRedeem);
    }

    /**
     * @notice Mints BNUSD strictly when called by the active MintRedeem contract.
     */
    function mint(address to, uint256 amount) external onlyMintRedeem {
        _mint(to, amount);
    }

    /**
     * @notice Schedules a MintRedeem engine replacement with a mandatory 7-day public exit window.
     */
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

    function cancelMintRedeemMigration() external onlyTimelock {
        if (pendingMintRedeem == address(0)) revert NoPendingMigration();
        address cancelled = pendingMintRedeem;
        pendingMintRedeem = address(0);
        mintRedeemEffectiveAt = 0;
        emit MintRedeemMigrationCancelled(cancelled);
    }

    // --- ERC2771Context Overrides ---

    function _msgSender() internal view override(Context, ERC2771Context) returns (address) {
        return ERC2771Context._msgSender();
    }

    function _msgData() internal view override(Context, ERC2771Context) returns (bytes calldata) {
        return ERC2771Context._msgData();
    }

    function _contextSuffixLength() internal view override(Context, ERC2771Context) returns (uint256) {
        return ERC2771Context._contextSuffixLength();
    }
}
