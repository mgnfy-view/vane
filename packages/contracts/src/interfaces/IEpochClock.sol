// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title Cover epoch clock interface.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice The shared market clock for overlapping sale, cover, and settlement windows.
interface IEpochClock {
    // ==================== Views ====================

    function epochTimes(uint256 _epoch) external view returns (uint256, uint256, uint256, uint256);
    function currentSaleEpoch() external view returns (bool open, uint256 epoch);
    function isCapitalWindowOpen() external view returns (bool);
}
