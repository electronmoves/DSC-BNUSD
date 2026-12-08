// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {ERC2771Context} from "@openzeppelin/contracts/metatx/ERC2771Context.sol";
import {
    IArbitratorRegistry,
    IZkTlsVerifier,
    ProofPaymentStatus,
    VerifiedPaymentClaim
} from "../interfaces/IBlockNexa.sol";

/**
 * @title P2PEscrow
 * @notice Strictly non-custodial, 0-buyer-deposit (non-MAD) 10-state P2P BNUSD <-> INR (UPI) escrow.
 *         - Zero KYC gates, zero tax-withholding hooks, zero founder video review or clawback.
 *         - Defeats Flaw 1 (Free-Wallet Ransom): T_pay = 15m + T_reclaim_grace = 5m, max 1 active
 *           order per buyer wallet, and 1h -> 24h -> 7d exponential cooldowns on unpaid expiry.
 *         - Defeats Late-Click Race & BSC Outages: _trackChainLiveness() block-rate gated
 *           (dt > 180 && dt / db > 5 && block.timestamp >= postOutageGraceEnd) + 30m grace window.
 *         - Defeats UTR Replay: Dual nullifiers (usedUtrGlobal + usedUtrNullifiers) + shortOrderId.
 *         - Order-pinned IZkTlsVerifier prevents mid-trade verifier swaps.
 */
