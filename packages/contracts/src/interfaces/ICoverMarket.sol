// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IERC20 } from "@openzeppelin-contracts/token/ERC20/IERC20.sol";

import { IEpochClock } from "src/interfaces/IEpochClock.sol";
import { IUnderwriterVault } from "src/interfaces/IUnderwriterVault.sol";

/// @title Cover market interface.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Sells fully collateralized cover and settles the completed interval.
interface ICoverMarket is IEpochClock {
    // ==================== Types ====================

    /// @notice Deployment parameters for sales, cover, and Hedera settlement.
    struct EpochConfig {
        /// @notice Unix timestamp of the first sale window.
        uint64 firstSaleStart;
        /// @notice Length of sales in seconds.
        uint64 saleDuration;
        /// @notice Length of the averaging interval in seconds.
        uint64 coverDuration;
        /// @notice Length of the settlement window in seconds.
        uint64 settlementDuration;
        /// @notice Maximum number of positions sold per vault and epoch.
        uint32 maxPositionsPerVault;
        /// @notice Gas reserved for the scheduled settlement transaction.
        uint32 settlementGasLimit;
    }

    /// @notice Purchase request and buyer's premium limit.
    struct Order {
        /// @notice Registered underwriter vault.
        address vault;
        /// @notice Price index used for settlement.
        address index;
        /// @notice Target epoch.
        uint256 epoch;
        /// @notice Average-price level where cover begins paying.
        uint128 strike;
        /// @notice Index level at which the payout reaches its cap.
        uint128 ceiling;
        /// @notice Whole cover units, each representing one million output tokens.
        uint128 units;
        /// @notice Maximum total premium authorized by the buyer, in USDC base units.
        uint256 maxPremium;
    }

    /// @notice Purchased terms and settlement result for one buyer.
    struct Position {
        /// @notice Purchasing address and payout recipient.
        address beneficiary;
        /// @notice Vault holding the payout reserve.
        address vault;
        /// @notice Price index used for settlement.
        address index;
        /// @notice Covered epoch.
        uint256 epoch;
        /// @notice Average-price level where cover begins paying.
        uint128 strike;
        /// @notice Index level at which the payout reaches its cap.
        uint128 ceiling;
        /// @notice Number of whole cover units.
        uint128 units;
        /// @notice Paid premium in USDC base units.
        uint256 premium;
        /// @notice Final payout in USDC base units after settlement.
        uint256 payout;
        /// @notice Whether the payout has been calculated and released or reserved for retry.
        bool settled;
    }

    // ==================== Events ====================

    /// @notice A new underwriter vault was registered and associated with USDC.
    /// @param _owner Owner of the vault or wallet.
    /// @param _vault Registered underwriter vault.
    /// @param _pricer Account authorized to post offers.
    event VaultCreated(address indexed _owner, address indexed _vault, address indexed _pricer);

    /// @notice A purchase locked collateral and collected the premium.
    /// @param _positionId Global position identifier.
    /// @param _beneficiary Original cover buyer and payout recipient.
    /// @param _vault Registered underwriter vault.
    /// @param _epoch Target cover epoch.
    /// @param _premium Total premium in USDC base units.
    /// @param _maximumPayout Maximum payout reserved for the position, in USDC base units.
    event CoverPurchased(
        uint256 indexed _positionId,
        address indexed _beneficiary,
        address indexed _vault,
        uint256 _epoch,
        uint256 _premium,
        uint256 _maximumPayout
    );

    /// @notice The market calculated and released the payout for a position.
    /// @param _positionId Global position identifier.
    /// @param _averagePrice Average index price used for settlement.
    /// @param _payout Calculated payout in USDC base units.
    event CoverSettled(uint256 indexed _positionId, uint256 _averagePrice, uint256 _payout);

    /// @notice All positions sold by this vault in the epoch were processed.
    /// @param _vault Registered underwriter vault.
    /// @param _epoch Target cover epoch.
    event EpochSettled(address indexed _vault, uint256 indexed _epoch);

    /// @notice Hedera accepted a settlement schedule.
    /// @param _vault Registered underwriter vault.
    /// @param _epoch Target cover epoch.
    /// @param _schedule Address of the new Hedera schedule.
    /// @param _expirySecond Earliest scheduled execution timestamp.
    event SettlementScheduled(address indexed _vault, uint256 indexed _epoch, address _schedule, uint256 _expirySecond);

    /// @notice The scheduled call could not be booked. Permissionless settlement remains available.
    /// @param _vault Registered underwriter vault.
    /// @param _epoch Target cover epoch.
    /// @param _responseCode Native Hedera response code, or zero if no response was available.
    event SettlementScheduleFailed(address indexed _vault, uint256 indexed _epoch, int64 _responseCode);

    // ==================== Errors ====================

    /// @notice A dependency or policy input does not satisfy the contract's configuration constraints.
    error CoverMarket__InvalidConfiguration();

    /// @notice The caller already has a registered vault.
    error CoverMarket__VaultAlreadyExists();

    /// @notice The address is not a vault deployed by this market.
    error CoverMarket__UnknownVault();

    /// @notice The purchase has no orders or the settlement limit is zero.
    error CoverMarket__EmptyBatch();

    /// @notice This vault has sold the maximum number of positions for the epoch.
    error CoverMarket__EpochCapacityReached();

    /// @notice An order's premium exceeds its authorized maximum.
    /// @param _premium Total premium in USDC base units.
    /// @param _limit Configured bound for the operation.
    error CoverMarket__PremiumLimitExceeded(uint256 _premium, uint256 _limit);

    /// @notice The cover interval has not finished.
    error CoverMarket__CoverPeriodNotEnded();

    /// @notice There are no positions, a schedule already exists, or cover has ended.
    error CoverMarket__ScheduleUnavailable();

    /// @notice The caller does not have the required role.
    error CoverMarket__Unauthorized();

    // ==================== User actions ====================

    function createVault(address _pricer) external returns (IUnderwriterVault);
    function buyCover(Order[] calldata _orders) external returns (uint256[] memory);
    function scheduleSettlement(address _vault, uint256 _epoch) external;
    function settleEpoch(address _vault, uint256 _epoch) external;
    function settleBatch(address _vault, uint256 _epoch, uint256 _limit) external;
    function settlePosition(uint256 _id) external;

    // ==================== Views ====================

    function epochTimes(uint256 _epoch) external view returns (uint256, uint256, uint256, uint256);
    function quote(Order calldata _order) external view returns (uint256, uint256);
    function epochStatus(address _vault, uint256 _epoch) external view returns (uint256, uint256, address);
    function epochPositionAt(address _vault, uint256 _epoch, uint256 _index) external view returns (uint256);
    function positionAt(uint256 _id) external view returns (Position memory);
    function usdc() external view returns (IERC20);
    function firstSaleStart() external view returns (uint64);
    function saleDuration() external view returns (uint64);
    function coverDuration() external view returns (uint64);
    function settlementDuration() external view returns (uint64);
    function maxPositionsPerVault() external view returns (uint32);
    function settlementGasLimit() external view returns (uint32);
    function vaultOf(address _owner) external view returns (address);
    function isVault(address _vault) external view returns (bool);
}
