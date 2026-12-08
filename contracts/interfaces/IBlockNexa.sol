// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface AggregatorV3Interface {
    function decimals() external view returns (uint8);
    function latestRoundData()
        external
        view
        returns (
            uint80 roundId,
            int256 answer,
            uint256 startedAt,
            uint256 updatedAt,
            uint80 answeredInRound
        );
}

interface IBNUSD {
    function totalSupply() external view returns (uint256);
    function balanceOf(address account) external view returns (uint256);
    function mint(address to, uint256 amount) external;
    function burnFrom(address account, uint256 amount) external;
    function permit(
        address owner,
        address spender,
        uint256 value,
        uint256 deadline,
        uint8 v,
        bytes32 r,
        bytes32 s
    ) external;
    function allowance(address owner, address spender) external view returns (uint256);
    function nonces(address owner) external view returns (uint256);
}

interface IReserveVault {
    function accountingReserve(address token) external view returns (uint256);
    function effectiveReserve(address token) external view returns (uint256);
    function isProtectedCollateral(address token) external view returns (bool);
    function frozenClaims(address user, address token) external view returns (uint256);
    function totalFrozenClaims(address token) external view returns (uint256);
    function registerCollateral(address token) external;
    function recordDeposit(address token, uint256 amount) external;
    function release(address token, address recipient, uint256 amount) external;
    function releaseOrEarmark(
        address token,
        address recipient,
        uint256 amount
    ) external returns (uint256 transferred, uint256 earmarked);
    function releaseFrozenClaim(address token, address user, address cleanTo) external returns (uint256);
    function isVaultBlacklisted(address token) external view returns (bool);
    function excessDonation(address token) external view returns (uint256);
}

interface IOracleRouter {
    function getSafePrice(address collateral)
        external
        view
        returns (uint256 price18, bool isHealthy, bool isDepegged);
}

enum ProofPaymentStatus {
    NONE,
    SUCCESS_COMPLETED,
    PENDING_DEEMED,
    FAILED_REVERSED
}

struct VerifiedPaymentClaim {
    bytes32 utrHash;
    bytes32 receiverVpaHash;
    uint256 amountInrPaise;
    uint64 txTimestamp;
    uint64 memoOrderId;
    ProofPaymentStatus status;
}

interface IZkTlsVerifier {
    function verifyPaymentProof(
        bytes calldata proof
    ) external view returns (bool valid, VerifiedPaymentClaim memory claim);
}

interface IArbitratorRegistry {
    function totalActiveSlashableStake() external view returns (uint256);
    function openDispute(
        uint256 orderId,
        address buyer,
        address seller,
        uint256 orderValueBnusd,
        bytes32 evidenceHash
    ) external returns (uint256 disputeId);
    function getDisputeOutcome(
        uint256 disputeId
    ) external view returns (bool finalized, bool buyerWins);
}

interface IPQVerifier {
    function verifyPQSignature(
        bytes32 digest,
        bytes calldata signature,
        bytes calldata publicKey
    ) external view returns (bool);
}
