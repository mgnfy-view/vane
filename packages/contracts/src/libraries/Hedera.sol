// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IHederaTokenService } from "hiero-contracts/contracts/token-service/IHederaTokenService.sol";

import { HederaResponseCodes } from "hiero-contracts/contracts/common/HederaResponseCodes.sol";

/// @title Hedera system contracts.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Associates contracts with native HTS tokens.
library Hedera {
    /// @notice HTS could not associate the caller with the requested token.
    /// @param _responseCode Native Hedera response code.
    error Hedera__TokenAssociationFailed(int64 _responseCode);

    // ==================== Constants ====================

    /// @notice Hedera Token Service system contract.
    address internal constant TOKEN_SERVICE = address(0x167);

    // ==================== Internal functions ====================

    /// @notice Associate the executing contract with a native HTS token.
    /// @dev Both a new association and an existing association satisfy the requirement.
    /// @param _token Address of the native token facade.
    function associate(address _token) internal {
        int64 code = IHederaTokenService(TOKEN_SERVICE).associateToken(address(this), _token);
        if (code != HederaResponseCodes.SUCCESS && code != HederaResponseCodes.TOKEN_ALREADY_ASSOCIATED_TO_ACCOUNT) {
            revert Hedera__TokenAssociationFailed(code);
        }
    }
}
