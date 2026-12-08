// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {AggregatorV3Interface} from "../interfaces/IBlockNexa.sol";

/**
 * @title MockV3Aggregator
 * @notice Exact Chainlink AggregatorV3Interface implementation for BSC Chapel Testnet (97)
 *         and local Hardhat testing (zero-code-change switchover to BSC Mainnet 56 proxies).
 */
contract MockV3Aggregator is AggregatorV3Interface {
    uint8 public immutable override decimals;
    int256 private _answer;
    uint80 private _roundId;
    uint256 private _updatedAt;

    constructor(uint8 decimals_, int256 initialAnswer) {
        require(block.chainid != 56, "MockV3Aggregator: MAINNET_FORBIDDEN");
        decimals = decimals_;
        _roundId = 1;
        _answer = initialAnswer;
        _updatedAt = block.timestamp;
    }

    function updateAnswer(int256 newAnswer) external {
        _roundId += 1;
        _answer = newAnswer;
        _updatedAt = block.timestamp;
    }

    function updateAnswerWithTimestamp(int256 newAnswer, uint256 customUpdatedAt) external {
        _roundId += 1;
        _answer = newAnswer;
        _updatedAt = customUpdatedAt;
    }

    function latestRoundData()
        external
        view
        override
        returns (
            uint80 roundId,
            int256 answer,
            uint256 startedAt,
            uint256 updatedAt,
            uint80 answeredInRound
        )
    {
        return (_roundId, _answer, _updatedAt, _updatedAt, _roundId);
    }
}
