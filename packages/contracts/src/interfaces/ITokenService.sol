// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title Hedera Token Service interface.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Native token association at the Hedera system address.
interface ITokenService {
    function associateToken(address _account, address _token) external returns (int64);
}
