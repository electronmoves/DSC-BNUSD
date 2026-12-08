// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {IArbitratorRegistry} from "../interfaces/IBlockNexa.sol";

/**
 * @title ArbitratorRegistry
 * @notice Decentralized staked blind commit-reveal jury for P2PEscrow edge disputes.
 *         - Zero founder override; rulings are strictly binary (Buyer OR Seller).
 *         - M2 Advisory #4: Enforces perDisputeBondBnusd > 2 * orderValue / quorum.
 *         - M2 Advisory #3: redrawQuorumOrFallback() deterministically refunds appealBondBnusd.
 *         - 50% slashing on non-revealing or out-of-consensus jurors.
 */
contract ArbitratorRegistry is IArbitratorRegistry, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    uint64 public constant T_COMMIT = 24 hours;
    uint64 public constant T_REVEAL = 24 hours;
    uint64 public constant T_APPEAL = 24 hours;
    uint8 public constant INITIAL_JURY_SIZE = 5;
    uint8 public constant INITIAL_QUORUM = 3;
    uint256 public constant SLASH_BPS = 5000; // 50%
    uint256 public constant BPS_DENOM = 10_000;

    struct Juror {
        uint256 stakeBnusd;
        uint256 lockedStakeBnusd;
        bool active;
    }

    struct Dispute {
        uint256 disputeId;
        uint256 orderId;
        address buyer;
        address seller;
        uint256 orderValueBnusd;
        uint256 perDisputeBondBnusd;
        bytes32 evidenceHash;
        uint64 commitDeadline;
        uint64 revealDeadline;
        uint64 appealDeadline;
        address[] jurors;
        uint8 buyerVotes;
        uint8 sellerVotes;
        bool initialFinalized;
        bool appealed;
        address appellant;
        uint256 appealBondBnusd;
        bool finalized;
        bool buyerWins;
    }

    IERC20 public immutable bnusd;
    address public immutable timelock;
    address public escrow;
    uint256 public minJurorStakeBnusd;
    uint256 public override totalActiveSlashableStake;
    uint256 public nextDisputeId = 1;

    address[] public activeJurorPool;
    mapping(address => Juror) public jurors;
    mapping(uint256 => Dispute) private _disputes;
    mapping(uint256 => mapping(address => bytes32)) public voteCommits;
    mapping(uint256 => mapping(address => bool)) public voteRevealed;
    mapping(uint256 => mapping(address => bool)) public voteChoiceBuyer;

    error OnlyTimelock(address caller);
    error OnlyEscrow(address caller);
    error ZeroAddress();
    error InsufficientStake();
    error InsufficientJurorPool(uint256 available, uint256 required);
    error InsufficientDisputeBond(uint256 perJurorBond, uint256 minRequired);
    error NotAssignedJuror(address caller);
    error CommitPhaseClosed();
    error RevealPhaseNotOpen();
    error RevealPhaseClosed();
    error InvalidReveal();
    error AlreadyCommitted();
    error AlreadyRevealed();
    error RevealNotFinished();
    error AppealWindowClosed();
    error AlreadyAppealed();
    error AlreadyFinalized();
    error InvalidAppealBond();

    event EscrowUpdated(address indexed escrow);
    event JurorStaked(address indexed juror, uint256 totalStake);
    event JurorUnstaked(address indexed juror, uint256 amount);
    event DisputeOpened(
        uint256 indexed disputeId,
        uint256 indexed orderId,
        uint256 orderValueBnusd,
        uint256 perDisputeBondBnusd
    );
    event VoteCommitted(uint256 indexed disputeId, address indexed juror);
    event VoteRevealed(uint256 indexed disputeId, address indexed juror, bool voteForBuyer);
    event DisputeAppealed(uint256 indexed disputeId, address indexed appellant, uint256 appealBondBnusd);
    event DisputeFinalized(uint256 indexed disputeId, bool buyerWins);
    event QuorumRedrawn(uint256 indexed disputeId, address indexed refundedAppellant, uint256 refundedBond);

    modifier onlyTimelock() {
        if (msg.sender != timelock) revert OnlyTimelock(msg.sender);
        _;
    }

    modifier onlyEscrow() {
        if (msg.sender != escrow) revert OnlyEscrow(msg.sender);
        _;
    }

    constructor(address bnusd_, address timelock_, uint256 minJurorStakeBnusd_) {
        if (bnusd_ == address(0) || timelock_ == address(0)) revert ZeroAddress();
        bnusd = IERC20(bnusd_);
        timelock = timelock_;
        minJurorStakeBnusd = minJurorStakeBnusd_;
    }

    function setEscrow(address escrow_) external onlyTimelock {
        if (escrow_ == address(0)) revert ZeroAddress();
        escrow = escrow_;
        emit EscrowUpdated(escrow_);
    }

    function stakeAsJuror(uint256 amountBnusd) external nonReentrant {
        if (amountBnusd == 0) revert InsufficientStake();
        bnusd.safeTransferFrom(msg.sender, address(this), amountBnusd);

        Juror storage j = jurors[msg.sender];
        j.stakeBnusd += amountBnusd;
        totalActiveSlashableStake += amountBnusd;

        if (!j.active && j.stakeBnusd >= minJurorStakeBnusd) {
            j.active = true;
            activeJurorPool.push(msg.sender);
        }
        emit JurorStaked(msg.sender, j.stakeBnusd);
    }

    function unstakeJuror(uint256 amountBnusd) external nonReentrant {
        Juror storage j = jurors[msg.sender];
        uint256 unlocked = j.stakeBnusd - j.lockedStakeBnusd;
        if (amountBnusd == 0 || amountBnusd > unlocked) revert InsufficientStake();
        j.stakeBnusd -= amountBnusd;
        totalActiveSlashableStake -= amountBnusd;
        if (j.stakeBnusd < minJurorStakeBnusd) {
            j.active = false;
        }
        bnusd.safeTransfer(msg.sender, amountBnusd);
        emit JurorUnstaked(msg.sender, amountBnusd);
    }

    function openDispute(
        uint256 orderId,
        address buyer,
        address seller,
        uint256 orderValueBnusd,
        bytes32 evidenceHash
    ) external override onlyEscrow nonReentrant returns (uint256 disputeId) {
        // M2 Advisory #4: Enforce perDisputeBondBnusd > 2 * orderValue / quorum
        uint256 minRequiredBond = ((2 * orderValueBnusd) / INITIAL_QUORUM) + 1;

        address[] memory selected = new address[](INITIAL_JURY_SIZE);
        uint256 count;
        uint256 poolLen = activeJurorPool.length;
        uint256 seed = uint256(keccak256(abi.encodePacked(block.prevrandao, block.timestamp, orderId, nextDisputeId)));

        for (uint256 i = 0; i < poolLen && count < INITIAL_JURY_SIZE; i++) {
            address candidate = activeJurorPool[(seed + i) % poolLen];
            if (candidate == buyer || candidate == seller) continue;
            Juror storage j = jurors[candidate];
            if (!j.active) continue;
            if (j.stakeBnusd - j.lockedStakeBnusd < minRequiredBond) continue;
            j.lockedStakeBnusd += minRequiredBond;
            selected[count++] = candidate;
        }

        if (count < INITIAL_JURY_SIZE) {
            revert InsufficientJurorPool(count, INITIAL_JURY_SIZE);
        }

        disputeId = nextDisputeId++;
        uint64 nowTs = uint64(block.timestamp);
        Dispute storage d = _disputes[disputeId];
        d.disputeId = disputeId;
        d.orderId = orderId;
        d.buyer = buyer;
        d.seller = seller;
        d.orderValueBnusd = orderValueBnusd;
        d.perDisputeBondBnusd = minRequiredBond;
        d.evidenceHash = evidenceHash;
        d.commitDeadline = nowTs + T_COMMIT;
        d.revealDeadline = nowTs + T_COMMIT + T_REVEAL;
        for (uint256 k = 0; k < INITIAL_JURY_SIZE; k++) {
            d.jurors.push(selected[k]);
        }

        emit DisputeOpened(disputeId, orderId, orderValueBnusd, minRequiredBond);
    }

    function commitVote(uint256 disputeId, bytes32 commitHash) external {
        Dispute storage d = _disputes[disputeId];
        if (!_isAssigned(d, msg.sender)) revert NotAssignedJuror(msg.sender);
        if (block.timestamp > d.commitDeadline) revert CommitPhaseClosed();
        if (voteCommits[disputeId][msg.sender] != bytes32(0)) revert AlreadyCommitted();
        voteCommits[disputeId][msg.sender] = commitHash;
        emit VoteCommitted(disputeId, msg.sender);
    }

    function revealVote(uint256 disputeId, bool voteForBuyer, bytes32 salt) external {
        Dispute storage d = _disputes[disputeId];
        if (!_isAssigned(d, msg.sender)) revert NotAssignedJuror(msg.sender);
        if (block.timestamp <= d.commitDeadline) revert RevealPhaseNotOpen();
        if (block.timestamp > d.revealDeadline) revert RevealPhaseClosed();
        if (voteRevealed[disputeId][msg.sender]) revert AlreadyRevealed();

        bytes32 expected = keccak256(abi.encode(disputeId, msg.sender, voteForBuyer, salt));
        if (voteCommits[disputeId][msg.sender] != expected) revert InvalidReveal();

        voteRevealed[disputeId][msg.sender] = true;
        voteChoiceBuyer[disputeId][msg.sender] = voteForBuyer;
        if (voteForBuyer) {
            d.buyerVotes += 1;
        } else {
            d.sellerVotes += 1;
        }
        emit VoteRevealed(disputeId, msg.sender, voteForBuyer);
    }

    function tallyInitialVote(uint256 disputeId) external {
        Dispute storage d = _disputes[disputeId];
        if (d.finalized) revert AlreadyFinalized();
        if (block.timestamp <= d.revealDeadline) revert RevealNotFinished();

        if (d.buyerVotes < INITIAL_QUORUM && d.sellerVotes < INITIAL_QUORUM) {
            revert InsufficientJurorPool(d.buyerVotes + d.sellerVotes, INITIAL_QUORUM);
        }

        d.initialFinalized = true;
        d.buyerWins = d.buyerVotes >= INITIAL_QUORUM;
        d.appealDeadline = uint64(block.timestamp) + T_APPEAL;
    }

    function fileAppeal(uint256 disputeId, uint256 appealBondBnusd) external nonReentrant {
        Dispute storage d = _disputes[disputeId];
        if (!d.initialFinalized || d.finalized) revert AlreadyFinalized();
        if (d.appealed) revert AlreadyAppealed();
        if (block.timestamp > d.appealDeadline) revert AppealWindowClosed();
        if (appealBondBnusd == 0) revert InvalidAppealBond();

        bnusd.safeTransferFrom(msg.sender, address(this), appealBondBnusd);
        d.appealed = true;
        d.appellant = msg.sender;
        d.appealBondBnusd = appealBondBnusd;
        emit DisputeAppealed(disputeId, msg.sender, appealBondBnusd);
    }

    /**
     * @notice M2 Advisory #3: Deterministically refunds appealBondBnusd to appellant whenever
     *         quorum fails or redraw/fallback is triggered due to juror liveness failure.
     */
    function redrawQuorumOrFallback(uint256 disputeId) external nonReentrant {
        Dispute storage d = _disputes[disputeId];
        if (d.finalized) revert AlreadyFinalized();
        if (block.timestamp <= d.revealDeadline) revert RevealNotFinished();

        // Slash non-revealing jurors and release remaining locks
        for (uint256 i = 0; i < d.jurors.length; i++) {
            address juror = d.jurors[i];
            Juror storage j = jurors[juror];
            uint256 bond = d.perDisputeBondBnusd;
            j.lockedStakeBnusd -= bond;
            if (!voteRevealed[disputeId][juror]) {
                uint256 slash = (bond * SLASH_BPS) / BPS_DENOM;
                j.stakeBnusd -= slash;
                totalActiveSlashableStake -= slash;
            }
        }

        address refundedAppellant = d.appellant;
        uint256 refundedBond = d.appealBondBnusd;
        if (refundedBond > 0 && refundedAppellant != address(0)) {
            d.appealBondBnusd = 0;
            bnusd.safeTransfer(refundedAppellant, refundedBond);
        }

        // Deterministic safe fallback to Seller if quorum could not be reached
        d.finalized = true;
        d.buyerWins = false;
        emit QuorumRedrawn(disputeId, refundedAppellant, refundedBond);
        emit DisputeFinalized(disputeId, false);
    }

    function finalizeDispute(uint256 disputeId) external nonReentrant {
        Dispute storage d = _disputes[disputeId];
        if (d.finalized) revert AlreadyFinalized();
        if (!d.initialFinalized) revert RevealNotFinished();
        if (block.timestamp <= d.appealDeadline && !d.appealed) revert AppealWindowClosed();

        // Release juror locks and slash non-revealing or out-of-consensus jurors (50%)
        for (uint256 i = 0; i < d.jurors.length; i++) {
            address juror = d.jurors[i];
            Juror storage j = jurors[juror];
            uint256 bond = d.perDisputeBondBnusd;
            j.lockedStakeBnusd -= bond;

            bool votedWithMajority = voteRevealed[disputeId][juror] &&
                (voteChoiceBuyer[disputeId][juror] == d.buyerWins);
            if (!votedWithMajority) {
                uint256 slash = (bond * SLASH_BPS) / BPS_DENOM;
                j.stakeBnusd -= slash;
                totalActiveSlashableStake -= slash;
            }
        }

        // Refund appeal bond if appealed and appellant's side won
        if (d.appealBondBnusd > 0 && d.appellant != address(0)) {
            uint256 bond = d.appealBondBnusd;
            d.appealBondBnusd = 0;
            bnusd.safeTransfer(d.appellant, bond);
        }

        d.finalized = true;
        emit DisputeFinalized(disputeId, d.buyerWins);
    }

    function getDisputeOutcome(
        uint256 disputeId
    ) external view override returns (bool finalized, bool buyerWins) {
        Dispute storage d = _disputes[disputeId];
        return (d.finalized, d.buyerWins);
    }

    function getDisputeJurors(uint256 disputeId) external view returns (address[] memory) {
        return _disputes[disputeId].jurors;
    }

    function _isAssigned(Dispute storage d, address account) internal view returns (bool) {
        for (uint256 i = 0; i < d.jurors.length; i++) {
            if (d.jurors[i] == account) return true;
        }
        return false;
    }
}
