// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IERC20 } from "@openzeppelin-contracts/token/ERC20/IERC20.sol";
import { IERC20Metadata } from "@openzeppelin-contracts/token/ERC20/extensions/IERC20Metadata.sol";

import { Ownable } from "@openzeppelin-contracts/access/Ownable.sol";
import { Ownable2Step } from "@openzeppelin-contracts/access/Ownable2Step.sol";
import { SafeERC20 } from "@openzeppelin-contracts/token/ERC20/utils/SafeERC20.sol";
import { ReentrancyGuard } from "@openzeppelin-contracts/utils/ReentrancyGuard.sol";
import { Math } from "@openzeppelin-contracts/utils/math/Math.sol";
import { EnumerableSet } from "@openzeppelin-contracts/utils/structs/EnumerableSet.sol";

import { IVaneFeed } from "src/interfaces/IVaneFeed.sol";
import { IVaneMarket } from "src/interfaces/IVaneMarket.sol";
import { IVaneVault } from "src/interfaces/IVaneVault.sol";

import { VaneVault } from "src/VaneVault.sol";

/// @title VaneMarket.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Sells fully collateralized cover and settles the completed interval.
/// @dev All vaults use one epoch clock. The purchasing address pays the premium and receives the payout.
contract VaneMarket is IVaneMarket, Ownable2Step, ReentrancyGuard {
    // ==================== Immutables ====================

    /// @notice Native USDC token facade.
    IERC20 public immutable usdc;

    /// @notice Start of the market's first sale window.
    uint64 public immutable firstSaleStart;

    /// @notice Length of sales in seconds.
    uint64 public immutable saleDuration;

    /// @notice Length of each averaging interval and the spacing between consecutive sales, in seconds.
    uint64 public immutable coverDuration;

    /// @notice Length of the settlement phase in seconds.
    uint64 public immutable settlementDuration;

    // ==================== State ====================

    /// @notice Registered vault for an underwriter owner.
    mapping(address owner => address vault) public vaultOf;

    /// @notice Whether the market deployed and associated the vault.
    mapping(address vault => bool registered) public isVault;

    /// @notice Position list and settlement progress for each vault and epoch.
    mapping(address vault => mapping(uint256 epoch => VaultEpoch batch)) private batches;

    /// @notice Positions indexed by their market-wide identifiers.
    Position[] private positions;

    /// @notice Feeds approved for new cover by the market owner.
    EnumerableSet.AddressSet private registeredFeeds;

    /// @notice Vaults registered by this market, in creation order.
    address[] private registeredVaults;

    // ==================== Initialization ====================

    /// @notice Bind the market to six-decimal USDC and one repeating epoch clock.
    /// @dev The deployer owns the feed registry. The first sale starts at a nonzero timestamp and durations are positive.
    ///      Sales cannot overlap, and the capital window closes between settlements.
    /// @param _token Native USDC token facade.
    /// @param _config Epoch boundaries.
    constructor(IERC20 _token, EpochConfig memory _config) Ownable(msg.sender) {
        if (
            address(_token) == address(0) || IERC20Metadata(address(_token)).decimals() != 6
                || _config.firstSaleStart == 0 || _config.saleDuration == 0 || _config.settlementDuration == 0
                || _config.saleDuration > _config.coverDuration || _config.settlementDuration >= _config.coverDuration
        ) revert VaneMarket__InvalidConfiguration();

        usdc = _token;
        firstSaleStart = _config.firstSaleStart;
        saleDuration = _config.saleDuration;
        coverDuration = _config.coverDuration;
        settlementDuration = _config.settlementDuration;
    }

    // ==================== Configuration ====================

    /// @notice Approve a feed for new cover.
    /// @dev Only the market owner can add feeds. The feed must report the market's USDC address as its quote token.
    /// @param _feed Feed to register.
    function addFeed(address _feed) external {
        _checkOwner();
        if (_feed == address(0) || IVaneFeed(_feed).quoteToken() != address(usdc)) revert VaneMarket__InvalidFeed();
        if (!EnumerableSet.add(registeredFeeds, _feed)) revert VaneMarket__FeedAlreadyExists();

        emit FeedAdded(_feed);
    }

    /// @notice Disable a feed for new cover.
    /// @dev Only the market owner can remove feeds. Existing positions still settle against this feed.
    /// @param _feed Feed to remove.
    function removeFeed(address _feed) external {
        _checkOwner();
        if (!EnumerableSet.remove(registeredFeeds, _feed)) revert VaneMarket__UnknownFeed();

        emit FeedRemoved(_feed);
    }

    // ==================== User actions ====================

    /// @notice Create and associate one USDC vault for the caller.
    /// @dev The caller is the vault owner. Failure to associate rolls back registration.
    /// @param _pricer Account authorized to post offers.
    /// @param _pricerExpiry Future Unix timestamp at which the pricer loses its authority.
    /// @return Registered vault.
    function createVault(address _pricer, uint64 _pricerExpiry) external nonReentrant returns (IVaneVault) {
        if (vaultOf[msg.sender] != address(0)) revert VaneMarket__VaultAlreadyExists();

        VaneVault vault = new VaneVault(usdc, msg.sender, _pricer, _pricerExpiry);
        vaultOf[msg.sender] = address(vault);
        isVault[address(vault)] = true;
        registeredVaults.push(address(vault));
        vault.associateToken();
        // The creation guard stays active during token association.
        // forge-lint: disable-next-line(reentrancy-events)
        emit VaultCreated(msg.sender, address(vault), _pricer);

        return vault;
    }

    /// @notice Buy several orders atomically using the caller's USDC.
    /// @dev Each order locks collateral before transferring premium. The caller receives all payouts.
    /// @param _orders Orders to execute atomically.
    /// @return Identifiers of purchased positions, in order.
    function buyCover(Order[] calldata _orders) external nonReentrant returns (uint256[] memory) {
        if (_orders.length == 0) revert VaneMarket__EmptyBatch();

        uint256[] memory positionIds = new uint256[](_orders.length);
        for (uint256 i; i < _orders.length; ++i) {
            positionIds[i] = _buy(_orders[i], msg.sender);
        }

        return positionIds;
    }

    /// @notice Settle part of a matured vault epoch with a caller-selected step limit.
    /// @dev Anyone can call from cover end onward, including after the capital withdrawal window closes.
    ///      The cursor advances over settled positions as well as newly processed positions.
    /// @param _vault Registered underwriter vault.
    /// @param _epoch Target cover epoch.
    /// @param _limit Maximum number of position slots to examine.
    function settleBatch(address _vault, uint256 _epoch, uint256 _limit) external nonReentrant {
        if (_limit == 0) revert VaneMarket__EmptyBatch();
        VaneVault underwriter = _registeredVault(_vault);
        (uint256 start, uint256 end) = _settlementInterval(_epoch);

        VaultEpoch storage batch = batches[_vault][_epoch];
        uint256 cursor = batch.cursor;
        uint256 stop = cursor + Math.min(_limit, batch.positionIds.length - cursor);
        if (cursor == stop) return;
        batch.cursor = stop;

        for (uint256 i = cursor; i < stop; ++i) {
            uint256 id = batch.positionIds[i];
            if (!positions[id].settled) _settlePosition(underwriter, batch, id, start, end);
        }
    }

    /// @notice Settle one matured position independently of its batch.
    /// @dev Anyone can call from cover end onward. Repeated settlement of the same position has no effect.
    /// @param _id Global position identifier.
    function settlePosition(uint256 _id) external nonReentrant {
        Position storage position = positions[_id];
        if (position.settled) return;

        (uint256 start, uint256 end) = _settlementInterval(position.epoch);
        VaultEpoch storage batch = batches[position.vault][position.epoch];
        _settlePosition(VaneVault(payable(position.vault)), batch, _id, start, end);
    }

    // ==================== Internal functions ====================

    /// @notice Lock collateral, record the position, and collect the premium.
    /// @param _order Purchase terms and the buyer's premium limit.
    /// @param _beneficiary Original cover buyer and payout recipient.
    /// @return Identifier of the new position.
    function _buy(Order calldata _order, address _beneficiary) private returns (uint256) {
        VaneVault vault = _registeredVault(_order.vault);

        // The buyer supplies the orders, and each order must lock its own collateral.
        // forge-lint: disable-start(calls-loop)
        (uint256 premium, uint256 maximumPayout) =
            vault.lockExposure(_order.epoch, _order.index, _order.strike, _order.ceiling, _order.units);
        // forge-lint: disable-end(calls-loop)
        // A price above the buyer's limit invalidates the atomic batch.
        // forge-lint: disable-next-line(require-revert-in-loop)
        if (premium > _order.maxPremium) revert VaneMarket__PremiumLimitExceeded(premium, _order.maxPremium);

        uint256 id = positions.length;
        positions.push(
            Position(
                _beneficiary,
                _order.vault,
                _order.index,
                _order.epoch,
                _order.strike,
                _order.ceiling,
                _order.units,
                premium,
                0,
                false
            )
        );
        batches[_order.vault][_order.epoch].positionIds.push(id);
        SafeERC20.safeTransferFrom(usdc, _beneficiary, _order.vault, premium);
        // The guarded purchase emits only after collecting the premium.
        // forge-lint: disable-next-line(reentrancy-events)
        emit CoverPurchased(id, _beneficiary, _order.vault, _order.epoch, premium, maximumPayout);

        return id;
    }

    /// @notice Calculate the capped payout then release the position's reserve.
    /// @dev Mark the position settled before sending USDC through the vault.
    /// @param _vault Registered underwriter vault.
    /// @param _batch Storage for the vault epoch's positions and settlement progress.
    /// @param _id Global position identifier.
    /// @param _start Inclusive start of cover in Unix seconds.
    /// @param _end Exclusive end of cover in Unix seconds.
    function _settlePosition(VaneVault _vault, VaultEpoch storage _batch, uint256 _id, uint256 _start, uint256 _end)
        private
    {
        Position storage position = positions[_id];
        // Each position has its own feed, and settleBatch caps the number of positions per call.
        // forge-lint: disable-next-line(calls-loop)
        uint256 average = IVaneFeed(position.index).averagePrice(_start, _end);
        uint256 spread = position.ceiling - position.strike;
        uint256 payout = average > position.strike ? Math.min(average - position.strike, spread) * position.units : 0;

        position.settled = true;
        position.payout = payout;
        ++_batch.settledCount;
        // The preceding feed call is read-only.
        // forge-lint: disable-next-line(reentrancy-events)
        if (_batch.settledCount == _batch.positionIds.length) emit EpochSettled(position.vault, position.epoch);
        // Both settlement entry points are guarded. The position is settled before the call, and the batch is bounded.
        // forge-lint: disable-next-line(reentrancy-no-eth, calls-loop)
        _vault.releaseExposure(position.index, position.beneficiary, spread * position.units, payout);
        // The guarded settlement emits after the vault pays or records the deferred payout.
        // forge-lint: disable-next-line(reentrancy-events)
        emit CoverSettled(_id, average, payout);
    }

    /// @notice Read the completed cover interval, rejecting early settlement.
    /// @param _epoch Target cover epoch.
    /// @return Inclusive start timestamp.
    /// @return Exclusive end timestamp.
    function _settlementInterval(uint256 _epoch) private view returns (uint256, uint256) {
        (, uint256 start, uint256 end,) = epochTimes(_epoch);
        // Settlement requires a complete interval on the index clock.
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp < end) revert VaneMarket__CoverPeriodNotEnded();

        return (start, end);
    }

    /// @notice Resolve a vault that was deployed and associated by the market.
    /// @param _vault Registered underwriter vault.
    /// @return Registered vault.
    function _registeredVault(address _vault) private view returns (VaneVault) {
        // An unknown vault invalidates the entire purchase batch.
        // forge-lint: disable-next-line(require-revert-in-loop)
        if (!isVault[_vault]) revert VaneMarket__UnknownVault();

        return VaneVault(payable(_vault));
    }

    // ==================== External views ====================

    /// @notice Check if the feed is approved for new cover.
    /// @param _feed Feed address to look up.
    /// @return Whether the feed is registered.
    function isFeed(address _feed) external view returns (bool) {
        return EnumerableSet.contains(registeredFeeds, _feed);
    }

    /// @notice Read all feeds currently approved for new cover.
    /// @dev Removing a feed can change the order of the remaining entries.
    /// @return Registered feed addresses.
    function feeds() external view returns (address[] memory) {
        return EnumerableSet.values(registeredFeeds);
    }

    /// @notice Read all vaults created by this market.
    /// @return Registered vault addresses in creation order.
    function vaults() external view returns (address[] memory) {
        return registeredVaults;
    }

    /// @notice Find the epoch currently open for buying cover.
    /// @dev The sale includes its start and excludes the start of cover.
    /// @return Whether any sale window is open.
    /// @return The zero-based epoch on sale, or zero when closed.
    function currentSaleEpoch() external view returns (bool, uint256) {
        uint256 timestamp = block.timestamp;
        // Market sales open at the configured Unix timestamp.
        // forge-lint: disable-next-line(block-timestamp)
        if (timestamp < firstSaleStart) return (false, 0);

        uint256 elapsed = timestamp - firstSaleStart;
        // The sale window repeats on the market's chain-time schedule.
        // forge-lint: disable-next-line(block-timestamp)
        if (elapsed % coverDuration >= saleDuration) return (false, 0);

        return (true, elapsed / coverDuration);
    }

    /// @notice Check whether the market is before the first sale or in any epoch's settlement window.
    /// @dev Settlement windows repeat at every cover end, including while the next epoch is covered.
    /// @return Whether the clock allows vault withdrawals, subject to reserve checks.
    function isCapitalWindowOpen() external view returns (bool) {
        uint256 timestamp = block.timestamp;
        // Withdrawals are open before the first scheduled sale starts.
        // forge-lint: disable-next-line(block-timestamp)
        if (timestamp < firstSaleStart) return true;

        (,, uint256 firstCoverEnd,) = epochTimes(0);

        // Capital windows during active epochs follow settlement boundaries in chain time.
        // forge-lint: disable-next-line(block-timestamp)
        return timestamp >= firstCoverEnd && (timestamp - firstCoverEnd) % coverDuration < settlementDuration;
    }

    /// @notice Read the premium and required collateral for a proposed order.
    /// @dev Checks the vault's sellable capacity. Purchase also enforces the order's maximum premium.
    /// @param _order Purchase terms and the buyer's premium limit.
    /// @return Total premium in USDC base units.
    /// @return Maximum payout in USDC base units.
    function quote(Order calldata _order) external view returns (uint256, uint256) {
        VaneVault vault = _registeredVault(_order.vault);

        return vault.quote(_order.epoch, _order.index, _order.strike, _order.ceiling, _order.units);
    }

    /// @notice Read a vault's position counts for an epoch.
    /// @param _vault Registered underwriter vault.
    /// @param _epoch Target cover epoch.
    /// @return Number of positions sold.
    /// @return Number of positions settled.
    function epochStatus(address _vault, uint256 _epoch) external view returns (uint256, uint256) {
        VaultEpoch storage batch = batches[_vault][_epoch];

        return (batch.positionIds.length, batch.settledCount);
    }

    /// @notice Look up a sold position in a vault and epoch.
    /// @param _vault Registered underwriter vault.
    /// @param _epoch Target cover epoch.
    /// @param _index Zero-based position offset within the vault epoch.
    /// @return Global position identifier.
    function epochPositionAt(address _vault, uint256 _epoch, uint256 _index) external view returns (uint256) {
        return batches[_vault][_epoch].positionIds[_index];
    }

    /// @notice Read a position's terms and settlement status.
    /// @param _id Global position identifier.
    /// @return Position data, including the calculated payout after settlement even if delivery was deferred.
    function positionAt(uint256 _id) external view returns (Position memory) {
        return positions[_id];
    }

    // ==================== Public views ====================

    /// @notice Read the boundaries of an epoch.
    /// @dev Each window includes its start and excludes its end. The next cover starts when this cover ends.
    /// @param _epoch Target cover epoch.
    /// @return Start of sales.
    /// @return End of sales and start of cover.
    /// @return End of cover and start of the capital withdrawal window.
    /// @return End of the capital withdrawal window. Positions remain eligible for settlement afterward.
    function epochTimes(uint256 _epoch) public view returns (uint256, uint256, uint256, uint256) {
        uint256 saleStart = firstSaleStart + _epoch * coverDuration;
        uint256 coverStart = saleStart + saleDuration;
        uint256 coverEnd = coverStart + coverDuration;
        uint256 settlementEnd = coverEnd + settlementDuration;

        return (saleStart, coverStart, coverEnd, settlementEnd);
    }
}
