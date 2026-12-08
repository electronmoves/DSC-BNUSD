// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

interface ITimelockPQTarget {
    function freezeECDSAAdmins() external;
    function vetoOperation(bytes32 opId) external;
    function schedule(address target, uint256 value, bytes calldata data, bytes32 salt, uint256 delay)
        external
        returns (bytes32 opId);
    function execute(address target, uint256 value, bytes calldata data, bytes32 salt)
        external
        payable
        returns (bytes memory);
}

/**
 * @title PQGuard
 * @notice On-chain hash-based post-quantum emergency & governance guard deployable TODAY on BSC.
 *         - Uses pure Keccak-256 WOTS+ (n=32, w=16, len=67 chains = 2,144 B) + h=10 Merkle path (320 B)
 *           = 2,464 bytes total signature payload.
 *         - M3 Advisory #5: Fixed-size uint256[4] usedLeafBitmap per rootEpoch (1,024 leaves),
 *           marked atomically BEFORE any external call.
 *         - Protects QUANTUM_FREEZE, VETO_TIMELOCK, ROTATE_MERKLE_ROOT, ROTATE_PQ_VERIFIER,
 *           and PQ fallback Timelock execution after ecdsaAdminsFrozen == true.
 *         - Crypto-agile IPQVerifier slot ready for future Phase 2 native BSC PQC precompiles.
 */
