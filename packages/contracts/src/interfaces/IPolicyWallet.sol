// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IERC20 } from "@openzeppelin-contracts/token/ERC20/IERC20.sol";

import { ICoverMarket } from "src/interfaces/ICoverMarket.sol";

/// @title Policy wallet interface.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Holds a user's USDC and limits the authority of an authorized buying agent.
interface IPolicyWallet {
    // ==================== Types ====================

    /// @notice Wallet owner constraints shared by all orders in one cover epoch.
    struct Limits {
        /// @notice Aggregate premium budget in USDC base units.
        uint128 epochPremiumBudget;
        /// @notice Declared whole compute units for one epoch. Cover is capped at 120% of this value.
        uint128 declaredUsage;
        /// @notice Maximum batch premium for either caller, in USDC base units.
        uint128 maxPremiumPerCall;
        /// @notice Largest batch premium the agent may execute, in USDC base units.
        uint128 approvalThreshold;
    }

    /// @notice Aggregate premiums and covered units purchased in one epoch.
    struct Usage {
        /// @notice Total premium in USDC base units.
        uint256 premium;
        /// @notice Total whole cover units.
        uint256 units;
    }

    // ==================== Events ====================

    /// @notice A clone was initialized for the owner and associated with USDC.
    /// @param _owner Owner of the vault or wallet.
    /// @param _agent Key authorized to buy within the owner's limits.
    event WalletInitialized(address indexed _owner, address indexed _agent);

    /// @notice The wallet's authorized agent was set.
    /// @param _agent Key authorized to buy within the owner's limits.
    event AgentSet(address indexed _agent);

    /// @notice The wallet's purchase limits were updated.
    /// @param _limits Configured risk or purchase bounds.
    event LimitsSet(Limits _limits);

    /// @notice A wallet completed a purchase batch and recorded its consumption.
    /// @param _epoch Target cover epoch.
    /// @param _premium Total premium in USDC base units.
    /// @param _units Number of whole cover units.
    event CoverBought(uint256 indexed _epoch, uint256 _premium, uint256 _units);

    /// @notice The wallet returned USDC to its owner.
    /// @param _amount Amount recorded or transferred, in base units.
    event Withdrawn(uint256 _amount);

    // ==================== Errors ====================

    /// @notice The caller does not have the required role.
    error PolicyWallet__Unauthorized();

    /// @notice Only the factory may initialize an unused clone for a nonzero owner.
    error PolicyWallet__InvalidInitialization();

    /// @notice The purchase has no orders or the settlement limit is zero.
    error PolicyWallet__EmptyBatch();

    /// @notice Orders in a wallet batch must use the same epoch.
    error PolicyWallet__EpochMismatch();

    /// @notice The purchase would exceed the wallet's epoch premium budget.
    error PolicyWallet__BudgetExceeded();

    /// @notice The purchase would exceed 120% of the owner's declared usage.
    error PolicyWallet__UsageExceeded();

    /// @notice The batch premium exceeds the wallet's per-call limit.
    error PolicyWallet__PurchaseLimitExceeded();

    /// @notice The wallet owner must submit this batch because it exceeds the agent threshold.
    error PolicyWallet__OwnerApprovalRequired();

    // ==================== Configuration ====================

    function initialize(address _walletOwner, address _initialAgent, Limits calldata _initialLimits) external;
    function setAgent(address _newAgent) external;
    function setLimits(Limits calldata _newLimits) external;

    // ==================== User actions ====================

    function withdraw(uint256 _amount) external;
    function buyCover(ICoverMarket.Order[] calldata _orders) external returns (uint256[] memory);

    // ==================== Views ====================

    function market() external view returns (ICoverMarket);
    function usdc() external view returns (IERC20);
    function factory() external view returns (address);
    function owner() external view returns (address);
    function agent() external view returns (address);
    function limits() external view returns (uint128, uint128, uint128, uint128);
    function usageByEpoch(uint256 _epoch) external view returns (uint256, uint256);
}
