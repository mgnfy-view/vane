// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IScheduleService } from "src/interfaces/IScheduleService.sol";
import { ITokenService } from "src/interfaces/ITokenService.sol";

/// @title Hedera system contracts.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Handles native HTS association and the HIP-1215 scheduling response.
library Hedera {
    /// @notice HTS could not associate the caller with the requested token.
    /// @param _responseCode Native Hedera response code.
    error Hedera__TokenAssociationFailed(int64 _responseCode);

    // ==================== Constants ====================

    /// @notice Hedera Token Service system contract.
    address internal constant TOKEN_SERVICE = address(0x167);
    /// @notice Hedera Schedule Service system contract.
    address internal constant SCHEDULE_SERVICE = address(0x16b);
    /// @notice Native success response.
    int64 internal constant SUCCESS = 22;
    /// @notice Native response for a token association that already exists.
    int64 internal constant TOKEN_ALREADY_ASSOCIATED = 194;

    // ==================== Internal functions ====================

    /// @notice Associate the executing contract with a native HTS token.
    /// @dev Both a new association and an existing association satisfy the requirement.
    /// @param _token Address of the native token facade.
    function associate(address _token) internal {
        int64 code = ITokenService(TOKEN_SERVICE).associateToken(address(this), _token);
        if (code != SUCCESS && code != TOKEN_ALREADY_ASSOCIATED) revert Hedera__TokenAssociationFailed(code);
    }

    /// @notice Schedule a future zero-value call, paid for by the executing contract.
    /// @dev Missing or failed system calls return a zero schedule so settlement can use its fallback.
    /// @param _target Contract receiving the scheduled call.
    /// @param _expirySecond Earliest execution time in Unix seconds.
    /// @param _gasLimit Gas budget for the scheduled call.
    /// @param _data Encoded call to execute.
    /// @return Native response code, or zero when the response cannot be read.
    /// @return Schedule address, or zero when no schedule was created.
    function schedule(address _target, uint256 _expirySecond, uint256 _gasLimit, bytes memory _data)
        internal
        returns (int64, address)
    {
        (bool ok, bytes memory result) = SCHEDULE_SERVICE.call(
            abi.encodeCall(IScheduleService.scheduleCall, (_target, _expirySecond, _gasLimit, 0, _data))
        );
        if (!ok || result.length != 64) return (0, address(0));
        return abi.decode(result, (int64, address));
    }

    /// @notice Check whether the native scheduler can accept the requested gas at an expiry second.
    /// @param _expirySecond Earliest execution time in Unix seconds.
    /// @param _gasLimit Gas budget for the scheduled call.
    /// @return Whether the system reports capacity.
    function hasScheduleCapacity(uint256 _expirySecond, uint256 _gasLimit) internal view returns (bool) {
        (bool ok, bytes memory result) = SCHEDULE_SERVICE.staticcall(
            abi.encodeCall(IScheduleService.hasScheduleCapacity, (_expirySecond, _gasLimit))
        );
        return ok && result.length == 32 && abi.decode(result, (bool));
    }
}
