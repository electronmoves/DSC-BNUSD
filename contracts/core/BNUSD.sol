// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Context} from "@openzeppelin/contracts/utils/Context.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {ERC20Burnable} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Burnable.sol";
import {ERC20Permit} from "@openzeppelin/contracts/token/ERC20/extensions/ERC20Permit.sol";
import {ERC2771Context} from "@openzeppelin/contracts/metatx/ERC2771Context.sol";

/**
 * @title BNUSD
 * @notice Strictly non-custodial, permanently immutable BEP-20 stablecoin starting at 0 supply.
 *         - ZERO founder minting, ZERO blacklist/freeze backdoors, ZERO tax-withholding hooks.
 *         - ZERO engine migration / governance replacement backdoor: once initializeMintRedeem()
 *           binds the active MintRedeem contract during deployment, mintRedeem is PERMANENTLY
 *           immutable forever. Not even governance or multisig can ever swap it.
 */
contract BNUSD is ERC20, ERC20Burnable, ERC20Permit, ERC2771Context {
    address public immutable initializer;
    address public mintRedeem;

    error OnlyMintRedeem(address caller);
    error OnlyInitializer(address caller);
    error ZeroAddress();
    error AlreadyInitialized();

    event MintRedeemPermanentlyBound(address indexed mintRedeem);

    modifier onlyMintRedeem() {
        if (msg.sender != mintRedeem) revert OnlyMintRedeem(msg.sender);
        _;
    }

    constructor(
        address trustedForwarder_
    ) ERC20("BlockNexa USD", "BNUSD") ERC20Permit("BlockNexa USD") ERC2771Context(trustedForwarder_) {
        initializer = msg.sender;
        // Initial supply is strictly 0.
    }

    /**
     * @notice One-time permanent binding to the MintRedeem engine during deployment.
     *         Cannot be called more than once; mintRedeem can NEVER be changed afterward.
     */
    function initializeMintRedeem(address initialMintRedeem) external {
        if (msg.sender != initializer) revert OnlyInitializer(msg.sender);
        if (mintRedeem != address(0)) revert AlreadyInitialized();
        if (initialMintRedeem == address(0)) revert ZeroAddress();
        mintRedeem = initialMintRedeem;
        emit MintRedeemPermanentlyBound(initialMintRedeem);
    }

    /**
     * @notice Mints BNUSD strictly when called by the permanently bound MintRedeem contract.
     */
    function mint(address to, uint256 amount) external onlyMintRedeem {
        _mint(to, amount);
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
