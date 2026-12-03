// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title Hedera Schedule Service interface.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Capacity checks and delayed contract calls through the HIP-1215 system contract.
interface IScheduleService {
    function hasScheduleCapacity(uint256 _expirySecond, uint256 _gasLimit) external view returns (bool);

    function scheduleCall(
        address _target,
        uint256 _expirySecond,
        uint256 _gasLimit,
        uint64 _value,
        bytes calldata _data
    ) external returns (int64, address);
}
