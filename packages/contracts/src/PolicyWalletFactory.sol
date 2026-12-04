// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { Clones } from "@openzeppelin-contracts/proxy/Clones.sol";

import { ICoverMarket } from "src/interfaces/ICoverMarket.sol";
import { IPolicyWallet } from "src/interfaces/IPolicyWallet.sol";
import { IPolicyWalletFactory } from "src/interfaces/IPolicyWalletFactory.sol";

import { PolicyWallet } from "src/PolicyWallet.sol";

/// @title Policy wallet factory.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Creates one native-USDC policy wallet per owner.
/// @dev The factory initializes each clone and associates it with USDC in the same transaction.
contract PolicyWalletFactory is IPolicyWalletFactory {
    // ==================== Immutables ====================

    /// @notice Locked wallet implementation used for new clones.
    IPolicyWallet public immutable implementation;

    // ==================== State ====================

    /// @notice Registered wallet for each owner.
    mapping(address owner => address wallet) public walletOf;

    // ==================== Initialization ====================

    /// @notice Deploy a locked implementation for this market.
    /// @param _market Shared cover market used for wallet purchases.
    constructor(ICoverMarket _market) {
        implementation = new PolicyWallet(_market);
    }

    // ==================== User actions ====================

    /// @notice Clone, register, and associate the caller's wallet with USDC.
    /// @dev The caller becomes the owner. Initialization failure rolls back registration.
    /// @param _agent Key authorized to buy within the owner's limits.
    /// @param _agentExpiry Agent's expiry in Unix seconds. Ignored when the agent address is zero.
    /// @param _limits Configured risk or purchase bounds.
    /// @param _modelCoverLimits Initial cover caps by model feed.
    /// @return Newly deployed policy wallet.
    function createWallet(
        address _agent,
        uint64 _agentExpiry,
        IPolicyWallet.Limits calldata _limits,
        IPolicyWallet.ModelCoverLimit[] calldata _modelCoverLimits
    ) external returns (IPolicyWallet) {
        if (walletOf[msg.sender] != address(0)) {
            revert PolicyWalletFactory__WalletAlreadyExists();
        }

        PolicyWallet wallet = PolicyWallet(Clones.clone(address(implementation)));
        walletOf[msg.sender] = address(wallet);
        emit WalletCreated(msg.sender, address(wallet), _agent);
        wallet.initialize(msg.sender, _agent, _agentExpiry, _limits, _modelCoverLimits);

        return wallet;
    }
}
