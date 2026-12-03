// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IERC20 } from "@openzeppelin-contracts/token/ERC20/IERC20.sol";
import { IERC20Metadata } from "@openzeppelin-contracts/token/ERC20/extensions/IERC20Metadata.sol";

import { SafeERC20 } from "@openzeppelin-contracts/token/ERC20/utils/SafeERC20.sol";
import { ReentrancyGuard } from "@openzeppelin-contracts/utils/ReentrancyGuard.sol";
import { Math } from "@openzeppelin-contracts/utils/math/Math.sol";
import { HederaResponseCodes } from "hiero-contracts/contracts/common/HederaResponseCodes.sol";

import { ICoverMarket } from "src/interfaces/ICoverMarket.sol";
import { IPriceIndex } from "src/interfaces/IPriceIndex.sol";
import { IUnderwriterVault } from "src/interfaces/IUnderwriterVault.sol";

import { UnderwriterVault } from "src/UnderwriterVault.sol";
import { Hedera } from "src/libraries/Hedera.sol";

/// @title Cover market.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Sells fully collateralized cover and settles the completed interval.
/// @dev All vaults use one epoch clock. The purchasing address pays the premium and receives the payout.
contract CoverMarket is ICoverMarket, ReentrancyGuard {
    // ==================== Types ====================

    /// @notice Position registry and settlement progress for one vault and epoch.
    struct VaultEpoch {
        /// @notice Global identifiers of positions in sale order.
        uint256[] positionIds;
        /// @notice Next batch slot to examine.
        uint256 cursor;
        /// @notice Number of positions settled through any entry point.
        uint256 settledCount;
        /// @notice Address of the booked Hedera schedule.
        address schedule;
    }

    // ==================== Constants ====================

    /// @notice Maximum number of candidate settlement seconds sent to Hedera.
    uint256 private constant MAX_SCHEDULE_PROBES = 8;

    // ==================== Immutables ====================

    /// @notice Native USDC token facade.
    IERC20 public immutable usdc;

    /// @notice Start of the market's first sale window.
    uint64 public immutable firstSaleStart;

    /// @notice Length of sales in seconds.
    uint64 public immutable saleDuration;

    /// @notice Length of the averaging interval in seconds.
    uint64 public immutable coverDuration;

    /// @notice Length of the settlement phase in seconds.
    uint64 public immutable settlementDuration;

    /// @notice Maximum positions sold per vault in a single epoch.
    uint32 public immutable maxPositionsPerVault;

    /// @notice Gas limit of each scheduled settlement.
    uint32 public immutable settlementGasLimit;

    // ==================== State ====================

    /// @notice Registered vault for an underwriter owner.
    mapping(address owner => address vault) public vaultOf;

    /// @notice Whether the market deployed and associated the vault.
    mapping(address vault => bool registered) public isVault;

    /// @notice The position list, cursor and schedule for each vault and epoch.
    mapping(address vault => mapping(uint256 epoch => VaultEpoch batch)) private _batches;

    /// @notice Positions indexed by their market-wide identifiers.
    Position[] private _positions;

    // ==================== Initialization ====================

    /// @notice Bind the market to six-decimal USDC and one repeating epoch clock.
    /// @dev The schedule gas budget and per-vault position cap must both be positive.
    /// @param _token Native USDC token facade.
    /// @param _config Epoch boundaries and scheduled settlement limits.
    constructor(IERC20 _token, EpochConfig memory _config) {
        if (
            address(_token).code.length == 0 || IERC20Metadata(address(_token)).decimals() != 6
                || _config.saleDuration == 0 || _config.coverDuration == 0 || _config.settlementDuration == 0
                || _config.maxPositionsPerVault == 0 || _config.settlementGasLimit == 0
        ) revert CoverMarket__InvalidConfiguration();

        usdc = _token;
        firstSaleStart = _config.firstSaleStart;
        saleDuration = _config.saleDuration;
        coverDuration = _config.coverDuration;
        settlementDuration = _config.settlementDuration;
        maxPositionsPerVault = _config.maxPositionsPerVault;
        settlementGasLimit = _config.settlementGasLimit;
    }

    // ==================== User actions ====================

    /// @notice Create and associate one USDC vault for the caller.
    /// @dev The caller is the vault owner. Failure to associate rolls back registration.
    /// @param _pricer Account authorized to post offers.
    /// @return Registered vault.
    function createVault(address _pricer) external nonReentrant returns (IUnderwriterVault) {
        if (vaultOf[msg.sender] != address(0)) revert CoverMarket__VaultAlreadyExists();

        UnderwriterVault vault = new UnderwriterVault(usdc, msg.sender, _pricer);
        vaultOf[msg.sender] = address(vault);
        isVault[address(vault)] = true;
        emit VaultCreated(msg.sender, address(vault), _pricer);
        vault.associateToken();
        return vault;
    }

    /// @notice Buy several orders atomically using the caller's USDC.
    /// @dev Each order locks collateral before transferring premium. The caller receives all payouts.
    /// @param _orders Orders to execute atomically.
    /// @return Identifiers of purchased positions, in order.
    function buyCover(Order[] calldata _orders) external nonReentrant returns (uint256[] memory) {
        if (_orders.length == 0) revert CoverMarket__EmptyBatch();

        uint256[] memory positionIds = new uint256[](_orders.length);
        for (uint256 i; i < _orders.length; ++i) {
            positionIds[i] = _buy(_orders[i], msg.sender);
        }
        return positionIds;
    }

    /// @notice Retry a rejected schedule before cover ends.
    /// @dev Only the vault owner can retry. A successful booking cannot be repeated.
    /// @param _vault Registered underwriter vault.
    /// @param _epoch Target cover epoch.
    function scheduleSettlement(address _vault, uint256 _epoch) external nonReentrant {
        UnderwriterVault underwriter = _registeredVault(_vault);
        if (msg.sender != underwriter.owner()) revert CoverMarket__Unauthorized();

        VaultEpoch storage batch = _batches[_vault][_epoch];
        (,, uint256 coverEnd,) = epochTimes(_epoch);
        // Hedera schedules only future expirations.
        // forge-lint: disable-next-line(block-timestamp)
        if (batch.positionIds.length == 0 || batch.schedule != address(0) || block.timestamp >= coverEnd) {
            revert CoverMarket__ScheduleUnavailable();
        }
        _schedule(underwriter, _epoch, coverEnd, batch);
    }

    /// @notice Settle all remaining positions in a matured vault epoch.
    /// @dev Anyone can call it, including Hedera's schedule. Already settled positions are skipped.
    /// @param _vault Registered underwriter vault.
    /// @param _epoch Target cover epoch.
    function settleEpoch(address _vault, uint256 _epoch) external nonReentrant {
        _settle(_vault, _epoch, maxPositionsPerVault);
    }

    /// @notice Settle part of a matured vault epoch with a caller-selected step limit.
    /// @dev The cursor advances only when the transaction succeeds.
    /// @param _vault Registered underwriter vault.
    /// @param _epoch Target cover epoch.
    /// @param _limit Maximum number of position slots to examine.
    function settleBatch(address _vault, uint256 _epoch, uint256 _limit) external nonReentrant {
        if (_limit == 0) revert CoverMarket__EmptyBatch();
        _settle(_vault, _epoch, _limit);
    }

    /// @notice Settle one matured position independently of its batch.
    /// @dev Anyone can call it. Repeated settlement of the same position has no effect.
    /// @param _id Global position identifier.
    function settlePosition(uint256 _id) external nonReentrant {
        Position storage position = _positions[_id];
        if (position.settled) return;

        (uint256 start, uint256 end) = _settlementInterval(position.epoch);
        VaultEpoch storage batch = _batches[position.vault][position.epoch];
        _settlePosition(UnderwriterVault(payable(position.vault)), batch, _id, start, end);
    }

    // ==================== Internal functions ====================

    /// @notice Lock collateral, record the position, and collect the premium.
    /// @dev The first position attempts to book the epoch's settlement.
    /// @param _order Purchase terms and the buyer's premium limit.
    /// @param _beneficiary Original cover buyer and payout recipient.
    /// @return Identifier of the new position.
    function _buy(Order calldata _order, address _beneficiary) private returns (uint256) {
        UnderwriterVault vault = _registeredVault(_order.vault);
        VaultEpoch storage batch = _batches[_order.vault][_order.epoch];
        _requireCapacity(batch);

        (uint256 premium, uint256 maximumPayout) =
            vault.lockExposure(_order.epoch, _order.index, _order.strike, _order.ceiling, _order.units);
        if (premium > _order.maxPremium) revert CoverMarket__PremiumLimitExceeded(premium, _order.maxPremium);

        uint256 id = _positions.length;
        _positions.push(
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
        batch.positionIds.push(id);
        emit CoverPurchased(id, _beneficiary, _order.vault, _order.epoch, premium, maximumPayout);
        SafeERC20.safeTransferFrom(usdc, _beneficiary, _order.vault, premium);

        if (batch.positionIds.length == 1) {
            (,, uint256 coverEnd,) = epochTimes(_order.epoch);
            _schedule(vault, _order.epoch, coverEnd, batch);
        }
        return id;
    }

    /// @notice Advance the batch cursor and settle the requested slice.
    /// @param _vault Registered underwriter vault.
    /// @param _epoch Target cover epoch.
    /// @param _limit Maximum number of position slots to examine.
    function _settle(address _vault, uint256 _epoch, uint256 _limit) private {
        UnderwriterVault underwriter = _registeredVault(_vault);
        (uint256 start, uint256 end) = _settlementInterval(_epoch);

        VaultEpoch storage batch = _batches[_vault][_epoch];
        uint256 cursor = batch.cursor;
        uint256 length = batch.positionIds.length;
        uint256 stop = cursor + Math.min(_limit, length - cursor);
        if (cursor == stop) return;
        batch.cursor = stop;

        for (uint256 i = cursor; i < stop; ++i) {
            uint256 id = batch.positionIds[i];
            if (!_positions[id].settled) _settlePosition(underwriter, batch, id, start, end);
        }
    }

    /// @notice Calculate the capped payout then release the position's reserve.
    /// @dev Mark the position settled before sending USDC through the vault.
    /// @param _vault Registered underwriter vault.
    /// @param _batch Storage for the vault epoch's positions and settlement progress.
    /// @param _id Global position identifier.
    /// @param _start Inclusive interval or link start in Unix seconds.
    /// @param _end Exclusive interval end in Unix seconds.
    function _settlePosition(
        UnderwriterVault _vault,
        VaultEpoch storage _batch,
        uint256 _id,
        uint256 _start,
        uint256 _end
    ) private {
        Position storage position = _positions[_id];
        uint256 average = IPriceIndex(position.index).averagePrice(_start, _end);
        uint256 spread = position.ceiling - position.strike;
        uint256 payout = average > position.strike ? Math.min(average - position.strike, spread) * position.units : 0;

        position.settled = true;
        position.payout = payout;
        ++_batch.settledCount;
        emit CoverSettled(_id, average, payout);
        if (_batch.settledCount == _batch.positionIds.length) emit EpochSettled(position.vault, position.epoch);
        _vault.releaseExposure(position.index, position.beneficiary, spread * position.units, payout);
    }

    /// @notice Read the completed cover interval, rejecting early settlement.
    /// @param _epoch Target cover epoch.
    /// @return Inclusive start timestamp.
    /// @return Exclusive end timestamp.
    function _settlementInterval(uint256 _epoch) private view returns (uint256, uint256) {
        uint256 start = 0;
        uint256 end = 0;

        (, start, end,) = epochTimes(_epoch);
        // Settlement requires a complete interval on the index clock.
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp < end) revert CoverMarket__CoverPeriodNotEnded();
        return (start, end);
    }

    /// @notice Probe for Hedera capacity during the opening seconds of settlement.
    /// @dev A failed booking leaves permissionless settlement available.
    /// @param _vault Registered underwriter vault.
    /// @param _epoch Target cover epoch.
    /// @param _coverEnd End of the covered interval in Unix seconds.
    /// @param _batch Storage for the vault epoch's positions and settlement progress.
    function _schedule(UnderwriterVault _vault, uint256 _epoch, uint256 _coverEnd, VaultEpoch storage _batch) private {
        uint256 stop = _coverEnd + Math.min(settlementDuration, MAX_SCHEDULE_PROBES);
        for (uint256 expiry = _coverEnd; expiry < stop; ++expiry) {
            if (Hedera.hasScheduleCapacity(expiry, settlementGasLimit)) {
                _book(_vault, _epoch, expiry, _batch);
                return;
            }
        }
        emit SettlementScheduleFailed(address(_vault), _epoch, 0);
    }

    /// @notice Ask the vault to book settlement with its own HBAR.
    /// @param _vault Registered underwriter vault.
    /// @param _epoch Target cover epoch.
    /// @param _expiry Scheduled execution timestamp.
    /// @param _batch Storage for the vault epoch's positions and settlement progress.
    function _book(UnderwriterVault _vault, uint256 _epoch, uint256 _expiry, VaultEpoch storage _batch) private {
        (int64 code, address schedule) = _vault.scheduleSettlement(
            _expiry, settlementGasLimit, abi.encodeCall(this.settleEpoch, (address(_vault), _epoch))
        );
        if (code == HederaResponseCodes.SUCCESS && schedule != address(0)) {
            _batch.schedule = schedule;
            emit SettlementScheduled(address(_vault), _epoch, schedule, _expiry);
        } else {
            emit SettlementScheduleFailed(address(_vault), _epoch, code);
        }
    }

    /// @notice Reject purchases once the batch position cap is reached.
    /// @param _batch Storage for the vault epoch's positions and settlement progress.
    function _requireCapacity(VaultEpoch storage _batch) private view {
        if (_batch.positionIds.length >= maxPositionsPerVault) revert CoverMarket__EpochCapacityReached();
    }

    /// @notice Resolve a vault that was deployed and associated by the market.
    /// @param _vault Registered underwriter vault.
    /// @return Registered vault.
    function _registeredVault(address _vault) private view returns (UnderwriterVault) {
        if (!isVault[_vault]) revert CoverMarket__UnknownVault();
        return UnderwriterVault(payable(_vault));
    }

    /// @notice Calculate the length of one complete epoch.
    /// @return Length in seconds.
    function _epochDuration() private view returns (uint256) {
        return uint256(saleDuration) + coverDuration + settlementDuration;
    }

    // ==================== External views ====================

    /// @notice Identify the current phase from the shared chain clock.
    /// @return Active epoch number, or zero before the first sale.
    /// @return Funding, sale, cover, or settlement phase.
    function activeEpoch() external view returns (uint256, Phase) {
        uint256 timestamp = block.timestamp;
        if (timestamp < firstSaleStart) return (0, Phase.Funding);

        uint256 elapsed = timestamp - firstSaleStart;
        uint256 duration = _epochDuration();
        uint256 epoch = elapsed / duration;
        uint256 offset = elapsed % duration;
        if (offset < saleDuration) return (epoch, Phase.Sale);
        if (offset < uint256(saleDuration) + coverDuration) return (epoch, Phase.Cover);
        return (epoch, Phase.Settlement);
    }

    /// @notice Read the premium and required collateral for a proposed order.
    /// @dev Checks the vault's sellable capacity. Purchase also enforces the order's maximum premium.
    /// @param _order Purchase terms and the buyer's premium limit.
    /// @return Total premium in USDC base units.
    /// @return Maximum payout in USDC base units.
    function quote(Order calldata _order) external view returns (uint256, uint256) {
        UnderwriterVault vault = _registeredVault(_order.vault);
        _requireCapacity(_batches[_order.vault][_order.epoch]);
        return vault.quote(_order.epoch, _order.index, _order.strike, _order.ceiling, _order.units);
    }

    /// @notice Read a vault's position counts and schedule for an epoch.
    /// @param _vault Registered underwriter vault.
    /// @param _epoch Target cover epoch.
    /// @return Number of positions sold.
    /// @return Number of positions settled.
    /// @return Schedule address, or zero if none was booked.
    function epochStatus(address _vault, uint256 _epoch) external view returns (uint256, uint256, address) {
        VaultEpoch storage batch = _batches[_vault][_epoch];
        return (batch.positionIds.length, batch.settledCount, batch.schedule);
    }

    /// @notice Look up a sold position in a vault and epoch.
    /// @param _vault Registered underwriter vault.
    /// @param _epoch Target cover epoch.
    /// @param _index Zero-based position offset within the vault epoch.
    /// @return Global position identifier.
    function epochPositionAt(address _vault, uint256 _epoch, uint256 _index) external view returns (uint256) {
        return _batches[_vault][_epoch].positionIds[_index];
    }

    /// @notice Read a position's terms and settlement status.
    /// @param _id Global position identifier.
    /// @return Position data, including its actual payout after settlement.
    function positionAt(uint256 _id) external view returns (Position memory) {
        return _positions[_id];
    }

    // ==================== Public views ====================

    /// @notice Read the boundaries of an epoch.
    /// @dev Each phase includes its start and excludes the next phase boundary.
    /// @param _epoch Target cover epoch.
    /// @return Start of sales.
    /// @return End of sales and start of cover.
    /// @return End of cover and start of settlement.
    /// @return End of settlement.
    function epochTimes(uint256 _epoch) public view returns (uint256, uint256, uint256, uint256) {
        uint256 saleStart = firstSaleStart + _epoch * _epochDuration();
        uint256 coverStart = saleStart + saleDuration;
        uint256 coverEnd = coverStart + coverDuration;
        uint256 epochEnd = coverEnd + settlementDuration;
        return (saleStart, coverStart, coverEnd, epochEnd);
    }
}