contract P2PEscrow is ReentrancyGuardTransient, ERC2771Context {
    using SafeERC20 for IERC20;

    enum OrderState {
        OPEN,
        LOCKED,
        PAID_PENDING_VERIFY,
        HOLD_BANK_SETTLEMENT,
        DISPUTED,
        SETTLED,
        EXPIRED_REFUNDED,
        CANCELLED,
        RESOLVED_TO_BUYER,
        RESOLVED_TO_SELLER
    }

    struct EscrowOrder {
        uint256 orderId;
        uint64 shortOrderId;
        address seller;
        address buyer;
        address buyerRecipient;
        uint256 amountBnusd;
        uint256 amountInrPaise;
        bytes32 sellerVpaHash;
        address pinnedZkTlsVerifier;
        OrderState state;
        uint64 createdAt;
        uint64 lockedAt;
        uint64 paymentDeadline;
        uint64 sellerReclaimAt;
        uint64 paidMarkedAt;
        uint64 confirmDeadline;
        uint64 bankHoldDeadline;
        bytes32 utrHash;
        uint256 disputeId;
    }

    uint64 public constant T_PAY = 15 minutes;
    uint64 public constant T_RECLAIM_GRACE = 5 minutes;
    uint64 public constant T_VERIFY = 30 minutes;
    uint64 public constant T_BANK_HOLD_DEFAULT = 24 hours;
    uint64 public constant T_BANK_HOLD_MAX = 120 hours;
    uint64 public constant POST_OUTAGE_GRACE_WINDOW = 30 minutes;

    IERC20 public immutable bnusd;
    address public immutable timelock;
    address public pauseGuardian;
    address public defaultZkTlsVerifier;
    IArbitratorRegistry public arbitratorRegistry;

    uint256 public nextOrderId = 1;
    uint256 public maxOrderValueBnusd;
    uint64 public bankHoldDuration = T_BANK_HOLD_DEFAULT;
    bool public newEscrowPaused;

    // Chain liveness outage tracker
    uint64 public lastBlockTime;
    uint64 public lastBlockNumber;
    uint64 public postOutageGraceEnd;

    mapping(uint256 => EscrowOrder) public orders;
    mapping(address => uint256) public activeBuyerOrderCount;
    mapping(address => uint64) public buyerCooldownUntil;
    mapping(address => uint8) public buyerExpiryStrikes;

    // Dual global UTR replay protection
    mapping(bytes32 => bool) public usedUtrGlobal;
    mapping(bytes32 => bool) public usedUtrNullifiers;

    error OnlyTimelock(address caller);
    error OnlyPauseGuardian(address caller);
    error ZeroAddress();
    error NewEscrowIsPaused();
    error InvalidAmount();
    error OrderExceedsMaxValue(uint256 amount, uint256 maxAllowed);
    error StakeCoverageInsufficient(uint256 maxOrder, uint256 activeStake);
    error InvalidState(OrderState current, OrderState expected);
    error UnauthorizedCaller(address caller);
    error BuyerHasActiveOrder(address buyer);
    error BuyerInCooldown(uint64 until);
    error SellerCannotBuyOwnOrder();
    error DeadlineNotReached(uint64 deadline);
    error PostOutageGraceActive(uint64 graceEnd);
    error InvalidUtrHash();
    error UtrAlreadyUsed(bytes32 utrHash);
    error InvalidZkTlsProof();
    error InvalidBankHoldDuration();
    error DisputeNotFinalized();

    event OrderCreated(
        uint256 indexed orderId,
        uint64 shortOrderId,
        address indexed seller,
        uint256 amountBnusd,
        uint256 amountInrPaise,
        bytes32 sellerVpaHash,
        address pinnedZkTlsVerifier
    );
    event OrderCancelled(uint256 indexed orderId, address indexed seller);
    event OrderLocked(
        uint256 indexed orderId,
        address indexed buyer,
        address indexed buyerRecipient,
        uint64 paymentDeadline,
        uint64 sellerReclaimAt
    );
    event OrderMarkedPaid(uint256 indexed orderId, bytes32 indexed utrHash, uint64 confirmDeadline);
    event OrderBankPending(uint256 indexed orderId, uint64 bankHoldDeadline);
    event OrderSettled(uint256 indexed orderId, address indexed buyerRecipient, bytes32 indexed utrHash, bool viaZkTls);
    event OrderExpiredRefunded(uint256 indexed orderId, address indexed seller, uint64 buyerCooldownUntil);
    event OrderDisputed(uint256 indexed orderId, uint256 indexed disputeId, bytes32 evidenceHash);
    event OrderResolved(uint256 indexed orderId, OrderState resolution, address indexed payoutRecipient);
    event OutageGraceActivated(uint64 postOutageGraceEnd);
    event NewEscrowPausedSet(bool paused);
    event DefaultZkTlsVerifierUpdated(address indexed newVerifier);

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
        address timelock_,
        address pauseGuardian_,
        address defaultZkTlsVerifier_,
        address arbitratorRegistry_,
        address trustedForwarder_,
        uint256 initialMaxOrderValueBnusd_
    ) ERC2771Context(trustedForwarder_) {
        if (
            bnusd_ == address(0) ||
            timelock_ == address(0) ||
            pauseGuardian_ == address(0) ||
            defaultZkTlsVerifier_ == address(0) ||
            arbitratorRegistry_ == address(0)
        ) revert ZeroAddress();

        bnusd = IERC20(bnusd_);
        timelock = timelock_;
        pauseGuardian = pauseGuardian_;
        defaultZkTlsVerifier = defaultZkTlsVerifier_;
        arbitratorRegistry = IArbitratorRegistry(arbitratorRegistry_);
        maxOrderValueBnusd = initialMaxOrderValueBnusd_;

        lastBlockTime = uint64(block.timestamp);
        lastBlockNumber = uint64(block.number);
    }

    // --- Governance / Pause Controls ---

    /// @notice PauseGuardian can pause ONLY new orders; active escrows always remain settleable.
    function pauseNewEscrow() external onlyPauseGuardian {
        newEscrowPaused = true;
        emit NewEscrowPausedSet(true);
    }

    function unpauseNewEscrow() external onlyTimelock {
        newEscrowPaused = false;
        emit NewEscrowPausedSet(false);
    }

    function setDefaultZkTlsVerifier(address newVerifier) external onlyTimelock {
        if (newVerifier == address(0)) revert ZeroAddress();
        defaultZkTlsVerifier = newVerifier;
        emit DefaultZkTlsVerifierUpdated(newVerifier);
    }

    function setMaxOrderValueBnusd(uint256 newMax) external onlyTimelock {
        if (newMax == 0) revert InvalidAmount();
        maxOrderValueBnusd = newMax;
    }

    function setBankHoldDuration(uint64 newDuration) external onlyTimelock {
        if (newDuration < 1 hours || newDuration > T_BANK_HOLD_MAX) revert InvalidBankHoldDuration();
        bankHoldDuration = newDuration;
    }

    // --- Core 10-State Escrow Lifecycle ---

    /**
     * @notice Seller locks BNUSD directly into non-custodial escrow.
     *         Pins defaultZkTlsVerifier immutably into this order.
     */
    function createOrder(
        uint256 amountBnusd,
        uint256 amountInrPaise,
        bytes32 sellerVpaHash
    ) external nonReentrant returns (uint256 orderId) {
        _trackChainLiveness();
        if (newEscrowPaused) revert NewEscrowIsPaused();
        if (amountBnusd == 0 || amountInrPaise == 0 || sellerVpaHash == bytes32(0)) revert InvalidAmount();
        if (amountBnusd > maxOrderValueBnusd) {
            revert OrderExceedsMaxValue(amountBnusd, maxOrderValueBnusd);
        }

        uint256 activeStake = arbitratorRegistry.totalActiveSlashableStake();
        if (activeStake > 0 && amountBnusd >= activeStake) {
            revert StakeCoverageInsufficient(amountBnusd, activeStake);
        }

        address seller = _msgSender();
        orderId = nextOrderId++;
        uint64 shortId = uint64(uint256(keccak256(abi.encodePacked(block.chainid, address(this), orderId))) % 1_000_000_000);

        bnusd.safeTransferFrom(seller, address(this), amountBnusd);

        orders[orderId] = EscrowOrder({
            orderId: orderId,
            shortOrderId: shortId,
            seller: seller,
            buyer: address(0),
            buyerRecipient: address(0),
            amountBnusd: amountBnusd,
            amountInrPaise: amountInrPaise,
            sellerVpaHash: sellerVpaHash,
            pinnedZkTlsVerifier: defaultZkTlsVerifier,
            state: OrderState.OPEN,
            createdAt: uint64(block.timestamp),
            lockedAt: 0,
            paymentDeadline: 0,
            sellerReclaimAt: 0,
            paidMarkedAt: 0,
            confirmDeadline: 0,
            bankHoldDeadline: 0,
            utrHash: bytes32(0),
            disputeId: 0
        });

        emit OrderCreated(
            orderId,
            shortId,
            seller,
            amountBnusd,
            amountInrPaise,
            sellerVpaHash,
            defaultZkTlsVerifier
        );
    }

    /**
     * @notice Seller cancels an OPEN (unlocked) order and recovers BNUSD immediately.
     */
    function cancelOrder(uint256 orderId) external nonReentrant {
        _trackChainLiveness();
        EscrowOrder storage o = orders[orderId];
        if (o.state != OrderState.OPEN) revert InvalidState(o.state, OrderState.OPEN);
        address caller = _msgSender();
        if (caller != o.seller) revert UnauthorizedCaller(caller);

        o.state = OrderState.CANCELLED;
        bnusd.safeTransfer(o.seller, o.amountBnusd);
        emit OrderCancelled(orderId, o.seller);
    }

    /**
     * @notice 0-crypto Buyer locks an OPEN order with ZERO deposit required (non-MAD).
     *         Enforces 1 active order per wallet + exponential cooldown check.
     */
    function lockOrder(uint256 orderId, address buyerRecipient) external nonReentrant {
        _trackChainLiveness();
        if (newEscrowPaused) revert NewEscrowIsPaused();
        EscrowOrder storage o = orders[orderId];
        if (o.state != OrderState.OPEN) revert InvalidState(o.state, OrderState.OPEN);

        address buyer = _msgSender();
        if (buyer == o.seller) revert SellerCannotBuyOwnOrder();
        if (buyerRecipient == address(0)) buyerRecipient = buyer;
        if (activeBuyerOrderCount[buyer] != 0) revert BuyerHasActiveOrder(buyer);
        if (block.timestamp < buyerCooldownUntil[buyer]) revert BuyerInCooldown(buyerCooldownUntil[buyer]);

        uint64 nowTs = uint64(block.timestamp);
        o.buyer = buyer;
        o.buyerRecipient = buyerRecipient;
        o.state = OrderState.LOCKED;
        o.lockedAt = nowTs;
        o.paymentDeadline = nowTs + T_PAY;
        o.sellerReclaimAt = nowTs + T_PAY + T_RECLAIM_GRACE;

        activeBuyerOrderCount[buyer] = 1;

        emit OrderLocked(orderId, buyer, buyerRecipient, o.paymentDeadline, o.sellerReclaimAt);
    }

    /**
     * @notice Buyer commits 12-digit UPI UTR hash after paying INR.
     *         Once called, Seller can NO LONGER call reclaimExpired().
     */
    function markPaid(uint256 orderId, bytes32 utrHash) external nonReentrant {
        _trackChainLiveness();
        EscrowOrder storage o = orders[orderId];
        if (o.state != OrderState.LOCKED) revert InvalidState(o.state, OrderState.LOCKED);
        address caller = _msgSender();
        if (caller != o.buyer) revert UnauthorizedCaller(caller);
        if (utrHash == bytes32(0)) revert InvalidUtrHash();

        bytes32 nullifier = _utrNullifier(utrHash, o.sellerVpaHash, o.amountInrPaise);
        if (usedUtrGlobal[utrHash] || usedUtrNullifiers[nullifier]) revert UtrAlreadyUsed(utrHash);

        uint64 nowTs = uint64(block.timestamp);
        o.state = OrderState.PAID_PENDING_VERIFY;
        o.utrHash = utrHash;
        o.paidMarkedAt = nowTs;
        o.confirmDeadline = nowTs + T_VERIFY;

        emit OrderMarkedPaid(orderId, utrHash, o.confirmDeadline);
    }

    /**
     * @notice Cooperative fast-path: Seller confirms INR receipt and releases BNUSD to Buyer.
     */
    function sellerRelease(uint256 orderId) external nonReentrant {
        _trackChainLiveness();
        EscrowOrder storage o = orders[orderId];
        if (
            o.state != OrderState.LOCKED &&
            o.state != OrderState.PAID_PENDING_VERIFY &&
            o.state != OrderState.HOLD_BANK_SETTLEMENT
        ) revert InvalidState(o.state, OrderState.PAID_PENDING_VERIFY);

        address caller = _msgSender();
        if (caller != o.seller) revert UnauthorizedCaller(caller);

        if (o.utrHash != bytes32(0)) {
            _consumeUtr(o.utrHash, o.sellerVpaHash, o.amountInrPaise);
        }

        _settleToBuyer(o, false);
    }

    /**
     * @notice Permissionless trustless settlement using order-pinned IZkTlsVerifier.
     *         Solves Seller Walk-Away without any human middleman.
     */
    function settleWithZkTls(uint256 orderId, bytes calldata zkTlsProof) external nonReentrant {
        _trackChainLiveness();
        EscrowOrder storage o = orders[orderId];
        if (
            o.state != OrderState.LOCKED &&
            o.state != OrderState.PAID_PENDING_VERIFY &&
            o.state != OrderState.HOLD_BANK_SETTLEMENT
        ) revert InvalidState(o.state, OrderState.PAID_PENDING_VERIFY);

        (bool valid, VerifiedPaymentClaim memory claim) = IZkTlsVerifier(o.pinnedZkTlsVerifier)
            .verifyPaymentProof(zkTlsProof);

        if (
            !valid ||
            claim.status != ProofPaymentStatus.SUCCESS_COMPLETED ||
            claim.amountInrPaise != o.amountInrPaise ||
            claim.receiverVpaHash != o.sellerVpaHash ||
            claim.memoOrderId != o.shortOrderId ||
            claim.txTimestamp < o.lockedAt ||
            claim.txTimestamp > o.sellerReclaimAt ||
            claim.utrHash == bytes32(0)
        ) revert InvalidZkTlsProof();

        _consumeUtr(claim.utrHash, o.sellerVpaHash, o.amountInrPaise);
        o.utrHash = claim.utrHash;
        _settleToBuyer(o, true);
    }

    /**
     * @notice Routes a PENDING / DEEMED UPI proof into HOLD_BANK_SETTLEMENT (24h..120h)
     *         so BNUSD is never released prematurely before bank finality.
     */
    function reportBankPending(uint256 orderId, bytes calldata zkTlsProof) external nonReentrant {
        _trackChainLiveness();
        EscrowOrder storage o = orders[orderId];
        if (o.state != OrderState.PAID_PENDING_VERIFY) {
            revert InvalidState(o.state, OrderState.PAID_PENDING_VERIFY);
        }

        (bool valid, VerifiedPaymentClaim memory claim) = IZkTlsVerifier(o.pinnedZkTlsVerifier)
            .verifyPaymentProof(zkTlsProof);

        if (
            !valid ||
            claim.status != ProofPaymentStatus.PENDING_DEEMED ||
            claim.receiverVpaHash != o.sellerVpaHash ||
            claim.memoOrderId != o.shortOrderId
        ) revert InvalidZkTlsProof();

        o.state = OrderState.HOLD_BANK_SETTLEMENT;
        o.bankHoldDeadline = uint64(block.timestamp) + bankHoldDuration;
        emit OrderBankPending(orderId, o.bankHoldDeadline);
    }

    /**
     * @notice Deterministically refunds Seller if a held PENDING UPI transaction reverses.
     */
    function refundReversedUpi(uint256 orderId, bytes calldata reversalProof) external nonReentrant {
        _trackChainLiveness();
        EscrowOrder storage o = orders[orderId];
        if (o.state != OrderState.HOLD_BANK_SETTLEMENT) {
            revert InvalidState(o.state, OrderState.HOLD_BANK_SETTLEMENT);
        }

        (bool valid, VerifiedPaymentClaim memory claim) = IZkTlsVerifier(o.pinnedZkTlsVerifier)
            .verifyPaymentProof(reversalProof);

        if (
            !valid ||
            claim.status != ProofPaymentStatus.FAILED_REVERSED ||
            claim.receiverVpaHash != o.sellerVpaHash ||
            claim.memoOrderId != o.shortOrderId
        ) revert InvalidZkTlsProof();

        o.state = OrderState.EXPIRED_REFUNDED;
        if (activeBuyerOrderCount[o.buyer] > 0) activeBuyerOrderCount[o.buyer] -= 1;
        bnusd.safeTransfer(o.seller, o.amountBnusd);
        emit OrderExpiredRefunded(orderId, o.seller, buyerCooldownUntil[o.buyer]);
    }

    /**
     * @notice Permissionless reclaim for unpaid LOCKED orders after T_pay + T_reclaim_grace (20m).
     *         Applies exponential cooldowns (1h -> 24h -> 7d) to Buyer.
     *         If _trackChainLiveness() detects a new BSC stall in this call, persists grace window
     *         and returns early without reverting (preventing outage-triggered unfair reclaims).
     */
    function reclaimExpired(uint256 orderId) external nonReentrant {
        bool newlyActivated = _trackChainLiveness();
        if (newlyActivated) {
            return;
        }

        EscrowOrder storage o = orders[orderId];
        if (o.state != OrderState.LOCKED) revert InvalidState(o.state, OrderState.LOCKED);
        if (block.timestamp < o.sellerReclaimAt) revert DeadlineNotReached(o.sellerReclaimAt);
        if (block.timestamp < postOutageGraceEnd) revert PostOutageGraceActive(postOutageGraceEnd);

        o.state = OrderState.EXPIRED_REFUNDED;
        if (activeBuyerOrderCount[o.buyer] > 0) activeBuyerOrderCount[o.buyer] -= 1;

        uint8 strikes = buyerExpiryStrikes[o.buyer];
        uint64 cooldown = strikes == 0 ? 1 hours : (strikes == 1 ? 24 hours : 7 days);
        if (strikes < 255) buyerExpiryStrikes[o.buyer] = strikes + 1;
        buyerCooldownUntil[o.buyer] = uint64(block.timestamp) + cooldown;

        bnusd.safeTransfer(o.seller, o.amountBnusd);
        emit OrderExpiredRefunded(orderId, o.seller, buyerCooldownUntil[o.buyer]);
    }

    /**
     * @notice Escalates an unconfirmed PAID_PENDING_VERIFY or timed-out HOLD_BANK_SETTLEMENT
     *         order to the blind commit-reveal ArbitratorRegistry (zero founder review).
     */
    function escalateDispute(uint256 orderId, bytes32 evidenceHash) external nonReentrant returns (uint256 disputeId) {
        _trackChainLiveness();
        EscrowOrder storage o = orders[orderId];
        address caller = _msgSender();
        if (caller != o.buyer && caller != o.seller) revert UnauthorizedCaller(caller);

        if (o.state == OrderState.PAID_PENDING_VERIFY) {
            if (block.timestamp < o.confirmDeadline) revert DeadlineNotReached(o.confirmDeadline);
        } else if (o.state == OrderState.HOLD_BANK_SETTLEMENT) {
            if (block.timestamp < o.bankHoldDeadline) revert DeadlineNotReached(o.bankHoldDeadline);
        } else {
            revert InvalidState(o.state, OrderState.PAID_PENDING_VERIFY);
        }

        o.state = OrderState.DISPUTED;
        disputeId = arbitratorRegistry.openDispute(
            orderId,
            o.buyer,
            o.seller,
            o.amountBnusd,
            evidenceHash
        );
        o.disputeId = disputeId;
        emit OrderDisputed(orderId, disputeId, evidenceHash);
    }

    /**
     * @notice Permissionless settlement once ArbitratorRegistry finalizes a dispute.
     *         Bounded strictly to Buyer OR Seller; if UTR was concurrently consumed elsewhere,
     *         deterministically routes to RESOLVED_TO_SELLER so funds never strand.
     */
    function claimDisputePayout(uint256 orderId) external nonReentrant {
        _trackChainLiveness();
        EscrowOrder storage o = orders[orderId];
        if (o.state != OrderState.DISPUTED) revert InvalidState(o.state, OrderState.DISPUTED);

        (bool finalized, bool buyerWins) = arbitratorRegistry.getDisputeOutcome(o.disputeId);
        if (!finalized) revert DisputeNotFinalized();

        if (activeBuyerOrderCount[o.buyer] > 0) activeBuyerOrderCount[o.buyer] -= 1;

        if (buyerWins && o.utrHash != bytes32(0)) {
            bytes32 nullifier = _utrNullifier(o.utrHash, o.sellerVpaHash, o.amountInrPaise);
            if (!usedUtrGlobal[o.utrHash] && !usedUtrNullifiers[nullifier]) {
                usedUtrGlobal[o.utrHash] = true;
                usedUtrNullifiers[nullifier] = true;
                o.state = OrderState.RESOLVED_TO_BUYER;
                bnusd.safeTransfer(o.buyerRecipient, o.amountBnusd);
                emit OrderResolved(orderId, OrderState.RESOLVED_TO_BUYER, o.buyerRecipient);
                return;
            }
        }

        // Fallback to seller if seller won OR UTR was concurrently consumed
        o.state = OrderState.RESOLVED_TO_SELLER;
        bnusd.safeTransfer(o.seller, o.amountBnusd);
        emit OrderResolved(orderId, OrderState.RESOLVED_TO_SELLER, o.seller);
    }

    // --- Internal Helpers ---

    /**
     * @dev Block-rate gated BSC outage detector:
     *      dt > 180 && (dt / db) > 5 && block.timestamp >= postOutageGraceEnd.
     *      Healthy low-traffic periods have dt / db <= 5 and never self-DoS reclaimExpired().
     */
    function _trackChainLiveness() internal returns (bool newlyActivated) {
        uint64 nowTs = uint64(block.timestamp);
        uint64 nowBlk = uint64(block.number);

        uint64 dt = nowTs > lastBlockTime ? nowTs - lastBlockTime : 0;
        uint64 db = nowBlk > lastBlockNumber ? nowBlk - lastBlockNumber : 1;
        if (db == 0) db = 1;

        if (dt > 180 && (dt / db) > 5 && nowTs >= postOutageGraceEnd) {
            postOutageGraceEnd = nowTs + POST_OUTAGE_GRACE_WINDOW;
            newlyActivated = true;
            emit OutageGraceActivated(postOutageGraceEnd);
        }

        lastBlockTime = nowTs;
        lastBlockNumber = nowBlk;
    }

    function _utrNullifier(
        bytes32 utrHash,
        bytes32 sellerVpaHash,
        uint256 amountInrPaise
    ) internal pure returns (bytes32) {
        return keccak256(abi.encode(utrHash, sellerVpaHash, amountInrPaise));
    }

    function _consumeUtr(bytes32 utrHash, bytes32 sellerVpaHash, uint256 amountInrPaise) internal {
        bytes32 nullifier = _utrNullifier(utrHash, sellerVpaHash, amountInrPaise);
        if (usedUtrGlobal[utrHash] || usedUtrNullifiers[nullifier]) revert UtrAlreadyUsed(utrHash);
        usedUtrGlobal[utrHash] = true;
        usedUtrNullifiers[nullifier] = true;
    }

    function _settleToBuyer(EscrowOrder storage o, bool viaZkTls) internal {
        o.state = OrderState.SETTLED;
        if (activeBuyerOrderCount[o.buyer] > 0) activeBuyerOrderCount[o.buyer] -= 1;
        buyerExpiryStrikes[o.buyer] = 0;
        bnusd.safeTransfer(o.buyerRecipient, o.amountBnusd);
        emit OrderSettled(o.orderId, o.buyerRecipient, o.utrHash, viaZkTls);
    }
}
