// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {EIP712} from "@openzeppelin/contracts/utils/cryptography/EIP712.sol";
import {ECDSA} from "@openzeppelin/contracts/utils/cryptography/ECDSA.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";
import {IBNUSD} from "../interfaces/IBlockNexa.sol";

/**
 * @title RelayerForwarder
 * @notice Scoped ERC-2771 meta-transaction forwarder enabling 0-BNB gasless UX for MetaMask & Trust Wallet.
 *         - Enforces strict allowedSelectors[target][selector] whitelist.
 *         - M1 Advisory #2: executeWithFee() supports EIP-2612 BNUSD sequential nonces (k for feePermit
 *           with spender = RelayerForwarder, k+1 for downstream MintRedeem.*WithPermit).
 *         - Enforces actualFee <= feePolicy.maxFee and EIP-712 replay-proof nonces.
 */
contract RelayerForwarder is EIP712, ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    struct ForwardRequest {
        address from;
        address to;
        uint256 value;
        uint256 gas;
        uint256 nonce;
        uint48 deadline;
        bytes data;
    }

    struct FeePolicy {
        address gasToken;
        uint256 maxFee;
        uint48 deadline;
    }

    struct PermitParams {
        uint256 value;
        uint256 deadline;
        uint8 v;
        bytes32 r;
        bytes32 s;
    }

    bytes32 private constant FORWARD_REQUEST_TYPEHASH =
        keccak256(
            "ForwardRequest(address from,address to,uint256 value,uint256 gas,uint256 nonce,uint48 deadline,bytes data)"
        );

    address public immutable timelock;
    mapping(address => uint256) public nonces;
    mapping(address => mapping(bytes4 => bool)) public allowedSelectors;

    error OnlyTimelock(address caller);
    error ZeroAddress();
    error SelectorNotAllowed(address target, bytes4 selector);
    error RequestExpired(uint48 deadline);
    error InvalidNonce(uint256 expected, uint256 provided);
    error InvalidSignature();
    error FeeExceedsMax(uint256 actualFee, uint256 maxFee);
    error ForwardedCallFailed(bytes returnData);

    event SelectorAllowed(address indexed target, bytes4 indexed selector, bool allowed);
    event ExecutedMetaTx(address indexed from, address indexed to, bytes4 indexed selector, uint256 feePaid);

    modifier onlyTimelock() {
        if (msg.sender != timelock) revert OnlyTimelock(msg.sender);
        _;
    }

    constructor(address timelock_) EIP712("BlockNexaRelayerForwarder", "1") {
        if (timelock_ == address(0)) revert ZeroAddress();
        timelock = timelock_;
    }

    function setAllowedSelector(address target, bytes4 selector, bool allowed) external onlyTimelock {
        if (target == address(0)) revert ZeroAddress();
        allowedSelectors[target][selector] = allowed;
        emit SelectorAllowed(target, selector, allowed);
    }

    function verify(
        ForwardRequest calldata req,
        bytes calldata signature
    ) public view returns (bool) {
        if (block.timestamp > req.deadline) return false;
        if (nonces[req.from] != req.nonce) return false;
        bytes32 digest = _hashTypedDataV4(
            keccak256(
                abi.encode(
                    FORWARD_REQUEST_TYPEHASH,
                    req.from,
                    req.to,
                    req.value,
                    req.gas,
                    req.nonce,
                    req.deadline,
                    keccak256(req.data)
                )
            )
        );
        return ECDSA.recover(digest, signature) == req.from;
    }

    function execute(
        ForwardRequest calldata req,
        bytes calldata signature
    ) external payable nonReentrant returns (bytes memory) {
        return _executeForward(req, signature, 0);
    }

    /**
     * @notice Executes a gasless meta-tx while collecting a bounded BNUSD relayer fee via EIP-2612 permit.
     *         Consumes BNUSD permit nonce `k` BEFORE forwarding, so downstream MintRedeem.*WithPermit
     *         can atomically consume sequential BNUSD permit nonce `k + 1` (M1 Advisory #2).
     */
    function executeWithFee(
        ForwardRequest calldata req,
        bytes calldata signature,
        FeePolicy calldata feePolicy,
        PermitParams calldata feePermit,
        uint256 actualFee,
        address feeRecipient
    ) external payable nonReentrant returns (bytes memory) {
        if (feeRecipient == address(0)) revert ZeroAddress();
        if (block.timestamp > feePolicy.deadline) revert RequestExpired(feePolicy.deadline);
        if (actualFee > feePolicy.maxFee) revert FeeExceedsMax(actualFee, feePolicy.maxFee);

        if (actualFee > 0) {
            if (IERC20(feePolicy.gasToken).allowance(req.from, address(this)) < actualFee) {
                try
                    IBNUSD(feePolicy.gasToken).permit(
                        req.from,
                        address(this),
                        feePermit.value,
                        feePermit.deadline,
                        feePermit.v,
                        feePermit.r,
                        feePermit.s
                    )
                {} catch {}
            }
            // Append address(this) so ERC2771Context tokens (like BNUSD) resolve _msgSender() == address(this);
            // standard ERC-20 tokens ignore trailing calldata bytes.
            (bool okFee, bytes memory feeRet) = feePolicy.gasToken.call(
                abi.encodePacked(
                    abi.encodeWithSelector(IERC20.transferFrom.selector, req.from, feeRecipient, actualFee),
                    address(this)
                )
            );
            if (!okFee || (feeRet.length > 0 && !abi.decode(feeRet, (bool)))) {
                revert ForwardedCallFailed(feeRet);
            }
        }

        return _executeForward(req, signature, actualFee);
    }

    function _executeForward(
        ForwardRequest calldata req,
        bytes calldata signature,
        uint256 feePaid
    ) internal returns (bytes memory) {
        if (block.timestamp > req.deadline) revert RequestExpired(req.deadline);
        if (nonces[req.from] != req.nonce) revert InvalidNonce(nonces[req.from], req.nonce);
        if (req.data.length < 4) revert SelectorNotAllowed(req.to, bytes4(0));

        bytes4 selector = bytes4(req.data[:4]);
        if (!allowedSelectors[req.to][selector]) revert SelectorNotAllowed(req.to, selector);
        if (!verify(req, signature)) revert InvalidSignature();

        nonces[req.from] = req.nonce + 1;

        // ERC-2771: append original signer (req.from) as the last 20 bytes of calldata
        (bool ok, bytes memory ret) = req.to.call{gas: req.gas, value: req.value}(
            abi.encodePacked(req.data, req.from)
        );
        if (!ok) revert ForwardedCallFailed(ret);

        emit ExecutedMetaTx(req.from, req.to, selector, feePaid);
        return ret;
    }
}