contract PQGuard is ReentrancyGuardTransient {
    uint256 public constant WOTS_W = 16;
    uint256 public constant WOTS_LEN1 = 64; // 32 bytes * 2 nibbles
    uint256 public constant WOTS_LEN2 = 3;  // Checksum nibbles (max sum = 64 * 15 = 960 < 4096)
    uint256 public constant WOTS_LEN = 67;  // Total 32-byte signature elements
    uint256 public constant MERKLE_HEIGHT = 10; // 2^10 = 1,024 one-time leaves per epoch
    uint256 public constant MAX_LEAVES = 1024;

    enum ActionType {
        QUANTUM_FREEZE,
        VETO_TIMELOCK,
        ROTATE_MERKLE_ROOT,
        ROTATE_PQ_VERIFIER,
        PQ_TIMELOCK_SCHEDULE,
        PQ_TIMELOCK_EXECUTE
    }

    address public immutable timelock;
    bytes32 public merkleRoot;
    uint32 public rootEpoch;
    uint64 public pqNonce;
    address public activePQVerifier;

    /// @dev M3 Advisory #5: Fixed-size 4 * 256 = 1,024-bit bitmap per rootEpoch.
    mapping(uint32 => uint256[4]) private usedLeafBitmap;

    error ZeroAddress();
    error InvalidLeafIndex(uint256 leafIndex);
    error LeafAlreadyUsed(uint32 epoch, uint256 leafIndex);
    error InvalidWotsSignature();
    error InvalidMerkleRoot();

    event MerkleRootRotated(uint32 indexed newEpoch, bytes32 indexed newRoot);
    event PQVerifierRotated(address indexed newVerifier);
    event PQActionExecuted(
        uint32 indexed epoch,
        uint256 indexed leafIndex,
        ActionType indexed actionType,
        bytes32 payloadHash
    );

    constructor(address timelock_, bytes32 initialMerkleRoot_) {
        if (timelock_ == address(0)) revert ZeroAddress();
        if (initialMerkleRoot_ == bytes32(0)) revert InvalidMerkleRoot();
        timelock = timelock_;
        merkleRoot = initialMerkleRoot_;
        rootEpoch = 1;
    }

    function isLeafUsed(uint32 epoch, uint256 leafIndex) public view returns (bool) {
        if (leafIndex >= MAX_LEAVES) revert InvalidLeafIndex(leafIndex);
        uint256 wordIdx = leafIndex >> 8; // / 256
        uint256 bitMask = uint256(1) << (leafIndex & 255);
        return (usedLeafBitmap[epoch][wordIdx] & bitMask) != 0;
    }

    function computeActionDigest(
        uint32 epoch,
        uint256 leafIndex,
        ActionType actionType,
        uint64 nonce,
        bytes32 payloadHash
    ) public view returns (bytes32) {
        return
            keccak256(
                abi.encode(
                    "BNUSD-PQGUARD-v1",
                    block.chainid,
                    address(this),
                    epoch,
                    leafIndex,
                    actionType,
                    nonce,
                    payloadHash
                )
            );
    }

    /**
     * @notice Freezes compromised ECDSA admins in TimelockGovernance using a post-quantum WOTS+ leaf.
     */
    function triggerQuantumFreeze(
        uint256 leafIndex,
        bytes32[WOTS_LEN] calldata wotsSig,
        bytes32[MERKLE_HEIGHT] calldata merkleProof
    ) external nonReentrant {
        bytes32 payloadHash = keccak256("QUANTUM_FREEZE");
        _verifyAndConsumeLeaf(leafIndex, ActionType.QUANTUM_FREEZE, payloadHash, wotsSig, merkleProof);
        ITimelockPQTarget(timelock).freezeECDSAAdmins();
    }

    /**
     * @notice Vetoes a malicious queued operation in TimelockGovernance using a WOTS+ leaf.
     */
    function vetoTimelockOperation(
        bytes32 opId,
        uint256 leafIndex,
        bytes32[WOTS_LEN] calldata wotsSig,
        bytes32[MERKLE_HEIGHT] calldata merkleProof
    ) external nonReentrant {
        bytes32 payloadHash = keccak256(abi.encode(opId));
        _verifyAndConsumeLeaf(leafIndex, ActionType.VETO_TIMELOCK, payloadHash, wotsSig, merkleProof);
        ITimelockPQTarget(timelock).vetoOperation(opId);
    }

    /**
     * @notice Rotates to a fresh h=10 WOTS+ Merkle root before reaching 75% leaf consumption.
     */
    function rotateMerkleRoot(
        bytes32 newRoot,
        uint256 leafIndex,
        bytes32[WOTS_LEN] calldata wotsSig,
        bytes32[MERKLE_HEIGHT] calldata merkleProof
    ) external nonReentrant {
        if (newRoot == bytes32(0)) revert InvalidMerkleRoot();
        bytes32 payloadHash = keccak256(abi.encode(newRoot));
        _verifyAndConsumeLeaf(leafIndex, ActionType.ROTATE_MERKLE_ROOT, payloadHash, wotsSig, merkleProof);
        rootEpoch += 1;
        merkleRoot = newRoot;
        emit MerkleRootRotated(rootEpoch, newRoot);
    }

    /**
     * @notice Crypto-agile IPQVerifier rotation (ready for future Phase 2 native BSC PQC precompiles).
     */
    function rotatePQVerifier(
        address newVerifier,
        uint256 leafIndex,
        bytes32[WOTS_LEN] calldata wotsSig,
        bytes32[MERKLE_HEIGHT] calldata merkleProof
    ) external nonReentrant {
        if (newVerifier == address(0)) revert ZeroAddress();
        bytes32 payloadHash = keccak256(abi.encode(newVerifier));
        _verifyAndConsumeLeaf(leafIndex, ActionType.ROTATE_PQ_VERIFIER, payloadHash, wotsSig, merkleProof);
        activePQVerifier = newVerifier;
        emit PQVerifierRotated(newVerifier);
    }

    /**
     * @notice M3 Advisory #6: Fallback TimelockGovernance schedule after QuantumFreeze.
     */
    function scheduleTimelockFallback(
        address target,
        uint256 value,
        bytes calldata data,
        bytes32 salt,
        uint256 delay,
        uint256 leafIndex,
        bytes32[WOTS_LEN] calldata wotsSig,
        bytes32[MERKLE_HEIGHT] calldata merkleProof
    ) external nonReentrant returns (bytes32 opId) {
        bytes32 payloadHash = keccak256(abi.encode(target, value, keccak256(data), salt, delay));
        _verifyAndConsumeLeaf(
            leafIndex,
            ActionType.PQ_TIMELOCK_SCHEDULE,
            payloadHash,
            wotsSig,
            merkleProof
        );
        opId = ITimelockPQTarget(timelock).schedule(target, value, data, salt, delay);
    }

    /**
     * @notice M3 Advisory #6: Fallback TimelockGovernance execute after QuantumFreeze.
     */
    function executeTimelockFallback(
        address target,
        uint256 value,
        bytes calldata data,
        bytes32 salt,
        uint256 leafIndex,
        bytes32[WOTS_LEN] calldata wotsSig,
        bytes32[MERKLE_HEIGHT] calldata merkleProof
    ) external payable nonReentrant returns (bytes memory) {
        bytes32 payloadHash = keccak256(abi.encode(target, value, keccak256(data), salt));
        _verifyAndConsumeLeaf(
            leafIndex,
            ActionType.PQ_TIMELOCK_EXECUTE,
            payloadHash,
            wotsSig,
            merkleProof
        );
        return ITimelockPQTarget(timelock).execute(target, value, data, salt);
    }

    // --- Pure Keccak-256 WOTS+ (w=16, len=67) + h=10 Merkle Verification ---

    function _verifyAndConsumeLeaf(
        uint256 leafIndex,
        ActionType actionType,
        bytes32 payloadHash,
        bytes32[WOTS_LEN] calldata wotsSig,
        bytes32[MERKLE_HEIGHT] calldata merkleProof
    ) internal {
        if (leafIndex >= MAX_LEAVES) revert InvalidLeafIndex(leafIndex);
        uint32 epoch = rootEpoch;
        if (isLeafUsed(epoch, leafIndex)) revert LeafAlreadyUsed(epoch, leafIndex);

        uint64 currentNonce = pqNonce;
        bytes32 digest = computeActionDigest(epoch, leafIndex, actionType, currentNonce, payloadHash);

        bytes32 pubKeyLeaf = _recoverWotsLeaf(digest, wotsSig);
        bytes32 computedRoot = _computeMerkleRoot(pubKeyLeaf, leafIndex, merkleProof);
        if (computedRoot != merkleRoot) revert InvalidWotsSignature();

        // CEI: Mark leaf consumed and increment nonce BEFORE external call
        uint256 wordIdx = leafIndex >> 8;
        uint256 bitMask = uint256(1) << (leafIndex & 255);
        usedLeafBitmap[epoch][wordIdx] |= bitMask;
        pqNonce = currentNonce + 1;

        emit PQActionExecuted(epoch, leafIndex, actionType, payloadHash);
    }

    function _recoverWotsLeaf(
        bytes32 digest,
        bytes32[WOTS_LEN] calldata wotsSig
    ) internal pure returns (bytes32) {
        uint256 checksum;
        bytes32[WOTS_LEN] memory pkChains;

        // 64 message nibbles (4 bits each)
        for (uint256 i = 0; i < 32; i++) {
            uint8 b = uint8(digest[i]);
            uint256 hi = b >> 4;
            uint256 lo = b & 0x0f;

            checksum += (15 - hi) + (15 - lo);

            pkChains[i * 2] = _hashChain(wotsSig[i * 2], 15 - hi);
            pkChains[i * 2 + 1] = _hashChain(wotsSig[i * 2 + 1], 15 - lo);
        }

        // 3 checksum nibbles (12 bits, max 960 <= 4095)
        uint256 c0 = (checksum >> 8) & 0x0f;
        uint256 c1 = (checksum >> 4) & 0x0f;
        uint256 c2 = checksum & 0x0f;

        pkChains[64] = _hashChain(wotsSig[64], 15 - c0);
        pkChains[65] = _hashChain(wotsSig[65], 15 - c1);
        pkChains[66] = _hashChain(wotsSig[66], 15 - c2);

        return keccak256(abi.encodePacked(pkChains));
    }

    function _hashChain(bytes32 x, uint256 steps) internal pure returns (bytes32 cur) {
        cur = x;
        for (uint256 s = 0; s < steps; s++) {
            cur = keccak256(abi.encodePacked(cur));
        }
    }

    function _computeMerkleRoot(
        bytes32 leaf,
        uint256 leafIndex,
        bytes32[MERKLE_HEIGHT] calldata proof
    ) internal pure returns (bytes32 cur) {
        cur = leaf;
        uint256 idx = leafIndex;
        for (uint256 h = 0; h < MERKLE_HEIGHT; h++) {
            if ((idx & 1) == 0) {
                cur = keccak256(abi.encodePacked(cur, proof[h]));
            } else {
                cur = keccak256(abi.encodePacked(proof[h], cur));
            }
            idx >>= 1;
        }
    }
}
