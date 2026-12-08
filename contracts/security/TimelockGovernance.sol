// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

/**
 * @title TimelockGovernance
 * @notice Public delay timelock with PQGuard emergency veto & QuantumFreeze fallback.
 *         - Enforces minimum 48h delay (72h / 7d supported per operation).
 *         - M3 Advisory #6: PQGuard is registered as an authorized fallback proposer & executor
 *           strictly gated to ecdsaAdminsFrozen == true, preventing post-QuantumFreeze deadlock.
 */
contract TimelockGovernance is ReentrancyGuardTransient {
    uint256 public constant MIN_DELAY = 48 hours;

    address public ecdsaMultisig;
    address public pqGuard;
    bool public ecdsaAdminsFrozen;

    // opId -> readyTimestamp (0 = not scheduled, 1 = executed/vetoed sentinel)
    mapping(bytes32 => uint256) public timestamps;

    error ZeroAddress();
    error OnlyPQGuard(address caller);
    error UnauthorizedProposerOrExecutor(address caller);
    error DelayTooShort(uint256 provided, uint256 minimum);
    error OperationAlreadyScheduled(bytes32 opId);
    error OperationNotReady(bytes32 opId, uint256 readyAt);
    error OperationNotPending(bytes32 opId);
    error ExecutionFailed(bytes returnData);
    error PQGuardAlreadyInitialized();

    event PQGuardInitialized(address indexed pqGuard);
    event OperationScheduled(
        bytes32 indexed opId,
        address indexed target,
        uint256 value,
        bytes data,
        bytes32 salt,
        uint256 readyAt
    );
    event OperationExecuted(bytes32 indexed opId, address indexed target, uint256 value);
    event OperationVetoed(bytes32 indexed opId, address indexed vetoedBy);
    event ECDSAAdminsFrozen(address indexed triggeredBy);

    modifier onlyPQGuard() {
        if (msg.sender != pqGuard) revert OnlyPQGuard(msg.sender);
        _;
    }

    modifier onlyAuthorizedAdmin() {
        if (ecdsaAdminsFrozen) {
            // M3 Advisory #6: After QuantumFreeze, ONLY PQGuard can propose/execute
            if (msg.sender != pqGuard) revert UnauthorizedProposerOrExecutor(msg.sender);
        } else {
            if (msg.sender != ecdsaMultisig) revert UnauthorizedProposerOrExecutor(msg.sender);
        }
        _;
    }

    constructor(address ecdsaMultisig_) {
        if (ecdsaMultisig_ == address(0)) revert ZeroAddress();
        ecdsaMultisig = ecdsaMultisig_;
    }

    function initializePQGuard(address pqGuard_) external {
        if (pqGuard != address(0)) revert PQGuardAlreadyInitialized();
        if (msg.sender != ecdsaMultisig) revert UnauthorizedProposerOrExecutor(msg.sender);
        if (pqGuard_ == address(0)) revert ZeroAddress();
        pqGuard = pqGuard_;
        emit PQGuardInitialized(pqGuard_);
    }

    function hashOperation(
        address target,
        uint256 value,
        bytes calldata data,
        bytes32 salt
    ) public pure returns (bytes32) {
        return keccak256(abi.encode(target, value, data, salt));
    }

    function schedule(
        address target,
        uint256 value,
        bytes calldata data,
        bytes32 salt,
        uint256 delay
    ) external onlyAuthorizedAdmin returns (bytes32 opId) {
        if (delay < MIN_DELAY) revert DelayTooShort(delay, MIN_DELAY);
        opId = hashOperation(target, value, data, salt);
        if (timestamps[opId] != 0) revert OperationAlreadyScheduled(opId);

        uint256 readyAt = block.timestamp + delay;
        timestamps[opId] = readyAt;
        emit OperationScheduled(opId, target, value, data, salt, readyAt);
    }

    function execute(
        address target,
        uint256 value,
        bytes calldata data,
        bytes32 salt
    ) external payable onlyAuthorizedAdmin nonReentrant returns (bytes memory) {
        bytes32 opId = hashOperation(target, value, data, salt);
        uint256 readyAt = timestamps[opId];
        if (readyAt <= 1) revert OperationNotPending(opId);
        if (block.timestamp < readyAt) revert OperationNotReady(opId, readyAt);

        timestamps[opId] = 1; // Executed sentinel
        (bool ok, bytes memory ret) = target.call{value: value}(data);
        if (!ok) revert ExecutionFailed(ret);

        emit OperationExecuted(opId, target, value);
        return ret;
    }

    function vetoOperation(bytes32 opId) external onlyPQGuard {
        if (timestamps[opId] <= 1) revert OperationNotPending(opId);
        timestamps[opId] = 1; // Vetoed sentinel
        emit OperationVetoed(opId, msg.sender);
    }

    function freezeECDSAAdmins() external onlyPQGuard {
        ecdsaAdminsFrozen = true;
        emit ECDSAAdminsFrozen(msg.sender);
    }

    receive() external payable {}
}
