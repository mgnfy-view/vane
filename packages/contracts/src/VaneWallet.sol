// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IERC20 } from "@openzeppelin-contracts/token/ERC20/IERC20.sol";

import { SafeERC20 } from "@openzeppelin-contracts/token/ERC20/utils/SafeERC20.sol";
import { ReentrancyGuard } from "@openzeppelin-contracts/utils/ReentrancyGuard.sol";
import { Math } from "@openzeppelin-contracts/utils/math/Math.sol";

import { IVaneMarket } from "src/interfaces/IVaneMarket.sol";
import { IVaneWallet } from "src/interfaces/IVaneWallet.sol";

import { Hedera } from "src/libraries/Hedera.sol";

/// @title VaneWallet.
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

    /// @notice Wallet owner's current purchase constraints.
    Limits public limits;

    /// @notice Explicit cover cap overrides by model feed.
    mapping(address feed => CoverCap cap) public coverCaps;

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

    /// @notice Set up one clone and associate it with native USDC.
    /// @dev Only the factory can initialize a wallet, before it has an owner.
    /// @param _walletOwner Owner and withdrawal beneficiary.
    /// @param _initialAgent Initial key authorized to buy cover.
    /// @param _initialAgentExpiry Agent's expiry in Unix seconds. Ignored when the agent address is zero.
    /// @param _initialLimits Owner's initial epoch budget, agent limits, and default per-feed cap.
    /// @param _initialCoverCaps Optional initial cap overrides by model feed.
    function initialize(
        address _walletOwner,
        address _initialAgent,
        uint64 _initialAgentExpiry,
        Limits calldata _initialLimits,
        CoverCapInput[] calldata _initialCoverCaps
    ) external {
        if (msg.sender != factory || owner != address(0) || _walletOwner == address(0)) {
            revert VaneWallet__InvalidInitialization();
        }

        owner = _walletOwner;
        _setAgent(_initialAgent, _initialAgentExpiry);
        _setLimits(_initialLimits);
        _setCoverCaps(_initialCoverCaps);
        Hedera.associate(address(usdc));

        // Setting the owner prevents another initialization before token association.
        // forge-lint: disable-next-line(reentrancy-events)
        emit WalletInitialized(_walletOwner, _initialAgent);
    }

    // ==================== Configuration ====================

    /// @notice Set the key allowed to submit bounded purchases and its expiry.
    /// @dev Only the owner can change the authorization. The zero address revokes it and clears the expiry.
    /// @param _newAgent Agent key, or zero to disable agent purchases.
    /// @param _newAgentExpiry Future Unix timestamp at which agent purchases stop, ignored on revocation.
    function setAgent(address _newAgent, uint64 _newAgentExpiry) external {
        _requireOwner();

        _setAgent(_newAgent, _newAgentExpiry);
    }

    /// @notice Set the premium limits and default per-feed cap that apply to future purchases.
    /// @dev Only the owner can change limits. Existing usage remains counted.
    /// @param _newLimits Replacement purchase bounds.
    function setLimits(Limits calldata _newLimits) external {
        _requireOwner();

        _setLimits(_newLimits);
    }

    /// @notice Set explicit per-epoch cover caps for the supplied model feeds.
    /// @dev Only the owner can update caps. Existing purchases still count toward the updated caps.
    /// @param _newCaps Model feed addresses and their new caps. Zero disables purchases for a feed.
    function setCoverCaps(CoverCapInput[] calldata _newCaps) external {
        _requireOwner();

        _setCoverCaps(_newCaps);
    }

    /// @notice Clear explicit caps so registered feeds use the wallet default.
    /// @dev Only the owner can clear caps. Existing purchases still count toward the effective cap.
    /// @param _feeds Model feed addresses whose overrides should be cleared.
    function clearCoverCaps(address[] calldata _feeds) external {
        _requireOwner();

        for (uint256 i; i < _feeds.length; ++i) {
            address feed = _feeds[i];
            delete coverCaps[feed];

            emit CoverCapSet(feed, false, 0);
        }
    }

    // ==================== User actions ====================

    /// @notice Return USDC to the wallet owner.
    /// @dev Only the owner can call it, and the owner is the recipient.
    /// @param _amount Amount to withdraw, in USDC base units.
    function withdraw(uint256 _amount) external nonReentrant {
        _requireOwner();

        SafeERC20.safeTransfer(usdc, owner, _amount);

        // The guarded withdrawal emits after the owner receives the funds.
        // forge-lint: disable-next-line(reentrancy-events)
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
            // Agent authority ends at its configured Unix expiry.
            // forge-lint: disable-next-line(block-timestamp)
            if (block.timestamp >= agentExpiry) revert VaneWallet__AgentExpired();
        }
        if (_orders.length == 0) revert VaneWallet__EmptyBatch();

        Limits memory purchaseLimits = limits;
        uint256 epoch = _orders[0].epoch;
        uint256 premium = 0;
        uint256 units = 0;
        for (uint256 i; i < _orders.length; ++i) {
            IVaneMarket.Order calldata order = _orders[i];
            // The batch shares one epoch budget.
            // forge-lint: disable-next-line(require-revert-in-loop)
            if (order.epoch != epoch) revert VaneWallet__EpochMismatch();

            _recordCoverUnits(epoch, order.index, order.units);

            // The caller supplies the orders, and each order needs its own quote.
            // forge-lint: disable-next-line(calls-loop)
            (uint256 price, uint256 maximumPayout) = market.quote(order);
            if (price > order.maxPremium) {
                // A price above the caller's limit invalidates the atomic batch.
                // forge-lint: disable-next-line(require-revert-in-loop)
                revert IVaneMarket.VaneMarket__PremiumLimitExceeded(price, order.maxPremium);
            }
            if (byAgent && price > Math.mulDiv(maximumPayout, purchaseLimits.maxPremiumRateBps, BASIS_POINTS)) {
                // Every agent order must satisfy the wallet's premium rate cap.
                // forge-lint: disable-next-line(require-revert-in-loop)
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

        // The preceding quote and feed lookups are read-only.
        // forge-lint: disable-next-line(reentrancy-events)
        emit CoverBought(epoch, premium, units, byAgent);

        SafeERC20.forceApprove(usdc, address(market), premium);
        uint256[] memory positionIds = market.buyCover(_orders);
        SafeERC20.forceApprove(usdc, address(market), 0);

        return positionIds;
    }

    // ==================== Internal functions ====================

    /// @notice Count the order's cover units against the effective cap for its feed and epoch.
    /// @param _epoch Epoch covered by the order.
    /// @param _feed Feed covered by the order.
    /// @param _units Whole cover units requested.
    function _recordCoverUnits(uint256 _epoch, address _feed, uint128 _units) private {
        uint256 used = coveredUnitsByEpoch[_epoch][_feed];
        uint256 covered = used + _units;
        (uint128 cap,) = _capFor(_feed);
        // Exceeding the feed cap invalidates the atomic batch.
        // forge-lint: disable-next-line(require-revert-in-loop)
        if (covered > cap) revert VaneWallet__ModelCoverLimitExceeded(_feed, used, _units, cap);

        coveredUnitsByEpoch[_epoch][_feed] = covered;
    }

    /// @notice Resolve a feed's override or its default cap.
    /// @param _feed Model feed address.
    /// @return Effective cap in whole cover units per epoch.
    /// @return Whether the cap is an explicit override.
    function _capFor(address _feed) private view returns (uint128, bool) {
        CoverCap memory cap = coverCaps[_feed];
        if (cap.explicit) return (cap.units, true);

        // The default cap requires a read-only membership check for the requested feed.
        // forge-lint: disable-next-line(calls-loop)
        return (market.isFeed(_feed) ? limits.defaultCoverUnits : 0, false);
    }

    /// @notice Set the agent key and expiry together and emit the new authorization.
    /// @param _newAgent Agent key, or zero to disable agent purchases.
    /// @param _newAgentExpiry Future Unix timestamp at which agent purchases stop, ignored on revocation.
    function _setAgent(address _newAgent, uint64 _newAgentExpiry) private {
        // A new agent's Unix expiry must be in the future on the chain clock.
        // forge-lint: disable-next-line(block-timestamp)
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

    /// @notice Store an explicit cover cap for each supplied model feed.
    /// @param _newCaps Model feed addresses and their new explicit caps.
    function _setCoverCaps(CoverCapInput[] calldata _newCaps) private {
        for (uint256 i; i < _newCaps.length; ++i) {
            CoverCapInput calldata cap = _newCaps[i];
            coverCaps[cap.feed] = CoverCap(true, cap.units);

            emit CoverCapSet(cap.feed, true, cap.units);
        }
    }

    /// @notice Reject calls from accounts other than the wallet owner.
    function _requireOwner() private view {
        if (msg.sender != owner) revert VaneWallet__Unauthorized();
    }

    // ==================== External views ====================

    /// @notice Resolve the cap used to check purchases for a model feed.
    /// @dev An override takes precedence. The default applies to registered feeds. Purchases also require registration.
    /// @param _feed Model feed address.
    /// @return Effective cap in whole cover units per epoch.
    /// @return Whether the cap is an explicit override.
    function capFor(address _feed) external view returns (uint128, bool) {
        return _capFor(_feed);
    }
}
