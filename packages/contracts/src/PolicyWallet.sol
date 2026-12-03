// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IERC20 } from "@openzeppelin-contracts/token/ERC20/IERC20.sol";

import { SafeERC20 } from "@openzeppelin-contracts/token/ERC20/utils/SafeERC20.sol";
import { ReentrancyGuard } from "@openzeppelin-contracts/utils/ReentrancyGuard.sol";

import { ICoverMarket } from "src/interfaces/ICoverMarket.sol";
import { IPolicyWallet } from "src/interfaces/IPolicyWallet.sol";

import { Hedera } from "src/libraries/Hedera.sol";

/// @title Policy wallet.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Holds a user's USDC and limits the authority of an authorized buying agent.
/// @dev The owner can revoke the agent or change limits. The market only receives an allowance for the current batch.
contract PolicyWallet is IPolicyWallet, ReentrancyGuard {
    // ==================== Immutables ====================

    /// @notice Market bound to this contract.
    ICoverMarket public immutable market;

    /// @notice Native USDC token facade.
    IERC20 public immutable usdc;

    /// @notice Factory authorized to initialize each wallet clone.
    address public immutable factory;

    // ==================== State ====================

    /// @notice Account controlling the owner-only operations.
    address public owner;

    /// @notice Key authorized to submit bounded purchases.
    address public agent;

    /// @notice Wallet owner's current premium and usage constraints.
    Limits public limits;

    /// @notice Premiums and cover units already purchased per epoch.
    mapping(uint256 epoch => Usage usage) public usageByEpoch;

    // ==================== Initialization ====================

    /// @notice Bind the implementation to its market and factory.
    /// @dev The implementation is locked. A fresh clone initializes its own storage.
    /// @param _coverMarket Shared cover market used for all wallet purchases.
    constructor(ICoverMarket _coverMarket) {
        market = _coverMarket;
        usdc = _coverMarket.usdc();
        factory = msg.sender;
        owner = address(1); // Lock the implementation. A new clone starts with empty storage.
    }

    // ==================== Configuration ====================

    /// @notice Set up one clone and associate it with native USDC.
    /// @dev Only the factory can initialize a wallet, before it has an owner.
    /// @param _walletOwner Owner and withdrawal beneficiary.
    /// @param _initialAgent Initial key authorized to buy cover.
    /// @param _initialLimits Owner's initial epoch and per-call purchase bounds.
    function initialize(address _walletOwner, address _initialAgent, Limits calldata _initialLimits) external {
        if (msg.sender != factory || owner != address(0) || _walletOwner == address(0)) {
            revert PolicyWallet__InvalidInitialization();
        }

        owner = _walletOwner;
        _setAgent(_initialAgent);
        _setLimits(_initialLimits);
        emit WalletInitialized(_walletOwner, _initialAgent);
        Hedera.associate(address(usdc));
    }

    /// @notice Set the key allowed to submit bounded purchases.
    /// @dev Only the owner can change the agent. The zero address disables agent purchases.
    /// @param _newAgent Agent key, or zero to disable agent purchases.
    function setAgent(address _newAgent) external {
        _requireOwner();

        _setAgent(_newAgent);
    }

    /// @notice Set the limits that apply to future purchases.
    /// @dev Only the owner can change limits. Existing usage remains counted.
    /// @param _newLimits Replacement purchase bounds.
    function setLimits(Limits calldata _newLimits) external {
        _requireOwner();

        _setLimits(_newLimits);
    }

    // ==================== User actions ====================

    /// @notice Return USDC to the wallet owner.
    /// @dev Only the owner can call it, and the owner is the recipient.
    /// @param _amount Amount recorded or transferred, in base units.
    function withdraw(uint256 _amount) external nonReentrant {
        _requireOwner();

        SafeERC20.safeTransfer(usdc, owner, _amount);
        emit Withdrawn(_amount);
    }

    /// @notice Buy orders in one epoch within the wallet's budget and usage cap.
    /// @dev The owner must submit a batch above the agent threshold. The allowance is cleared after a successful purchase.
    /// @param _orders Orders to execute atomically.
    /// @return Identifiers of purchased positions.
    function buyCover(ICoverMarket.Order[] calldata _orders) external nonReentrant returns (uint256[] memory) {
        if (msg.sender != owner && msg.sender != agent) revert PolicyWallet__Unauthorized();
        if (_orders.length == 0) revert PolicyWallet__EmptyBatch();

        uint256 epoch = _orders[0].epoch;
        uint256 premium = 0;
        uint256 units = 0;
        for (uint256 i; i < _orders.length; ++i) {
            ICoverMarket.Order calldata order = _orders[i];
            if (order.epoch != epoch) revert PolicyWallet__EpochMismatch();
            (uint256 price,) = market.quote(order);
            if (price > order.maxPremium) {
                revert ICoverMarket.CoverMarket__PremiumLimitExceeded(price, order.maxPremium);
            }

            premium += price;
            units += order.units;
        }

        Usage storage spent = usageByEpoch[epoch];
        if (spent.premium + premium > limits.epochPremiumBudget) revert PolicyWallet__BudgetExceeded();
        if (spent.units + units > uint256(limits.declaredUsage) * 120 / 100) revert PolicyWallet__UsageExceeded();
        if (premium > limits.maxPremiumPerCall) revert PolicyWallet__PurchaseLimitExceeded();
        if (msg.sender != owner && premium > limits.approvalThreshold) revert PolicyWallet__OwnerApprovalRequired();

        spent.premium += premium;
        spent.units += units;
        emit CoverBought(epoch, premium, units);

        SafeERC20.forceApprove(usdc, address(market), premium);
        uint256[] memory positionIds = market.buyCover(_orders);
        SafeERC20.forceApprove(usdc, address(market), 0);
        return positionIds;
    }

    // ==================== Internal functions ====================

    /// @notice Set the agent key and emit the new authorization.
    /// @param _newAgent Agent key, or zero to disable agent purchases.
    function _setAgent(address _newAgent) private {
        agent = _newAgent;
        emit AgentSet(_newAgent);
    }

    /// @notice Replace the configured purchase limits and emit them.
    /// @param _newLimits Replacement purchase bounds.
    function _setLimits(Limits calldata _newLimits) private {
        limits = _newLimits;
        emit LimitsSet(_newLimits);
    }

    /// @notice Reject calls from accounts other than the wallet owner.
    function _requireOwner() private view {
        if (msg.sender != owner) revert PolicyWallet__Unauthorized();
    }
}
