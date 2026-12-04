// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IERC20 } from "@openzeppelin-contracts/token/ERC20/IERC20.sol";

import { SafeERC20 } from "@openzeppelin-contracts/token/ERC20/utils/SafeERC20.sol";
import { ReentrancyGuard } from "@openzeppelin-contracts/utils/ReentrancyGuard.sol";
import { Math } from "@openzeppelin-contracts/utils/math/Math.sol";
import { SafeCast } from "@openzeppelin-contracts/utils/math/SafeCast.sol";

import { IEpochClock } from "src/interfaces/IEpochClock.sol";
import { IVaneFeed } from "src/interfaces/IVaneFeed.sol";
import { IVaneMarket } from "src/interfaces/IVaneMarket.sol";
import { IVaneVault } from "src/interfaces/IVaneVault.sol";

import { Hedera } from "src/libraries/Hedera.sol";

/// @title VaneVault.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Holds an underwriter's collateral and epoch-specific offers.
/// @dev The market is the sole caller allowed to change exposure. Locked exposure and deferred payouts are reserved.
contract VaneVault is IVaneVault, ReentrancyGuard {
    // ==================== Constants ====================

    /// @notice Basis-point denominator.
    uint256 private constant BASIS_POINTS = 10_000;

    /// @notice Maximum count of later index updates evaluated for an offer.
    uint256 public constant MAX_QUOTE_UPDATES = 16;

    /// @notice Maximum distinct offers the vault can publish in one epoch.
    uint256 public constant MAX_OFFERS_PER_EPOCH = 32;

    // ==================== Immutables ====================

    /// @notice Native USDC token facade.
    IERC20 public immutable usdc;

    /// @notice Account controlling the owner-only operations.
    address public immutable owner;

    /// @notice Market bound to this contract.
    address public immutable market;

    // ==================== State ====================

    /// @notice Account authorized to publish vault offers.
    address public pricer;

    /// @notice First Unix second at which the pricer is inactive, or zero when revoked.
    uint64 public pricerExpiry;

    /// @notice Whether the vault rejects new sales.
    bool public salesPaused;

    /// @notice Maximum payout reserved for unsettled cover, in USDC base units.
    uint256 public totalLocked;

    /// @notice Deferred payouts reserved in the vault, in USDC base units.
    uint256 public totalClaimable;

    /// @notice Unsettled exposure reserved for each index, in USDC base units.
    mapping(address index => uint256 amount) public lockedByIndex;

    /// @notice Deferred payout owed to each beneficiary, in USDC base units.
    mapping(address beneficiary => uint256 amount) public claimable;

    /// @notice Owner-defined risk limits for each supported index.
    mapping(address index => RiskLimits limits) public riskLimits;

    /// @notice Published terms and price anchor for each offer key.
    mapping(bytes32 offerId => Offer offer) public offers;

    /// @notice Published offer terms by epoch, in first publication order.
    mapping(uint256 epoch => OfferTerms[] terms) private offerTermsByEpoch;

    // ==================== Initialization ====================

    /// @notice Bind the vault to the deploying market and its owner, token, and pricer.
    /// @dev The market associates the vault with the token after construction.
    /// @param _token Native USDC token facade.
    /// @param _vaultOwner Account that owns the vault and sets its risk.
    /// @param _initialPricer Initial account authorized to post offers.
    /// @param _initialPricerExpiry Future Unix timestamp at which the pricer loses its authority.
    constructor(IERC20 _token, address _vaultOwner, address _initialPricer, uint64 _initialPricerExpiry) {
        if (_vaultOwner == address(0) || _initialPricer == address(0)) revert VaneVault__InvalidConfiguration();

        usdc = _token;
        owner = _vaultOwner;
        market = msg.sender;
        _setPricer(_initialPricer, _initialPricerExpiry);
    }

    // ==================== Configuration ====================

    /// @notice Associate this vault with the market's native USDC.
    /// @dev Only the market may call it.
    function associateToken() external {
        _requireMarket();

        Hedera.associate(address(usdc));
    }

    /// @notice Assign the vault's pricer and expiry, or revoke its pricing authority.
    /// @dev Only the owner can set the authorization. The zero address revokes access and clears the expiry.
    /// @param _newPricer Account authorized to post offers, or zero to revoke it.
    /// @param _newPricerExpiry Future Unix timestamp at which pricing authority ends, ignored on revocation.
    function setPricer(address _newPricer, uint64 _newPricerExpiry) external {
        _requireOwner();

        _setPricer(_newPricer, _newPricerExpiry);
    }

    /// @notice Set the exposure cap, minimum premium rate, and index-move limit.
    /// @dev Only the owner can set limits. Enabling sales requires a market-approved feed.
    ///      Zero exposure disables new sales and preserves existing obligations without querying the index.
    /// @param _index Index being looked up or covered.
    /// @param _limits Exposure cap, minimum premium rate, and maximum index movement.
    function setRiskLimits(address _index, RiskLimits calldata _limits) external {
        _requireOwner();

        if (
            _index == address(0)
                || (_limits.maxExposure != 0 && (_limits.minPremiumRateBps == 0 || !IVaneMarket(market).isFeed(_index)))
        ) revert VaneVault__InvalidConfiguration();
        riskLimits[_index] = _limits;
        emit RiskLimitsSet(_index, _limits);
    }

    /// @notice Pause all new sales or let the vault sell again.
    /// @dev The owner or active pricer can pause. Only the owner can resume. Existing positions can settle.
    /// @param _paused Whether new sales should be paused.
    function setSalesPaused(bool _paused) external {
        if (_paused) _requireOwnerOrPricer();
        else _requireOwner();

        salesPaused = _paused;
        emit SalesPauseSet(_paused);
    }

    // ==================== User actions ====================

    /// @notice Return unreserved USDC to the underwriter.
    /// @dev Only the owner can withdraw before the first sale or while a capital withdrawal window is open.
    ///      Open exposure and deferred payouts stay reserved.
    /// @param _amount Amount withdrawn in USDC base units.
    function withdrawUnlocked(uint256 _amount) external nonReentrant {
        _requireOwner();
        if (!IEpochClock(market).isCapitalWindowOpen()) revert VaneVault__InvalidPhase();

        if (_amount > availableCapital()) revert VaneVault__InsufficientCapacity();
        SafeERC20.safeTransfer(usdc, owner, _amount);
        // The guarded withdrawal emits after the transfer succeeds.
        // forge-lint: disable-next-line(reentrancy-events)
        emit CapitalWithdrawn(_amount);
    }

    /// @notice Post or refresh the premium per unit, expiry, and index anchor.
    /// @dev Only an active pricer can post during sales. The premium must meet the owner's rate floor.
    ///      Each feed, strike, and ceiling combination occupies one slot for the epoch, even if paused or expired.
    /// @param _epoch Target cover epoch.
    /// @param _index Index being looked up or covered.
    /// @param _strike Payout strike in USDC base units per cover unit.
    /// @param _ceiling Payout ceiling in USDC base units per cover unit.
    /// @param _premiumPerUnit Premium in USDC base units per cover unit.
    /// @param _validUntil Future Unix timestamp at which the offer expires.
    function postPrice(
        uint256 _epoch,
        address _index,
        uint128 _strike,
        uint128 _ceiling,
        uint128 _premiumPerUnit,
        uint64 _validUntil
    ) external {
        _requirePricer();
        _requireSale(_epoch);

        RiskLimits memory limits = riskLimits[_index];
        uint64 timestamp = SafeCast.toUint64(block.timestamp);
        if (limits.maxExposure == 0 || _strike >= _ceiling || _validUntil <= timestamp) {
            revert VaneVault__InvalidOffer();
        }
        _requirePremiumRate(_premiumPerUnit, _ceiling - _strike, limits.minPremiumRateBps);

        uint192 indexPrice = SafeCast.toUint192(IVaneFeed(_index).currentPrice());
        if (indexPrice == 0) revert VaneVault__InvalidOffer();
        bytes32 id = offerId(_epoch, _index, _strike, _ceiling);

        // Sales start after timestamp zero, so a zero publication time means the offer is new.
        if (offers[id].postedAt == 0) {
            OfferTerms[] storage terms = offerTermsByEpoch[_epoch];
            if (terms.length >= MAX_OFFERS_PER_EPOCH) revert VaneVault__OfferLimitReached();

            terms.push(OfferTerms(_index, _strike, _ceiling));
        }
        offers[id] = Offer(indexPrice, timestamp, _premiumPerUnit, _validUntil, true);
        emit PricePosted(_epoch, _index, id, _strike, _ceiling, _premiumPerUnit, indexPrice, _validUntil);
    }

    /// @notice Cancel an offer during its sale window.
    /// @dev The owner or active pricer can cancel. An active pricer can reopen the offer by posting new terms.
    /// @param _epoch Target cover epoch.
    /// @param _index Index being looked up or covered.
    /// @param _strike Payout strike in USDC base units per cover unit.
    /// @param _ceiling Payout ceiling in USDC base units per cover unit.
    function pauseOffer(uint256 _epoch, address _index, uint128 _strike, uint128 _ceiling) external {
        _requireOwnerOrPricer();
        _requireSale(_epoch);
        bytes32 id = offerId(_epoch, _index, _strike, _ceiling);
        Offer storage offer = offers[id];
        if (!offer.active) revert VaneVault__InvalidOffer();

        offer.active = false;
        emit OfferPaused(id);
    }

    /// @notice Reserve the maximum payout on behalf of the market.
    /// @dev The reserve check runs before the market transfers the premium.
    /// @param _epoch Target cover epoch.
    /// @param _index Index being looked up or covered.
    /// @param _strike Payout strike in USDC base units per cover unit.
    /// @param _ceiling Payout ceiling in USDC base units per cover unit.
    /// @param _units Number of whole cover units.
    /// @return Total premium in USDC base units.
    /// @return Amount locked in USDC base units.
    function lockExposure(uint256 _epoch, address _index, uint128 _strike, uint128 _ceiling, uint128 _units)
        external
        returns (uint256, uint256)
    {
        _requireMarket();

        (uint256 premium, uint256 maximumPayout) = quote(_epoch, _index, _strike, _ceiling, _units);
        totalLocked += maximumPayout;
        lockedByIndex[_index] += maximumPayout;
        // The quote used to calculate exposure makes only read-only calls.
        // forge-lint: disable-next-line(reentrancy-events)
        emit ExposureLocked(_index, maximumPayout);

        return (premium, maximumPayout);
    }

    /// @notice Release the reserve and deliver the calculated payout.
    /// @dev Only the market can call it. Exposure is released before the guarded transfer attempt. A failed transfer
    ///      reserves the payout for the same recipient.
    /// @param _index Index being looked up or covered.
    /// @param _beneficiary Original cover buyer and payout recipient.
    /// @param _maximumPayout Maximum payout reserved for the position, in USDC base units.
    /// @param _payout Calculated payout in USDC base units.
    function releaseExposure(address _index, address _beneficiary, uint256 _maximumPayout, uint256 _payout)
        external
        nonReentrant
    {
        _requireMarket();

        if (_payout > _maximumPayout) revert VaneVault__InvalidSettlement();

        lockedByIndex[_index] -= _maximumPayout;
        totalLocked -= _maximumPayout;
        emit ExposureReleased(_index, _maximumPayout);

        if (_payout != 0 && !SafeERC20.trySafeTransfer(usdc, _beneficiary, _payout)) {
            claimable[_beneficiary] += _payout;
            totalClaimable += _payout;
            // The guarded release records a deferred payout only after delivery fails.
            // forge-lint: disable-next-line(reentrancy-events)
            emit PayoutDeferred(_beneficiary, _payout);
        }
    }

    /// @notice Retry delivery of a deferred payout.
    /// @dev Anyone may trigger delivery, which always pays the original beneficiary.
    /// @param _beneficiary Original cover buyer and payout recipient.
    function claimPayout(address _beneficiary) external nonReentrant {
        uint256 amount = claimable[_beneficiary];
        if (amount == 0) return;

        delete claimable[_beneficiary];
        totalClaimable -= amount;
        emit PayoutClaimed(_beneficiary, amount);
        SafeERC20.safeTransfer(usdc, _beneficiary, amount);
    }

    // ==================== Internal functions ====================

    /// @notice Require the requested epoch to be in its sale window.
    /// @param _epoch Target cover epoch.
    function _requireSale(uint256 _epoch) private view {
        // Cover end and settlement end are outside the sale window check.
        // forge-lint: disable-next-line(unused-return)
        (uint256 saleStart, uint256 coverStart,,) = IEpochClock(market).epochTimes(_epoch);
        uint256 timestamp = block.timestamp;
        // Both sale boundaries are defined in chain time.
        // forge-lint: disable-next-line(block-timestamp)
        if (timestamp < saleStart || timestamp >= coverStart) revert VaneVault__InvalidPhase();
    }

    /// @notice Check a quote against model enablement, its expiry, and recorded price movement.
    /// @dev The quote expires when the number of updates exceeds the bounded scan.
    /// @param _index Index being looked up or covered.
    /// @param _offer Stored offer and price anchor.
    /// @param _limits Current risk limits for the index.
    /// @return Whether the offer requires a fresh quote.
    function _stale(address _index, Offer storage _offer, RiskLimits memory _limits) private view returns (bool) {
        // Quote staleness is measured against the same chain clock as publication.
        // forge-lint: disable-next-line(block-timestamp)
        if (_limits.maxExposure == 0 || block.timestamp >= _offer.validUntil) return true;
        IVaneFeed feed = IVaneFeed(_index);

        uint256 timestamp = _offer.postedAt;
        for (uint256 i; i <= MAX_QUOTE_UPDATES; ++i) {
            // The scan checks each observation within the fixed history limit.
            // forge-lint: disable-next-line(calls-loop)
            if (_outsideBand(_offer.indexPrice, feed.priceAt(timestamp), _limits.maxIndexMoveBps)) return true;
            // Each step advances to the next recorded update within the same bound.
            // forge-lint: disable-next-line(calls-loop)
            timestamp = feed.nextUpdateAfter(timestamp);
            if (timestamp == 0) return false;
        }

        // Require a fresh quote when too much index history has accumulated to check within the bound.
        return true;
    }

    /// @notice Compare an absolute move with the allowed relative change.
    /// @param _previous Value used as the reference for the relative move.
    /// @param _current Value compared with the reference.
    /// @param _limit Maximum relative change in basis points.
    /// @return Whether the move exceeds the bound.
    function _outsideBand(uint256 _previous, uint256 _current, uint32 _limit) private pure returns (bool) {
        uint256 change = _current > _previous ? _current - _previous : _previous - _current;

        return change > Math.mulDiv(_previous, _limit, BASIS_POINTS);
    }

    /// @notice Require the premium to meet the owner's rate floor at full integer precision.
    /// @param _premiumPerUnit Premium in USDC base units per cover unit.
    /// @param _maximumPayoutPerUnit Ceiling minus strike, in USDC base units per cover unit.
    /// @param _minPremiumRateBps Minimum premium in basis points of the maximum payout.
    function _requirePremiumRate(uint128 _premiumPerUnit, uint128 _maximumPayoutPerUnit, uint16 _minPremiumRateBps)
        private
        pure
    {
        if (uint256(_premiumPerUnit) * BASIS_POINTS < uint256(_maximumPayoutPerUnit) * _minPremiumRateBps) {
            revert VaneVault__PremiumRateTooLow();
        }
    }

    /// @notice Set the pricer and expiry together and publish the new authorization.
    /// @param _newPricer Account authorized to post offers, or zero to revoke it.
    /// @param _newPricerExpiry Future Unix timestamp at which pricing authority ends, ignored on revocation.
    function _setPricer(address _newPricer, uint64 _newPricerExpiry) private {
        // A new pricer's Unix expiry must be in the future on the chain clock.
        // forge-lint: disable-next-line(block-timestamp)
        if (_newPricer != address(0) && _newPricerExpiry <= block.timestamp) {
            revert VaneVault__InvalidPricerExpiry();
        }

        uint64 expiry = _newPricer == address(0) ? 0 : _newPricerExpiry;
        pricer = _newPricer;
        pricerExpiry = expiry;

        emit PricerSet(_newPricer, expiry);
    }

    /// @notice Require the caller to be the currently authorized pricer.
    function _requirePricer() private view {
        if (msg.sender != pricer) revert VaneVault__Unauthorized();
        // Pricing authority ends at its configured Unix expiry.
        // forge-lint: disable-next-line(block-timestamp)
        if (block.timestamp >= pricerExpiry) revert VaneVault__PricerExpired();
    }

    /// @notice Require the vault owner or the currently authorized pricer.
    function _requireOwnerOrPricer() private view {
        if (msg.sender != owner) _requirePricer();
    }

    /// @notice Reject calls from accounts other than the vault owner.
    function _requireOwner() private view {
        if (msg.sender != owner) revert VaneVault__Unauthorized();
    }

    /// @notice Reject calls from accounts other than the deploying market.
    function _requireMarket() private view {
        if (msg.sender != market) revert VaneVault__Unauthorized();
    }

    // ==================== External views ====================

    /// @notice List the terms of every offer published for an epoch, including paused and expired offers.
    /// @param _epoch Epoch to list.
    /// @return Offer terms in first publication order.
    function offerTerms(uint256 _epoch) external view returns (OfferTerms[] memory) {
        return offerTermsByEpoch[_epoch];
    }

    // ==================== Public views ====================

    /// @notice Read USDC available after open exposure and deferred payouts.
    /// @return Unreserved USDC in base units.
    function availableCapital() public view returns (uint256) {
        uint256 balance = usdc.balanceOf(address(this));
        uint256 reserved = totalLocked + totalClaimable;

        return balance > reserved ? balance - reserved : 0;
    }

    /// @notice Read additional exposure the vault can take for an index.
    /// @dev Uses the lower of free capital and the remaining per-index limit.
    /// @param _index Index being looked up or covered.
    /// @return Additional exposure in USDC base units.
    function availableExposure(address _index) public view returns (uint256) {
        uint256 limit = riskLimits[_index].maxExposure;
        uint256 used = lockedByIndex[_index];

        return Math.min(limit > used ? limit - used : 0, availableCapital());
    }

    /// @notice Derive the key for an offer row.
    /// @param _epoch Target cover epoch.
    /// @param _index Index being looked up or covered.
    /// @param _strike Payout strike in USDC base units per cover unit.
    /// @param _ceiling Payout ceiling in USDC base units per cover unit.
    /// @return Identifier for this epoch, index, strike, and ceiling.
    function offerId(uint256 _epoch, address _index, uint128 _strike, uint128 _ceiling) public pure returns (bytes32) {
        return keccak256(abi.encode(_epoch, _index, _strike, _ceiling));
    }

    /// @notice Validate and price a purchase against an active offer.
    /// @dev Requires an approved feed, a fresh offer, and room under the vault's capital and exposure limits.
    /// @param _epoch Target cover epoch.
    /// @param _index Index being looked up or covered.
    /// @param _strike Payout strike in USDC base units per cover unit.
    /// @param _ceiling Payout ceiling in USDC base units per cover unit.
    /// @param _units Number of whole cover units.
    /// @return Total premium in USDC base units.
    /// @return Maximum possible payout in USDC base units.
    function quote(uint256 _epoch, address _index, uint128 _strike, uint128 _ceiling, uint128 _units)
        public
        view
        returns (uint256, uint256)
    {
        if (salesPaused) revert VaneVault__SalesPaused();
        _requireSale(_epoch);
        if (_units == 0 || _strike >= _ceiling) revert VaneVault__InvalidOffer();
        if (!IVaneMarket(market).isFeed(_index)) revert VaneVault__UnregisteredFeed();

        Offer storage offer = offers[offerId(_epoch, _index, _strike, _ceiling)];
        RiskLimits memory limits = riskLimits[_index];
        if (!offer.active) revert VaneVault__InvalidOffer();
        uint128 spread = _ceiling - _strike;
        _requirePremiumRate(offer.premiumPerUnit, spread, limits.minPremiumRateBps);
        if (_stale(_index, offer, limits)) revert VaneVault__StaleOffer();

        uint256 maximumPayout = uint256(spread) * _units;
        if (maximumPayout > availableExposure(_index)) revert VaneVault__InsufficientCapacity();
        uint256 premium = uint256(offer.premiumPerUnit) * _units;

        return (premium, maximumPayout);
    }
}
