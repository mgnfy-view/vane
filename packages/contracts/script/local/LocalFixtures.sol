// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { ERC20 } from "@openzeppelin-contracts/token/ERC20/ERC20.sol";
import { HederaResponseCodes } from "hiero-contracts/contracts/common/HederaResponseCodes.sol";

/// @title LocalUsdc.
/// @notice Six decimal test token for the disposable Anvil deployment.
contract LocalUsdc is ERC20 {
    /// @notice Mint the initial test supply to the local deployer.
    constructor() ERC20("Vane Local Test USDC", "USDC") {
        _mint(msg.sender, 1_000_000e6);
    }

    /// @notice Use the same precision as Testnet USDC.
    /// @return The token precision in decimal places.
    function decimals() public pure override returns (uint8) {
        return 6;
    }
}

/// @title LocalHts.
/// @notice Allows local wallet and vault initialization to exercise the real Vane contracts.
contract LocalHts {
    /// @notice Accept a local association call without simulating native token state.
    /// @return The HTS success response code.
    function associateToken(address, address) external pure returns (int64) {
        return HederaResponseCodes.SUCCESS;
    }
}
