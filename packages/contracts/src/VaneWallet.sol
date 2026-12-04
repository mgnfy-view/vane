// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IERC20 } from "@openzeppelin-contracts/token/ERC20/IERC20.sol";

import { SafeERC20 } from "@openzeppelin-contracts/token/ERC20/utils/SafeERC20.sol";
import { ReentrancyGuard } from "@openzeppelin-contracts/utils/ReentrancyGuard.sol";
import { Math } from "@openzeppelin-contracts/utils/math/Math.sol";

import { IVaneMarket } from "src/interfaces/IVaneMarket.sol";
import { IVaneWallet } from "src/interfaces/IVaneWallet.sol";

import { Hedera } from "src/libraries/Hedera.sol";

/// @title Policy wallet.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Holds a user's USDC and limits the authority of an authorized buying agent.
/// @dev The owner can revoke the agent or change limits. The market only receives an allowance for the current batch.
contract VaneWallet is IVaneWallet, ReentrancyGuard {
    // ==================== Constants ====================

    /// @notice Basis-point denominator.
    uint256 private constant BASIS_POINTS = 10_000;

    // ==================== Immutables ====================

    /// @notice Market bound to this contract.
    IVaneMarket public immutable market;

    /// @notice Native USDC token facade.
    IERC20 public immutable usdc;

    /// @notice Factory authorized to initialize each wallet clone.
    address public immutable factory;

    // ==================== State ====================

    /// @notice Account controlling the owner-only operations.
    address public owner;

    /// @notice Key authorized to submit bounded purchases.
    address public agent;

    /// @notice First Unix second at which the agent is inactive, or zero when revoked.
    uint64 public agentExpiry;

    /// @notice Wallet owner's current premium constraints.
    Limits public limits;

    /// @notice Maximum whole cover units per epoch for each model feed. Zero disables purchases.
    mapping(address index => uint128 maxCoverUnits) public modelCoverLimits;

    /// @notice Premium paid for purchases in each epoch, in USDC base units.
    mapping(uint256 epoch => uint256 premium) public premiumByEpoch;

    /// @notice Whole cover units already bought per epoch and model feed across every vault.
    mapping(uint256 epoch => mapping(address index => uint256 units)) public coveredUnitsByEpoch;

    /// @notice Premium paid under agent authorization in each epoch, in USDC base units.
    mapping(uint256 epoch => uint256 premium) public agentPremiumByEpoch;

    // ==================== Initialization ====================

    /// @notice Bind the implementation to its market and factory.
    /// @dev The implementation is locked. A fresh clone initializes its own storage.
    /// @param _coverMarket Shared cover market used for all wallet purchases.
    constructor(IVaneMarket _coverMarket) {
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
    /// @param _initialAgentExpiry Agent's expiry in Unix seconds. Ignored when the agent address is zero.
    /// @param _initialLimits Owner's initial epoch limits and agent purchase limits.
    /// @param _initialModelCoverLimits Initial cover caps by model feed.
    function initialize(
        address _walletOwner,
        address _initialAgent,
        uint64 _initialAgentExpiry,
        Limits calldata _initialLimits,
        ModelCoverLimit[] calldata _initialModelCoverLimits
    ) external {
        if (msg.sender != factory || owner != address(0) || _walletOwner == address(0)) {
            revert VaneWallet__InvalidInitialization();
        }

        owner = _walletOwner;
        _setAgent(_initialAgent, _initialAgentExpiry);
        _setLimits(_initialLimits);
        _setModelCoverLimits(_initialModelCoverLimits);
        Hedera.associate(address(usdc));

        emit WalletInitialized(_walletOwner, _initialAgent);
    }

    /// @notice Set the key allowed to submit bounded purchases and its expiry.
    /// @dev Only the owner can change the authorization. The zero address revokes it and clears the expiry.
    /// @param _newAgent Agent key, or zero to disable agent purchases.
    /// @param _newAgentExpiry Future Unix timestamp at which agent purchases stop, ignored on revocation.
    function setAgent(address _newAgent, uint64 _newAgentExpiry) external {
        _requireOwner();

        _setAgent(_newAgent, _newAgentExpiry);
    }

    /// @notice Set the premium limits that apply to future purchases.
    /// @dev Only the owner can change limits. Existing usage remains counted.
    /// @param _newLimits Replacement purchase bounds.
    function setLimits(Limits calldata _newLimits) external {
        _requireOwner();

        _setLimits(_newLimits);
    }

    /// @notice Update the per-epoch cover caps for the given model feeds.
    /// @dev Only the owner can update caps. Existing purchases still count toward the updated caps.
    /// @param _newModelCoverLimits Model feed addresses and their new caps. Zero disables purchases for a feed.
    function setModelCoverLimits(ModelCoverLimit[] calldata _newModelCoverLimits) external {
        _requireOwner();

        _setModelCoverLimits(_newModelCoverLimits);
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

    /// @notice Buy orders in one epoch within the wallet's premium budget and per-model cover caps.
    /// @dev The agent must be active and stay within its epoch allowance and each order's premium rate cap.
    ///      Owner purchases count toward the wallet budget. The market's token approval is cleared after purchase.
    /// @param _orders Orders to execute atomically.
    /// @return Identifiers of purchased positions.
    function buyCover(IVaneMarket.Order[] calldata _orders) external nonReentrant returns (uint256[] memory) {
        bool byAgent = msg.sender != owner;
        if (byAgent) {
            if (msg.sender != agent) revert VaneWallet__Unauthorized();
            if (block.timestamp >= agentExpiry) revert VaneWallet__AgentExpired();
        }
        if (_orders.length == 0) revert VaneWallet__EmptyBatch();

        Limits memory purchaseLimits = limits;
        uint256 epoch = _orders[0].epoch;
        uint256 premium = 0;
        uint256 units = 0;
        for (uint256 i; i < _orders.length; ++i) {
            IVaneMarket.Order calldata order = _orders[i];
            if (order.epoch != epoch) revert VaneWallet__EpochMismatch();

            uint256 covered = coveredUnitsByEpoch[epoch][order.index] + order.units;
            if (covered > modelCoverLimits[order.index]) revert VaneWallet__ModelCoverLimitExceeded(order.index);
            coveredUnitsByEpoch[epoch][order.index] = covered;

            (uint256 price, uint256 maximumPayout) = market.quote(order);
            if (price > order.maxPremium) {
                revert IVaneMarket.VaneMarket__PremiumLimitExceeded(price, order.maxPremium);
            }
            if (byAgent && price > Math.mulDiv(maximumPayout, purchaseLimits.maxPremiumRateBps, BASIS_POINTS)) {
                revert VaneWallet__PremiumRateExceeded(i);
            }

            premium += price;
            units += order.units;
        }

        uint256 totalPremium = premiumByEpoch[epoch] + premium;
        if (totalPremium > purchaseLimits.epochPremiumBudget) revert VaneWallet__BudgetExceeded();
        if (byAgent) {
            uint256 agentPremium = agentPremiumByEpoch[epoch] + premium;
            if (agentPremium > purchaseLimits.agentAllowance) revert VaneWallet__AgentAllowanceExceeded();
            agentPremiumByEpoch[epoch] = agentPremium;
        }

        premiumByEpoch[epoch] = totalPremium;

        emit CoverBought(epoch, premium, units, byAgent);

        SafeERC20.forceApprove(usdc, address(market), premium);
        uint256[] memory positionIds = market.buyCover(_orders);
        SafeERC20.forceApprove(usdc, address(market), 0);

        return positionIds;
    }

    // ==================== Internal functions ====================

    /// @notice Set the agent key and expiry together and emit the new authorization.
    /// @param _newAgent Agent key, or zero to disable agent purchases.
    /// @param _newAgentExpiry Future Unix timestamp at which agent purchases stop, ignored on revocation.
    function _setAgent(address _newAgent, uint64 _newAgentExpiry) private {
        if (_newAgent != address(0) && _newAgentExpiry <= block.timestamp) revert VaneWallet__InvalidAgentExpiry();

        uint64 expiry = _newAgent == address(0) ? 0 : _newAgentExpiry;
        agent = _newAgent;
        agentExpiry = expiry;

        emit AgentSet(_newAgent, expiry);
    }

    /// @notice Replace the configured purchase limits and emit them.
    /// @param _newLimits Replacement purchase bounds.
    function _setLimits(Limits calldata _newLimits) private {
        if (_newLimits.maxPremiumRateBps > BASIS_POINTS) revert VaneWallet__InvalidPremiumRate();

        limits = _newLimits;

        emit LimitsSet(_newLimits);
    }

    /// @notice Store the latest cover cap for each supplied model feed.
    /// @param _newModelCoverLimits Model feed addresses and their new caps.
    function _setModelCoverLimits(ModelCoverLimit[] calldata _newModelCoverLimits) private {
        for (uint256 i; i < _newModelCoverLimits.length; ++i) {
            ModelCoverLimit calldata modelLimit = _newModelCoverLimits[i];
            modelCoverLimits[modelLimit.index] = modelLimit.maxCoverUnits;

            emit ModelCoverLimitSet(modelLimit.index, modelLimit.maxCoverUnits);
        }
    }

    /// @notice Reject calls from accounts other than the wallet owner.
    function _requireOwner() private view {
        if (msg.sender != owner) revert VaneWallet__Unauthorized();
    }
}
