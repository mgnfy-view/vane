// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin-contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin-contracts/token/ERC20/extensions/IERC20Metadata.sol";
import {SafeERC20} from "@openzeppelin-contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin-contracts/utils/math/Math.sol";
import {ReentrancyGuard} from "@openzeppelin-contracts/utils/ReentrancyGuard.sol";

import {IEpochClock} from "./interfaces/IEpochClock.sol";
import {Hedera} from "./interfaces/IHedera.sol";
import {IPriceIndex} from "./interfaces/IPriceIndex.sol";
import {UnderwriterVault} from "./UnderwriterVault.sol";

/// @notice Sells fully collateralized cover and settles it against a fixed historical interval.
contract CoverMarket is IEpochClock, ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct EpochConfig {
        uint64 firstSaleStart;
        uint64 saleDuration;
        uint64 coverDuration;
        uint64 settlementDuration;
        uint32 maxPositionsPerVault;
        uint32 settlementGasLimit;
    }

    struct Order {
        address vault;
        address index;
        uint256 epoch;
        uint128 strike;
        uint128 ceiling;
        uint128 units;
        uint256 maxPremium;
    }

    struct Position {
        address beneficiary;
        address vault;
        address index;
        uint256 epoch;
        uint128 strike;
        uint128 ceiling;
        uint128 units;
        uint256 premium;
        uint256 payout;
        bool settled;
    }

    struct VaultEpoch {
        uint256[] positionIds;
        uint256 cursor;
        uint256 settledCount;
        address schedule;
    }

    error InvalidConfiguration();
    error VaultAlreadyExists();
    error UnknownVault();
    error EmptyBatch();
    error EpochCapacityReached();
    error PremiumLimitExceeded(uint256 premium, uint256 limit);
    error CoverPeriodNotEnded();
    error ScheduleUnavailable();
    error Unauthorized();

    event VaultCreated(address indexed owner, address indexed vault, address indexed pricer);
    event CoverPurchased(
        uint256 indexed positionId,
        address indexed beneficiary,
        address indexed vault,
        uint256 epoch,
        uint256 premium,
        uint256 maximumPayout
    );
    event CoverSettled(uint256 indexed positionId, uint256 averagePrice, uint256 payout);
    event EpochSettled(address indexed vault, uint256 indexed epoch);
    event SettlementScheduled(address indexed vault, uint256 indexed epoch, address schedule, uint256 expirySecond);
    event SettlementScheduleFailed(address indexed vault, uint256 indexed epoch, int64 responseCode);

    uint256 private constant MAX_SCHEDULE_PROBES = 8;

    IERC20 public immutable usdc;
    uint64 public immutable firstSaleStart;
    uint64 public immutable saleDuration;
    uint64 public immutable coverDuration;
    uint64 public immutable settlementDuration;
    uint32 public immutable maxPositionsPerVault;
    uint32 public immutable settlementGasLimit;

    mapping(address owner => address vault) public vaultOf;
    mapping(address vault => bool registered) public isVault;
    mapping(address vault => mapping(uint256 epoch => VaultEpoch batch)) private _batches;
    Position[] private _positions;

    constructor(IERC20 token, EpochConfig memory config) {
        if (
            address(token).code.length == 0 || IERC20Metadata(address(token)).decimals() != 6
                || config.saleDuration == 0 || config.coverDuration == 0 || config.settlementDuration == 0
                || config.maxPositionsPerVault == 0 || config.settlementGasLimit == 0
        ) revert InvalidConfiguration();

        usdc = token;
        firstSaleStart = config.firstSaleStart;
        saleDuration = config.saleDuration;
        coverDuration = config.coverDuration;
        settlementDuration = config.settlementDuration;
        maxPositionsPerVault = config.maxPositionsPerVault;
        settlementGasLimit = config.settlementGasLimit;
    }

    function createVault(address pricer) external nonReentrant returns (UnderwriterVault vault) {
        if (vaultOf[msg.sender] != address(0)) revert VaultAlreadyExists();

        vault = new UnderwriterVault(usdc, msg.sender, pricer);
        vaultOf[msg.sender] = address(vault);
        isVault[address(vault)] = true;
        emit VaultCreated(msg.sender, address(vault), pricer);
        vault.associateToken();
    }

    function activeEpoch() external view returns (uint256 epoch, Phase phase) {
        uint256 timestamp = block.timestamp;
        if (timestamp < firstSaleStart) return (0, Phase.Funding);

        uint256 elapsed = timestamp - firstSaleStart;
        uint256 duration = _epochDuration();
        epoch = elapsed / duration;
        uint256 offset = elapsed % duration;
        if (offset < saleDuration) return (epoch, Phase.Sale);
        if (offset < uint256(saleDuration) + coverDuration) return (epoch, Phase.Cover);
        return (epoch, Phase.Settlement);
    }

    function epochTimes(uint256 epoch)
        public
        view
        returns (uint256 saleStart, uint256 coverStart, uint256 coverEnd, uint256 epochEnd)
    {
        saleStart = firstSaleStart + epoch * _epochDuration();
        coverStart = saleStart + saleDuration;
        coverEnd = coverStart + coverDuration;
        epochEnd = coverEnd + settlementDuration;
    }

    function quote(Order calldata order) external view returns (uint256 premium, uint256 maximumPayout) {
        UnderwriterVault vault = _vault(order.vault);
        _requireCapacity(_batches[order.vault][order.epoch]);
        return vault.quote(order.epoch, order.index, order.strike, order.ceiling, order.units);
    }

    function epochStatus(address vault, uint256 epoch)
        external
        view
        returns (uint256 sold, uint256 settled, address schedule)
    {
        VaultEpoch storage batch = _batches[vault][epoch];
        return (batch.positionIds.length, batch.settledCount, batch.schedule);
    }

    function epochPositionAt(address vault, uint256 epoch, uint256 index) external view returns (uint256) {
        return _batches[vault][epoch].positionIds[index];
    }

    function positionAt(uint256 id) external view returns (Position memory) {
        return _positions[id];
    }

    /// @notice Charges and pays the caller. Policy wallets call this for their users.
    function buyCover(Order[] calldata orders) external nonReentrant returns (uint256[] memory positionIds) {
        if (orders.length == 0) revert EmptyBatch();

        positionIds = new uint256[](orders.length);
        for (uint256 i; i < orders.length; ++i) {
            positionIds[i] = _buy(orders[i], msg.sender);
        }
    }

    /// @notice Allows the vault owner to retry a failed schedule before cover ends.
    function scheduleSettlement(address vault, uint256 epoch) external nonReentrant {
        UnderwriterVault underwriter = _vault(vault);
        if (msg.sender != underwriter.owner()) revert Unauthorized();

        VaultEpoch storage batch = _batches[vault][epoch];
        (,, uint256 coverEnd,) = epochTimes(epoch);
        // Hedera schedules only future expirations.
        // forge-lint: disable-next-line(block-timestamp)
        if (batch.positionIds.length == 0 || batch.schedule != address(0) || block.timestamp >= coverEnd) {
            revert ScheduleUnavailable();
        }
        _schedule(underwriter, epoch, coverEnd, batch);
    }

    /// @notice Entry point for the Hedera schedule. Anyone can also settle a matured epoch.
    function settleEpoch(address vault, uint256 epoch) external nonReentrant {
        _settle(vault, epoch, maxPositionsPerVault);
    }

    /// @notice Allows settlement in smaller transactions if the scheduled gas budget proves insufficient.
    function settleBatch(address vault, uint256 epoch, uint256 limit) external nonReentrant {
        if (limit == 0) revert EmptyBatch();
        _settle(vault, epoch, limit);
    }

    /// @notice Settles one position independently of any other oracle or beneficiary in the batch.
    function settlePosition(uint256 id) external nonReentrant {
        Position storage position = _positions[id];
        if (position.settled) return;

        (uint256 start, uint256 end) = _settlementInterval(position.epoch);
        VaultEpoch storage batch = _batches[position.vault][position.epoch];
        _settlePosition(UnderwriterVault(payable(position.vault)), batch, id, start, end);
    }

    function _buy(Order calldata order, address beneficiary) private returns (uint256 id) {
        UnderwriterVault vault = _vault(order.vault);
        VaultEpoch storage batch = _batches[order.vault][order.epoch];
        _requireCapacity(batch);

        (uint256 premium, uint256 maximumPayout) =
            vault.lockExposure(order.epoch, order.index, order.strike, order.ceiling, order.units);
        if (premium > order.maxPremium) revert PremiumLimitExceeded(premium, order.maxPremium);

        id = _positions.length;
        _positions.push(
            Position(
                beneficiary,
                order.vault,
                order.index,
                order.epoch,
                order.strike,
                order.ceiling,
                order.units,
                premium,
                0,
                false
            )
        );
        batch.positionIds.push(id);
        emit CoverPurchased(id, beneficiary, order.vault, order.epoch, premium, maximumPayout);
        usdc.safeTransferFrom(beneficiary, order.vault, premium);

        if (batch.positionIds.length == 1) {
            (,, uint256 coverEnd,) = epochTimes(order.epoch);
            _schedule(vault, order.epoch, coverEnd, batch);
        }
    }

    function _settle(address vault, uint256 epoch, uint256 limit) private {
        UnderwriterVault underwriter = _vault(vault);
        (uint256 start, uint256 end) = _settlementInterval(epoch);

        VaultEpoch storage batch = _batches[vault][epoch];
        uint256 cursor = batch.cursor;
        uint256 length = batch.positionIds.length;
        uint256 stop = cursor + Math.min(limit, length - cursor);
        if (cursor == stop) return;
        batch.cursor = stop;

        for (uint256 i = cursor; i < stop; ++i) {
            uint256 id = batch.positionIds[i];
            if (!_positions[id].settled) _settlePosition(underwriter, batch, id, start, end);
        }
    }

    function _settlePosition(UnderwriterVault vault, VaultEpoch storage batch, uint256 id, uint256 start, uint256 end)
        private
    {
        Position storage position = _positions[id];
        uint256 average = IPriceIndex(position.index).averagePrice(start, end);
        uint256 spread = position.ceiling - position.strike;
        uint256 payout = average > position.strike ? Math.min(average - position.strike, spread) * position.units : 0;

        position.settled = true;
        position.payout = payout;
        ++batch.settledCount;
        emit CoverSettled(id, average, payout);
        if (batch.settledCount == batch.positionIds.length) emit EpochSettled(position.vault, position.epoch);
        vault.releaseExposure(position.index, position.beneficiary, spread * position.units, payout);
    }

    function _settlementInterval(uint256 epoch) private view returns (uint256 start, uint256 end) {
        (, start, end,) = epochTimes(epoch);
        // Settlement requires a complete interval on the index clock.
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp < end) revert CoverPeriodNotEnded();
    }

    function _schedule(UnderwriterVault vault, uint256 epoch, uint256 coverEnd, VaultEpoch storage batch) private {
        uint256 stop = coverEnd + Math.min(settlementDuration, MAX_SCHEDULE_PROBES);
        for (uint256 expiry = coverEnd; expiry < stop; ++expiry) {
            if (Hedera.hasScheduleCapacity(expiry, settlementGasLimit)) {
                _book(vault, epoch, expiry, batch);
                return;
            }
        }
        emit SettlementScheduleFailed(address(vault), epoch, 0);
    }

    function _book(UnderwriterVault vault, uint256 epoch, uint256 expiry, VaultEpoch storage batch) private {
        (int64 code, address schedule) = vault.scheduleSettlement(
            expiry, settlementGasLimit, abi.encodeCall(this.settleEpoch, (address(vault), epoch))
        );
        if (code == Hedera.SUCCESS && schedule != address(0)) {
            batch.schedule = schedule;
            emit SettlementScheduled(address(vault), epoch, schedule, expiry);
        } else {
            emit SettlementScheduleFailed(address(vault), epoch, code);
        }
    }

    function _requireCapacity(VaultEpoch storage batch) private view {
        if (batch.positionIds.length >= maxPositionsPerVault) revert EpochCapacityReached();
    }

    function _vault(address vault) private view returns (UnderwriterVault) {
        if (!isVault[vault]) revert UnknownVault();
        return UnderwriterVault(payable(vault));
    }

    function _epochDuration() private view returns (uint256) {
        return uint256(saleDuration) + coverDuration + settlementDuration;
    }
}
