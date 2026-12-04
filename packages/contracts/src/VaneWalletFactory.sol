// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { Clones } from "@openzeppelin-contracts/proxy/Clones.sol";

import { IVaneMarket } from "src/interfaces/IVaneMarket.sol";
import { IVaneWallet } from "src/interfaces/IVaneWallet.sol";
import { IVaneWalletFactory } from "src/interfaces/IVaneWalletFactory.sol";

import { VaneWallet } from "src/VaneWallet.sol";

/// @title VaneWalletFactory.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Creates one native-USDC policy wallet per owner.
/// @dev The factory initializes each clone and associates it with USDC in the same transaction.
contract VaneWalletFactory is IVaneWalletFactory {
    // ==================== Immutables ====================

    /// @notice Locked wallet implementation used for new clones.
    IVaneWallet public immutable implementation;

    // ==================== State ====================

    /// @notice Registered wallet for each owner.
    mapping(address owner => address wallet) public walletOf;

    // ==================== Initialization ====================

    /// @notice Deploy a locked implementation for this market.
    /// @param _market Shared cover market used for wallet purchases.
    constructor(IVaneMarket _market) {
        implementation = new VaneWallet(_market);
    }

    // ==================== User actions ====================

    /// @notice Clone, register, and associate the caller's wallet with USDC.
    /// @dev The caller becomes the owner. Initialization failure rolls back registration.
    /// @param _agent Key authorized to buy within the owner's limits.
    /// @param _agentExpiry Agent's expiry in Unix seconds. Ignored when the agent address is zero.
    /// @param _limits Initial wallet budget, agent purchase limits, and default per-feed cap.
    /// @param _coverCaps Optional explicit cap overrides by model feed.
    /// @return Newly deployed policy wallet.
    function createWallet(
        address _agent,
        uint64 _agentExpiry,
        IVaneWallet.Limits calldata _limits,
        IVaneWallet.CoverCapInput[] calldata _coverCaps
    ) external returns (IVaneWallet) {
        if (walletOf[msg.sender] != address(0)) {
            revert VaneWalletFactory__WalletAlreadyExists();
        }

        VaneWallet wallet = VaneWallet(Clones.clone(address(implementation)));
        walletOf[msg.sender] = address(wallet);
        // Cloning deploys a minimal proxy without invoking the wallet implementation.
        // forge-lint: disable-next-line(reentrancy-events)
        emit WalletCreated(msg.sender, address(wallet), _agent);
        wallet.initialize(msg.sender, _agent, _agentExpiry, _limits, _coverCaps);

        return wallet;
    }
}
