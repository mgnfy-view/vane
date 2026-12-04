// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IERC20 } from "@openzeppelin-contracts/token/ERC20/IERC20.sol";

import { IEpochClock } from "src/interfaces/IEpochClock.sol";
import { IVaneVault } from "src/interfaces/IVaneVault.sol";

/// @title IVaneMarket.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Sells fully collateralized cover and settles the completed interval.
interface IVaneMarket is IEpochClock {
    // ==================== Types ====================

    /// @notice Deployment parameters for sale, cover, and settlement windows.
    struct EpochConfig {
        /// @notice Nonzero Unix timestamp of the first sale window.
        uint64 firstSaleStart;
        /// @notice Length of sales in seconds, at most the cover duration.
        uint64 saleDuration;
        /// @notice Length of each averaging interval and the spacing between consecutive sales.
        uint64 coverDuration;
        /// @notice Length of the settlement window in seconds, strictly shorter than the cover duration.
        uint64 settlementDuration;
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
        /// @notice Calculated payout in USDC base units. Delivery can be deferred.
        uint256 payout;
        /// @notice Whether the payout has been calculated and released or reserved for retry.
        bool settled;
    }

    /// @notice Position registry and settlement progress for one vault and epoch.
    struct VaultEpoch {
        /// @notice Global identifiers of positions in sale order.
        uint256[] positionIds;
        /// @notice Next batch slot to examine.
        uint256 cursor;
        /// @notice Number of positions settled through any entry point.
        uint256 settledCount;
    }

    // ==================== Events ====================

    /// @notice A USDC-quoted feed was approved for new cover.
    /// @param _feed Registered feed.
    event FeedAdded(address indexed _feed);
    /// @notice A feed was disabled for new cover.
    /// @param _feed Removed feed.
    event FeedRemoved(address indexed _feed);
    /// @notice A new underwriter vault was registered and associated with USDC.
    /// @param _owner Owner of the registered vault.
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
    /// @notice The market settled a position and the vault delivered or reserved any nonzero payout.
    /// @param _positionId Global position identifier.
    /// @param _averagePrice Average index price used for settlement.
    /// @param _payout Calculated payout in USDC base units.
    event CoverSettled(uint256 indexed _positionId, uint256 _averagePrice, uint256 _payout);
    /// @notice All positions sold by this vault in the epoch were processed.
    /// @param _vault Registered underwriter vault.
    /// @param _epoch Target cover epoch.
    event EpochSettled(address indexed _vault, uint256 indexed _epoch);

    // ==================== Errors ====================

    /// @notice A dependency or policy input does not satisfy the contract's configuration constraints.
    error VaneMarket__InvalidConfiguration();
    /// @notice The feed address is zero or the feed is quoted in a different token.
    error VaneMarket__InvalidFeed();
    /// @notice The feed is already registered.
    error VaneMarket__FeedAlreadyExists();
    /// @notice The feed is absent from the registry.
    error VaneMarket__UnknownFeed();
    /// @notice The caller already has a registered vault.
    error VaneMarket__VaultAlreadyExists();
    /// @notice The address is not a vault deployed by this market.
    error VaneMarket__UnknownVault();
    /// @notice The purchase has no orders or the settlement limit is zero.
    error VaneMarket__EmptyBatch();
    /// @notice An order's premium exceeds its authorized maximum.
    /// @param _premium Total premium in USDC base units.
    /// @param _limit Configured bound for the operation.
    error VaneMarket__PremiumLimitExceeded(uint256 _premium, uint256 _limit);
    /// @notice The cover interval has not finished.
    error VaneMarket__CoverPeriodNotEnded();

    // ==================== Configuration ====================

    function addFeed(address _feed) external;
    function removeFeed(address _feed) external;

    // ==================== User actions ====================

    function createVault(address _pricer, uint64 _pricerExpiry) external returns (IVaneVault);
    function buyCover(Order[] calldata _orders) external returns (uint256[] memory);
    function settleBatch(address _vault, uint256 _epoch, uint256 _limit) external;
    function settlePosition(uint256 _id) external;

    // ==================== Views ====================

    function isFeed(address _feed) external view returns (bool);
    function feeds() external view returns (address[] memory);
    function vaults() external view returns (address[] memory);
    function quote(Order calldata _order) external view returns (uint256, uint256);
    function epochStatus(address _vault, uint256 _epoch) external view returns (uint256, uint256);
    function epochPositionAt(address _vault, uint256 _epoch, uint256 _index) external view returns (uint256);
    function positionAt(uint256 _id) external view returns (Position memory);
    function usdc() external view returns (IERC20);
    function firstSaleStart() external view returns (uint64);
    function saleDuration() external view returns (uint64);
    function coverDuration() external view returns (uint64);
    function settlementDuration() external view returns (uint64);
    function vaultOf(address _owner) external view returns (address);
    function isVault(address _vault) external view returns (bool);
}
