// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Clones} from "@openzeppelin-contracts/proxy/Clones.sol";

import {CoverMarket} from "./CoverMarket.sol";
import {PolicyWallet} from "./PolicyWallet.sol";

/// @notice Creates and associates one policy wallet for each owner.
contract PolicyWalletFactory {
    error WalletAlreadyExists();

    event WalletCreated(address indexed owner, address indexed wallet, address indexed agent);

    PolicyWallet public immutable implementation;
    mapping(address owner => address wallet) public walletOf;

    constructor(CoverMarket market) {
        implementation = new PolicyWallet(market);
    }

    function createWallet(address agent, PolicyWallet.Limits calldata limits) external returns (PolicyWallet wallet) {
        if (walletOf[msg.sender] != address(0)) revert WalletAlreadyExists();

        wallet = PolicyWallet(Clones.clone(address(implementation)));
        walletOf[msg.sender] = address(wallet);
        emit WalletCreated(msg.sender, address(wallet), agent);
        wallet.initialize(msg.sender, agent, limits);
    }
}
