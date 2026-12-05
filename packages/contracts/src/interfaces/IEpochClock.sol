// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title IEpochClock.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice The shared market clock for overlapping sale and cover periods.
interface IEpochClock {
    // ==================== Views ====================

    function epochTimes(uint256 _epoch) external view returns (uint256, uint256, uint256);
    function currentSaleEpoch() external view returns (bool, uint256);
}
