// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IZkTlsVerifier, ProofPaymentStatus, VerifiedPaymentClaim} from "../interfaces/IBlockNexa.sol";

/**
 * @title MockZkTlsVerifier
 * @notice TESTNET / LOCAL ONLY verifier stub matching the Phase 2 IZkTlsVerifier interface.
 *         Hard-blocked on BSC Mainnet (Chain ID 56) so it can NEVER be deployed or called in production.
 */
contract MockZkTlsVerifier is IZkTlsVerifier {
    uint256 private constant BSC_MAINNET_CHAIN_ID = 56;
    error MainnetForbidden();

    constructor() {
        if (block.chainid == BSC_MAINNET_CHAIN_ID) revert MainnetForbidden();
    }

    function verifyPaymentProof(
        bytes calldata proof
    ) external view override returns (bool valid, VerifiedPaymentClaim memory claim) {
        if (block.chainid == BSC_MAINNET_CHAIN_ID) revert MainnetForbidden();
        (valid, claim) = abi.decode(proof, (bool, VerifiedPaymentClaim));
    }
}
