// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IVaneMarket } from "src/interfaces/IVaneMarket.sol";
import { IVaneWallet } from "src/interfaces/IVaneWallet.sol";

/// @title Policy wallet factory interface.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Creates one native-USDC policy wallet per owner.
interface IVaneWalletFactory {
    // ==================== Events ====================

    /// @notice A new wallet was cloned and registered.
    /// @param _owner Owner of the vault or wallet.
    /// @param _wallet Newly deployed policy wallet.
    /// @param _agent Key authorized to buy within the owner's limits.
    event WalletCreated(address indexed _owner, address indexed _wallet, address indexed _agent);

    // ==================== Errors ====================

    /// @notice The caller already has a registered wallet.
    error VaneWalletFactory__WalletAlreadyExists();

    // ==================== User actions ====================

    function createWallet(
        address _agent,
        uint64 _agentExpiry,
        IVaneWallet.Limits calldata _limits,
        IVaneWallet.ModelCoverLimit[] calldata _modelCoverLimits
    ) external returns (IVaneWallet);

    // ==================== Views ====================

    function implementation() external view returns (IVaneWallet);
    function walletOf(address _owner) external view returns (address);
}
