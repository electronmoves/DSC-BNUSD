// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IZkTlsVerifier, ProofPaymentStatus, VerifiedPaymentClaim} from "../interfaces/IBlockNexa.sol";

/**
 * @title MockZkTlsVerifier
 * @notice Phase 1 / Testnet verifier stub matching the exact Phase 2 IZkTlsVerifier interface.
 *         Decodes ABI-encoded (bool valid, VerifiedPaymentClaim claim) for deterministic testing.
 */
contract MockZkTlsVerifier is IZkTlsVerifier {
    function verifyPaymentProof(
        bytes calldata proof
    ) external pure override returns (bool valid, VerifiedPaymentClaim memory claim) {
        (valid, claim) = abi.decode(proof, (bool, VerifiedPaymentClaim));
    }
}
