// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

/**
 * @title MockERC20
 * @notice Test collateral token supporting configurable decimals (e.g., 6 or 18),
 *         optional transfer tax (to test fee-on-transfer rejection), and optional
 *         issuer blacklist simulation (to test ReserveVault freeze containment).
 */
contract MockERC20 is ERC20 {
    uint8 private immutable _customDecimals;
    uint256 public feeBps; // 0 for normal stablecoins, >0 to simulate fee-on-transfer attack
    mapping(address => bool) public isBlackListed;

    constructor(string memory name_, string memory symbol_, uint8 decimals_) ERC20(name_, symbol_) {
        require(block.chainid != 56, "MockERC20: MAINNET_FORBIDDEN");
        _customDecimals = decimals_;
    }

    function decimals() public view override returns (uint8) {
        return _customDecimals;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setBlacklisted(address account, bool status) external {
        isBlackListed[account] = status;
    }

    function setFeeBps(uint256 newFeeBps) external {
        feeBps = newFeeBps;
    }

    function _update(address from, address to, uint256 value) internal override {
        require(!isBlackListed[from] && !isBlackListed[to], "MockERC20: blacklisted");
        if (feeBps > 0 && from != address(0) && to != address(0)) {
            uint256 fee = (value * feeBps) / 10_000;
            super._update(from, address(0), fee);
            super._update(from, to, value - fee);
        } else {
            super._update(from, to, value);
        }
    }
}
