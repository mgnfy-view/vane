// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Prices are quoted in USDC base units per million output tokens.
interface IPriceIndex {
    function isActive() external view returns (bool);
    function currentPrice() external view returns (uint256);
    function priceAt(uint256 timestamp) external view returns (uint256);
    /// @notice Returns zero when no recorded update follows `timestamp`.
    function nextUpdateAfter(uint256 timestamp) external view returns (uint256);
    function averagePrice(uint256 start, uint256 end) external view returns (uint256);
}
