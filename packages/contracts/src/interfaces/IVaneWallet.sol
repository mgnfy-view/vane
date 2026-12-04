// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IERC20 } from "@openzeppelin-contracts/token/ERC20/IERC20.sol";

import { IVaneMarket } from "src/interfaces/IVaneMarket.sol";

/// @title Policy wallet interface.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Holds a user's USDC and limits the authority of an authorized buying agent.
interface IVaneWallet {
    // ==================== Types ====================

    /// @notice Wallet-wide budget and agent purchase limits.
    struct Limits {
        /// @notice Aggregate premium budget in USDC base units.
        uint128 epochPremiumBudget;
        /// @notice Maximum total premium the agent may spend in one epoch, in USDC base units.
        uint128 agentAllowance;
        /// @notice Largest premium the agent may pay per order, in basis points of its maximum payout.
        uint16 maxPremiumRateBps;
    }

    /// @notice Cover units the wallet may buy for one model in each epoch.
    struct ModelCoverLimit {
        /// @notice Address of the model's price feed.
        address index;
        /// @notice Maximum whole cover units per epoch, or zero to disable purchases.
        uint128 maxCoverUnits;
    }

    // ==================== Events ====================

    /// @notice A clone was initialized for the owner and associated with USDC.
    /// @param _owner Owner of the vault or wallet.
    /// @param _agent Key authorized to buy within the owner's limits.
    event WalletInitialized(address indexed _owner, address indexed _agent);
    /// @notice The wallet's authorized agent and expiry were set.
    /// @param _agent Key authorized to buy within the owner's limits.
    /// @param _agentExpiry First Unix second at which the key is inactive, or zero when revoked.
    event AgentSet(address indexed _agent, uint64 _agentExpiry);
    /// @notice The wallet's purchase limits were updated.
    /// @param _limits Configured risk or purchase bounds.
    event LimitsSet(Limits _limits);
    /// @notice The wallet's cover cap for a model was set.
    /// @param _index Address of the model's price feed.
    /// @param _maxCoverUnits Maximum whole cover units per epoch.
    event ModelCoverLimitSet(address indexed _index, uint128 _maxCoverUnits);
    /// @notice A wallet completed a purchase batch and recorded its consumption.
    /// @param _epoch Target cover epoch.
    /// @param _premium Total premium in USDC base units.
    /// @param _units Number of whole cover units.
    /// @param _byAgent Whether the purchase used agent authorization.
    event CoverBought(uint256 indexed _epoch, uint256 _premium, uint256 _units, bool _byAgent);
    /// @notice The wallet returned USDC to its owner.
    /// @param _amount Amount recorded or transferred, in base units.
    event Withdrawn(uint256 _amount);

    // ==================== Errors ====================

    /// @notice The caller does not have the required role.
    error VaneWallet__Unauthorized();
    /// @notice Only the factory may initialize an unused clone for a nonzero owner.
    error VaneWallet__InvalidInitialization();
    /// @notice An enabled agent must have a future expiry.
    error VaneWallet__InvalidAgentExpiry();
    /// @notice The caller's agent authorization has expired.
    error VaneWallet__AgentExpired();
    /// @notice The purchase has no orders or the settlement limit is zero.
    error VaneWallet__EmptyBatch();
    /// @notice Orders in a wallet batch must use the same epoch.
    error VaneWallet__EpochMismatch();
    /// @notice The purchase would exceed the wallet's epoch premium budget.
    error VaneWallet__BudgetExceeded();
    /// @notice The purchase would exceed the wallet's cap for this model in the epoch.
    /// @param _index Address of the model's price feed.
    error VaneWallet__ModelCoverLimitExceeded(address _index);
    /// @notice The purchase would exceed the agent's premium allowance for the epoch.
    error VaneWallet__AgentAllowanceExceeded();
    /// @notice An agent premium-rate limit cannot exceed 100% of the maximum payout.
    error VaneWallet__InvalidPremiumRate();
    /// @notice The wallet owner must submit this order because it exceeds the agent premium-rate limit.
    /// @param _orderIndex Zero-based index of the order in the batch.
    error VaneWallet__PremiumRateExceeded(uint256 _orderIndex);

    // ==================== Configuration ====================

    function initialize(
        address _walletOwner,
        address _initialAgent,
        uint64 _initialAgentExpiry,
        Limits calldata _initialLimits,
        ModelCoverLimit[] calldata _initialModelCoverLimits
    ) external;
    function setAgent(address _newAgent, uint64 _newAgentExpiry) external;
    function setLimits(Limits calldata _newLimits) external;
    function setModelCoverLimits(ModelCoverLimit[] calldata _newModelCoverLimits) external;

    // ==================== User actions ====================

    function withdraw(uint256 _amount) external;
    function buyCover(IVaneMarket.Order[] calldata _orders) external returns (uint256[] memory);

    // ==================== Views ====================

    function market() external view returns (IVaneMarket);
    function usdc() external view returns (IERC20);
    function factory() external view returns (address);
    function owner() external view returns (address);
    function agent() external view returns (address);
    function agentExpiry() external view returns (uint64);
    function limits() external view returns (uint128, uint128, uint16);
    function modelCoverLimits(address _index) external view returns (uint128);
    function premiumByEpoch(uint256 _epoch) external view returns (uint256);
    function agentPremiumByEpoch(uint256 _epoch) external view returns (uint256);
    function coveredUnitsByEpoch(uint256 _epoch, address _index) external view returns (uint256);
}
