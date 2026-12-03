// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin-contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin-contracts/token/ERC20/utils/SafeERC20.sol";
import {Math} from "@openzeppelin-contracts/utils/math/Math.sol";
import {SafeCast} from "@openzeppelin-contracts/utils/math/SafeCast.sol";
import {ReentrancyGuard} from "@openzeppelin-contracts/utils/ReentrancyGuard.sol";

import {IEpochClock} from "./interfaces/IEpochClock.sol";
import {Hedera} from "./interfaces/IHedera.sol";
import {IPriceIndex} from "./interfaces/IPriceIndex.sol";

/// @notice Holds the independent collateral, pricing and risk limits of a single underwriter.
contract UnderwriterVault is ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct RiskLimits {
        uint128 maxExposure;
        uint128 minPremiumPerUnit;
        uint32 maxPremiumMoveBps;
        uint32 maxIndexMoveBps;
        uint64 maxQuoteAge;
    }

    struct Offer {
        uint192 indexPrice;
        uint64 postedAt;
        uint128 premiumPerUnit;
        bool active;
    }

    error Unauthorized();
    error InvalidConfiguration();
    error InvalidPhase();
    error InvalidOffer();
    error StaleOffer();
    error PriceChangeExceedsLimit();
    error InsufficientCapacity();
    error OutstandingCover();
    error InvalidSettlement();
    error HbarTransferFailed();

    event PricerSet(address indexed pricer);
    event RiskLimitsSet(address indexed index, RiskLimits limits);
    event PricePosted(
        uint256 indexed epoch,
        address indexed index,
        bytes32 indexed offerId,
        uint128 strike,
        uint128 ceiling,
        uint128 premiumPerUnit,
        uint256 indexPrice
    );
    event OfferPaused(bytes32 indexed offerId);
    event CapitalDeposited(uint256 amount);
    event CapitalWithdrawn(uint256 amount);
    event ExposureLocked(address indexed index, uint256 amount);
    event ExposureReleased(address indexed index, uint256 amount);
    event PayoutDeferred(address indexed beneficiary, uint256 amount);
    event PayoutClaimed(address indexed beneficiary, uint256 amount);
    event ScheduleFundingWithdrawn(uint256 amount);

    uint256 private constant BASIS_POINTS = 10_000;
    uint256 public constant MAX_QUOTE_UPDATES = 16;

    IERC20 public immutable usdc;
    address public immutable owner;
    address public immutable market;
    address public pricer;

    uint256 public totalLocked;
    uint256 public totalClaimable;
    mapping(address index => uint256 amount) public lockedByIndex;
    mapping(address beneficiary => uint256 amount) public claimable;
    mapping(address index => RiskLimits limits) public riskLimits;
    mapping(bytes32 offerId => Offer offer) public offers;

    constructor(IERC20 token, address vaultOwner, address initialPricer) {
        if (vaultOwner == address(0) || initialPricer == address(0)) revert InvalidConfiguration();
        usdc = token;
        owner = vaultOwner;
        market = msg.sender;
        _setPricer(initialPricer);
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert Unauthorized();
        _;
    }

    modifier onlyMarket() {
        if (msg.sender != market) revert Unauthorized();
        _;
    }

    /// @notice Funds this vault's Hedera schedule fees in HBAR.
    receive() external payable {}

    function associateToken() external onlyMarket {
        Hedera.associate(address(usdc));
    }

    /// @notice The zero address revokes the current pricer.
    function setPricer(address newPricer) external onlyOwner {
        _setPricer(newPricer);
    }

    /// @notice A zero exposure limit disables new sales for the index.
    function setRiskLimits(address index, RiskLimits calldata limits) external onlyOwner {
        if (
            index.code.length == 0
                || (limits.maxExposure != 0 && (limits.minPremiumPerUnit == 0 || limits.maxQuoteAge == 0))
        ) revert InvalidConfiguration();
        riskLimits[index] = limits;
        emit RiskLimitsSet(index, limits);
    }

    function depositCapital(uint256 amount) external nonReentrant onlyOwner {
        _requireCapitalPhase();
        usdc.safeTransferFrom(msg.sender, address(this), amount);
        emit CapitalDeposited(amount);
    }

    function withdrawUnlocked(uint256 amount) external nonReentrant onlyOwner {
        _requireWithdrawPhase();
        if (amount > availableCapital()) revert InsufficientCapacity();
        usdc.safeTransfer(owner, amount);
        emit CapitalWithdrawn(amount);
    }

    function withdrawScheduleFunding(uint256 amount) external nonReentrant onlyOwner {
        _requireWithdrawPhase();
        emit ScheduleFundingWithdrawn(amount);
        (bool ok,) = payable(owner).call{value: amount}("");
        if (!ok) revert HbarTransferFailed();
    }

    function availableCapital() public view returns (uint256) {
        uint256 balance = usdc.balanceOf(address(this));
        uint256 reserved = totalLocked + totalClaimable;
        return balance > reserved ? balance - reserved : 0;
    }

    function availableExposure(address index) public view returns (uint256) {
        uint256 limit = riskLimits[index].maxExposure;
        uint256 used = lockedByIndex[index];
        return Math.min(limit > used ? limit - used : 0, availableCapital());
    }

    function offerId(uint256 epoch, address index, uint128 strike, uint128 ceiling) public pure returns (bytes32) {
        return keccak256(abi.encode(epoch, index, strike, ceiling));
    }

    function postPrice(uint256 epoch, address index, uint128 strike, uint128 ceiling, uint128 premiumPerUnit) external {
        if (msg.sender != pricer) revert Unauthorized();
        _requireSale(epoch);

        RiskLimits memory limits = riskLimits[index];
        if (
            limits.maxExposure == 0 || strike >= ceiling || premiumPerUnit < limits.minPremiumPerUnit
                || !IPriceIndex(index).isActive()
        ) revert InvalidOffer();

        uint192 indexPrice = SafeCast.toUint192(IPriceIndex(index).currentPrice());
        if (indexPrice == 0) revert InvalidOffer();
        bytes32 id = offerId(epoch, index, strike, ceiling);
        uint128 previousPremium = offers[id].premiumPerUnit;
        if (previousPremium != 0 && _outsideBand(previousPremium, premiumPerUnit, limits.maxPremiumMoveBps)) {
            revert PriceChangeExceedsLimit();
        }

        offers[id] = Offer(indexPrice, SafeCast.toUint64(block.timestamp), premiumPerUnit, true);
        emit PricePosted(epoch, index, id, strike, ceiling, premiumPerUnit, indexPrice);
    }

    /// @notice Either vault role can cancel its offer during the sale window.
    function pauseOffer(uint256 epoch, address index, uint128 strike, uint128 ceiling) external {
        if (msg.sender != owner && msg.sender != pricer) revert Unauthorized();
        _requireSale(epoch);
        bytes32 id = offerId(epoch, index, strike, ceiling);
        Offer storage offer = offers[id];
        if (!offer.active) revert InvalidOffer();

        offer.active = false;
        emit OfferPaused(id);
    }

    function quote(uint256 epoch, address index, uint128 strike, uint128 ceiling, uint128 units)
        public
        view
        returns (uint256 premium, uint256 maximumPayout)
    {
        _requireSale(epoch);
        if (units == 0 || strike >= ceiling) revert InvalidOffer();

        Offer storage offer = offers[offerId(epoch, index, strike, ceiling)];
        RiskLimits memory limits = riskLimits[index];
        if (!offer.active || offer.premiumPerUnit < limits.minPremiumPerUnit) revert InvalidOffer();
        if (_stale(index, offer, limits)) revert StaleOffer();

        maximumPayout = uint256(ceiling - strike) * units;
        if (maximumPayout > availableExposure(index)) revert InsufficientCapacity();
        premium = uint256(offer.premiumPerUnit) * units;
    }

    function lockExposure(uint256 epoch, address index, uint128 strike, uint128 ceiling, uint128 units)
        external
        onlyMarket
        returns (uint256 premium, uint256 maximumPayout)
    {
        (premium, maximumPayout) = quote(epoch, index, strike, ceiling, units);
        totalLocked += maximumPayout;
        lockedByIndex[index] += maximumPayout;
        emit ExposureLocked(index, maximumPayout);
    }

    function releaseExposure(address index, address beneficiary, uint256 maximumPayout, uint256 payout)
        external
        nonReentrant
        onlyMarket
    {
        if (payout > maximumPayout) revert InvalidSettlement();

        lockedByIndex[index] -= maximumPayout;
        totalLocked -= maximumPayout;
        emit ExposureReleased(index, maximumPayout);

        if (payout != 0 && !usdc.trySafeTransfer(beneficiary, payout)) {
            claimable[beneficiary] += payout;
            totalClaimable += payout;
            emit PayoutDeferred(beneficiary, payout);
        }
    }

    /// @notice Retries a deferred transfer. The beneficiary always receives its own payout.
    function claimPayout(address beneficiary) external nonReentrant {
        uint256 amount = claimable[beneficiary];
        if (amount == 0) return;

        delete claimable[beneficiary];
        totalClaimable -= amount;
        emit PayoutClaimed(beneficiary, amount);
        usdc.safeTransfer(beneficiary, amount);
    }

    function scheduleSettlement(uint256 timestamp, uint256 gasLimit, bytes calldata data)
        external
        onlyMarket
        returns (int64 responseCode, address scheduleAddress)
    {
        return Hedera.schedule(market, timestamp, gasLimit, data);
    }

    function _requireSale(uint256 epoch) private view {
        (uint256 current, IEpochClock.Phase phase) = IEpochClock(market).activeEpoch();
        if (current != epoch || phase != IEpochClock.Phase.Sale) revert InvalidPhase();
    }

    function _requireCapitalPhase() private view {
        (, IEpochClock.Phase phase) = IEpochClock(market).activeEpoch();
        if (phase != IEpochClock.Phase.Funding && phase != IEpochClock.Phase.Settlement) revert InvalidPhase();
    }

    function _requireWithdrawPhase() private view {
        _requireCapitalPhase();
        if (totalLocked != 0) revert OutstandingCover();
    }

    function _stale(address index, Offer storage offer, RiskLimits memory limits) private view returns (bool) {
        // Quote staleness is measured against the same chain clock as publication.
        // forge-lint: disable-next-line(block-timestamp)
        if (limits.maxExposure == 0 || block.timestamp - offer.postedAt > limits.maxQuoteAge) return true;
        IPriceIndex feed = IPriceIndex(index);
        if (!feed.isActive()) return true;

        uint256 timestamp = offer.postedAt;
        for (uint256 i; i <= MAX_QUOTE_UPDATES; ++i) {
            if (_outsideBand(offer.indexPrice, feed.priceAt(timestamp), limits.maxIndexMoveBps)) return true;
            timestamp = feed.nextUpdateAfter(timestamp);
            if (timestamp == 0) return false;
        }
        // Require a fresh quote when too much index history has accumulated to check within the bound.
        return true;
    }

    function _outsideBand(uint256 previous, uint256 current, uint32 limit) private pure returns (bool) {
        uint256 change = current > previous ? current - previous : previous - current;
        return change > Math.mulDiv(previous, limit, BASIS_POINTS);
    }

    function _setPricer(address newPricer) private {
        pricer = newPricer;
        emit PricerSet(newPricer);
    }
}
