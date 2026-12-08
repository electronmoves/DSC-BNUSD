// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AggregatorV3Interface, IOracleRouter} from "../interfaces/IBlockNexa.sol";

/**
 * @title OracleRouter
 * @notice Dual-feed fail-closed oracle router for BNUSD collaterals.
 *         - Supports per-feed maxStaleness (e.g., 86700s USDT / 1200s USDC on BSC Mainnet).
 *         - Enforces <= 30 bps (0.3%) max cross-oracle deviation when secondary feed is configured.
 *         - Soft depeg band: [0.995e18, 1.005e18] (halts new mints outside band).
 *         - Zero DEX spot pricing (flash-loan immune).
 */
contract OracleRouter is IOracleRouter {
    uint256 public constant SOFT_PEG_MIN = 0.995e18;
    uint256 public constant SOFT_PEG_MAX = 1.005e18;
    uint256 public constant MAX_DEVIATION_BPS = 30; // 0.30%
    uint256 public constant BPS_DENOM = 10_000;

    struct FeedConfig {
        address primaryFeed;
        address secondaryFeed; // Optional on testnet; Pyth/secondary Aggregator on mainnet
        uint32 maxStalenessPrimary;
        uint32 maxStalenessSecondary;
        bool configured;
    }

    address public immutable timelock;
    mapping(address => FeedConfig) public feeds;

    error OnlyTimelock(address caller);
    error ZeroAddress();
    error InvalidStaleness();

    event FeedConfigured(
        address indexed collateral,
        address primaryFeed,
        address secondaryFeed,
        uint32 maxStalenessPrimary,
        uint32 maxStalenessSecondary
    );

    modifier onlyTimelock() {
        if (msg.sender != timelock) revert OnlyTimelock(msg.sender);
        _;
    }

    constructor(address timelock_) {
        if (timelock_ == address(0)) revert ZeroAddress();
        timelock = timelock_;
    }

    function setFeedConfig(
        address collateral,
        address primaryFeed,
        address secondaryFeed,
        uint32 maxStalenessPrimary,
        uint32 maxStalenessSecondary
    ) external onlyTimelock {
        if (collateral == address(0) || primaryFeed == address(0)) revert ZeroAddress();
        if (maxStalenessPrimary == 0) revert InvalidStaleness();
        if (secondaryFeed != address(0) && maxStalenessSecondary == 0) revert InvalidStaleness();

        feeds[collateral] = FeedConfig({
            primaryFeed: primaryFeed,
            secondaryFeed: secondaryFeed,
            maxStalenessPrimary: maxStalenessPrimary,
            maxStalenessSecondary: maxStalenessSecondary,
            configured: true
        });

        emit FeedConfigured(
            collateral,
            primaryFeed,
            secondaryFeed,
            maxStalenessPrimary,
            maxStalenessSecondary
        );
    }

    function getSafePrice(
        address collateral
    ) external view override returns (uint256 price18, bool isHealthy, bool isDepegged) {
        FeedConfig memory cfg = feeds[collateral];
        if (!cfg.configured) return (0, false, true);

        (uint256 p1, bool ok1) = _readFeed18(cfg.primaryFeed, cfg.maxStalenessPrimary);
        if (!ok1) return (0, false, true);

        if (cfg.secondaryFeed != address(0)) {
            (uint256 p2, bool ok2) = _readFeed18(cfg.secondaryFeed, cfg.maxStalenessSecondary);
            if (!ok2) return (0, false, true);

            uint256 diff = p1 >= p2 ? p1 - p2 : p2 - p1;
            uint256 hi = p1 >= p2 ? p1 : p2;
            if ((diff * BPS_DENOM) > (hi * MAX_DEVIATION_BPS)) {
                return (0, false, true);
            }
            price18 = (p1 + p2) / 2;
        } else {
            price18 = p1;
        }

        isHealthy = true;
        isDepegged = (price18 < SOFT_PEG_MIN || price18 > SOFT_PEG_MAX);
    }

    function _readFeed18(
        address feed,
        uint32 maxStaleness
    ) internal view returns (uint256 price18, bool ok) {
        try AggregatorV3Interface(feed).latestRoundData() returns (
            uint80 roundId,
            int256 answer,
            uint256,
            uint256 updatedAt,
            uint80 answeredInRound
        ) {
            if (answer <= 0) return (0, false);
            if (updatedAt == 0 || updatedAt > block.timestamp) return (0, false);
            if (block.timestamp - updatedAt > maxStaleness) return (0, false);
            if (answeredInRound < roundId) return (0, false);

            uint8 dec = AggregatorV3Interface(feed).decimals();
            if (dec > 18) return (0, false);
            price18 = uint256(answer) * (10 ** (18 - dec));
            return (price18, true);
        } catch {
            return (0, false);
        }
    }
}
