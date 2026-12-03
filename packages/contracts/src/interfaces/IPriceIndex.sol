// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title Price index interface.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice A price series quoted in USDC base units per million output tokens.
interface IPriceIndex {
    // ==================== Views ====================

    function quoteToken() external view returns (address);
    function currentPrice() external view returns (uint256);
    function priceAt(uint256 _timestamp) external view returns (uint256);
    function nextUpdateAfter(uint256 _timestamp) external view returns (uint256);
    function averagePrice(uint256 _start, uint256 _end) external view returns (uint256);
}
