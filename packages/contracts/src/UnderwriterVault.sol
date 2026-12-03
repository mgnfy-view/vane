// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IERC20 } from "@openzeppelin-contracts/token/ERC20/IERC20.sol";

import { SafeERC20 } from "@openzeppelin-contracts/token/ERC20/utils/SafeERC20.sol";
import { ReentrancyGuard } from "@openzeppelin-contracts/utils/ReentrancyGuard.sol";
import { Math } from "@openzeppelin-contracts/utils/math/Math.sol";
import { SafeCast } from "@openzeppelin-contracts/utils/math/SafeCast.sol";

import { IEpochClock } from "src/interfaces/IEpochClock.sol";
import { IPriceIndex } from "src/interfaces/IPriceIndex.sol";
import { IUnderwriterVault } from "src/interfaces/IUnderwriterVault.sol";

import { Hedera } from "src/libraries/Hedera.sol";

/// @title Underwriter vault.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Holds an underwriter's collateral and epoch-specific offers.
/// @dev The market is the sole caller allowed to change exposure. Locked exposure and deferred payouts are reserved.
contract UnderwriterVault is IUnderwriterVault, ReentrancyGuard {
    // ==================== Constants ====================

    /// @notice Basis-point denominator.
    uint256 private constant BASIS_POINTS = 10_000;

    /// @notice Maximum count of later index updates evaluated for an offer.
    uint256 public constant MAX_QUOTE_UPDATES = 16;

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

    // ==================== Initialization ====================

    /// @notice Bind the vault to the deploying market and its owner, token, and pricer.
    /// @dev The market associates the vault with the token after construction.
    /// @param _token Native USDC token facade.
    /// @param _vaultOwner Account that owns the vault and sets its risk.
    /// @param _initialPricer Initial account authorized to post offers.
    constructor(IERC20 _token, address _vaultOwner, address _initialPricer) {
        if (_vaultOwner == address(0) || _initialPricer == address(0)) revert UnderwriterVault__InvalidConfiguration();
        usdc = _token;
        owner = _vaultOwner;
        market = msg.sender;
        _setPricer(_initialPricer);
    }

    // ==================== Configuration ====================

    /// @notice Associate this vault with the market's native USDC.
    /// @dev Only the market may call it.
    function associateToken() external {
        _requireMarket();

        Hedera.associate(address(usdc));
    }

    /// @notice Assign or revoke the vault's pricing authority.
    /// @dev Only the owner can set the pricer. The zero address revokes access.
    /// @param _newPricer Account authorized to post offers, or zero to revoke it.
    function setPricer(address _newPricer) external {
        _requireOwner();

        _setPricer(_newPricer);
    }

    /// @notice Set exposure, premium, and quote bounds for an index.
    /// @dev Only the owner can set limits. Enabling sales requires an index quoted in this vault's USDC.
    ///      Zero exposure disables new sales and preserves existing obligations without querying the index.
    /// @param _index Index being looked up or covered.
    /// @param _limits Configured risk or purchase bounds.
    function setRiskLimits(address _index, RiskLimits calldata _limits) external {
        _requireOwner();

        if (
            _index.code.length == 0
                || (_limits.maxExposure != 0
                    && (_limits.minPremiumPerUnit == 0
                        || _limits.maxQuoteAge == 0
                        || IPriceIndex(_index).quoteToken() != address(usdc)))
        ) revert UnderwriterVault__InvalidConfiguration();
        riskLimits[_index] = _limits;
        emit RiskLimitsSet(_index, _limits);
    }

    // ==================== User actions ====================

    /// @notice Fund this vault's Hedera schedule fees in HBAR.
    receive() external payable { }

    /// @notice Deposit USDC during the funding or settlement phase.
    /// @dev Only the owner can deposit against its allowance.
    /// @param _amount Amount recorded or transferred, in base units.
    function depositCapital(uint256 _amount) external nonReentrant {
        _requireOwner();

        _requireCapitalPhase();
        SafeERC20.safeTransferFrom(usdc, msg.sender, address(this), _amount);
        emit CapitalDeposited(_amount);
    }

    /// @notice Return unreserved USDC to the underwriter.
    /// @dev Only the owner can withdraw in the capital phase once open exposure has been released.
    /// @param _amount Amount recorded or transferred, in base units.
    function withdrawUnlocked(uint256 _amount) external nonReentrant {
        _requireOwner();

        _requireWithdrawPhase();
        if (_amount > availableCapital()) revert UnderwriterVault__InsufficientCapacity();
        SafeERC20.safeTransfer(usdc, owner, _amount);
        emit CapitalWithdrawn(_amount);
    }

    /// @notice Return unused HBAR to the owner.
    /// @dev Only the owner can withdraw in the capital phase once open exposure has been released.
    /// @param _amount Amount in Hedera native base units.
    function withdrawScheduleFunding(uint256 _amount) external nonReentrant {
        _requireOwner();

        _requireWithdrawPhase();
        emit ScheduleFundingWithdrawn(_amount);
        (bool ok,) = payable(owner).call{ value: _amount }("");
        if (!ok) revert UnderwriterVault__HbarTransferFailed();
    }

    /// @notice Post or refresh the premium per unit and its index anchor.
    /// @dev Only the pricer can post during the sale. The premium floor and the allowed change from an earlier quote apply.
    /// @param _epoch Target cover epoch.
    /// @param _index Index being looked up or covered.
    /// @param _strike Payout strike in USDC base units per cover unit.
    /// @param _ceiling Payout ceiling in USDC base units per cover unit.
    /// @param _premiumPerUnit Premium in USDC base units per cover unit.
    function postPrice(uint256 _epoch, address _index, uint128 _strike, uint128 _ceiling, uint128 _premiumPerUnit)
        external
    {
        if (msg.sender != pricer) revert UnderwriterVault__Unauthorized();
        _requireSale(_epoch);

        RiskLimits memory limits = riskLimits[_index];
        if (limits.maxExposure == 0 || _strike >= _ceiling || _premiumPerUnit < limits.minPremiumPerUnit) {
            revert UnderwriterVault__InvalidOffer();
        }

        uint192 indexPrice = SafeCast.toUint192(IPriceIndex(_index).currentPrice());
        if (indexPrice == 0) revert UnderwriterVault__InvalidOffer();
        bytes32 id = offerId(_epoch, _index, _strike, _ceiling);
        uint128 previousPremium = offers[id].premiumPerUnit;
        if (previousPremium != 0 && _outsideBand(previousPremium, _premiumPerUnit, limits.maxPremiumMoveBps)) {
            revert UnderwriterVault__PriceChangeExceedsLimit();
        }

        offers[id] = Offer(indexPrice, SafeCast.toUint64(block.timestamp), _premiumPerUnit, true);
        emit PricePosted(_epoch, _index, id, _strike, _ceiling, _premiumPerUnit, indexPrice);
    }

    /// @notice Cancel an offer during its sale window.
    /// @dev Either vault role can cancel. The last premium stays available for repricing checks.
    /// @param _epoch Target cover epoch.
    /// @param _index Index being looked up or covered.
    /// @param _strike Payout strike in USDC base units per cover unit.
    /// @param _ceiling Payout ceiling in USDC base units per cover unit.
    function pauseOffer(uint256 _epoch, address _index, uint128 _strike, uint128 _ceiling) external {
        if (msg.sender != owner && msg.sender != pricer) revert UnderwriterVault__Unauthorized();
        _requireSale(_epoch);
        bytes32 id = offerId(_epoch, _index, _strike, _ceiling);
        Offer storage offer = offers[id];
        if (!offer.active) revert UnderwriterVault__InvalidOffer();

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
        uint256 premium = 0;
        uint256 maximumPayout = 0;

        (premium, maximumPayout) = quote(_epoch, _index, _strike, _ceiling, _units);
        totalLocked += maximumPayout;
        lockedByIndex[_index] += maximumPayout;
        emit ExposureLocked(_index, maximumPayout);
        return (premium, maximumPayout);
    }

    /// @notice Release the reserve and deliver the calculated payout.
    /// @dev Only the market can call it. Failed USDC transfers become reserved claims for the same recipient.
    /// @param _index Index being looked up or covered.
    /// @param _beneficiary Original cover buyer and payout recipient.
    /// @param _maximumPayout Maximum payout reserved for the position, in USDC base units.
    /// @param _payout Calculated payout in USDC base units.
    function releaseExposure(address _index, address _beneficiary, uint256 _maximumPayout, uint256 _payout)
        external
        nonReentrant
    {
        _requireMarket();

        if (_payout > _maximumPayout) revert UnderwriterVault__InvalidSettlement();

        lockedByIndex[_index] -= _maximumPayout;
        totalLocked -= _maximumPayout;
        emit ExposureReleased(_index, _maximumPayout);

        if (_payout != 0 && !SafeERC20.trySafeTransfer(usdc, _beneficiary, _payout)) {
            claimable[_beneficiary] += _payout;
            totalClaimable += _payout;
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

    /// @notice Book a future settlement call funded by the vault's HBAR.
    /// @dev Only the market can call it.
    /// @param _timestamp Earliest execution time in Unix seconds.
    /// @param _gasLimit Gas budget of the scheduled transaction.
    /// @param _data Encoded settlement call.
    /// @return Native Hedera response code.
    /// @return Schedule address, or zero if booking failed.
    function scheduleSettlement(uint256 _timestamp, uint256 _gasLimit, bytes calldata _data)
        external
        returns (int64, address)
    {
        _requireMarket();

        return Hedera.schedule(market, _timestamp, _gasLimit, _data);
    }

    // ==================== Internal functions ====================

    /// @notice Require the requested epoch to be in its sale window.
    /// @param _epoch Target cover epoch.
    function _requireSale(uint256 _epoch) private view {
        (uint256 current, IEpochClock.Phase phase) = IEpochClock(market).activeEpoch();
        if (current != _epoch || phase != IEpochClock.Phase.Sale) revert UnderwriterVault__InvalidPhase();
    }

    /// @notice Require the funding period or an epoch's settlement phase.
    function _requireCapitalPhase() private view {
        (, IEpochClock.Phase phase) = IEpochClock(market).activeEpoch();
        if (phase != IEpochClock.Phase.Funding && phase != IEpochClock.Phase.Settlement) {
            revert UnderwriterVault__InvalidPhase();
        }
    }

    /// @notice Require a capital phase and the release of all open exposure.
    function _requireWithdrawPhase() private view {
        _requireCapitalPhase();
        if (totalLocked != 0) revert UnderwriterVault__OutstandingCover();
    }

    /// @notice Check a quote against the vault's exposure limit, quote age, and recorded price movement.
    /// @dev The quote expires when the number of updates exceeds the bounded scan.
    /// @param _index Index being looked up or covered.
    /// @param _offer Stored offer and price anchor.
    /// @param _limits Configured risk or purchase bounds.
    /// @return Whether the offer requires a fresh quote.
    function _stale(address _index, Offer storage _offer, RiskLimits memory _limits) private view returns (bool) {
        // Quote staleness is measured against the same chain clock as publication.
        // forge-lint: disable-next-line(block-timestamp)
        if (_limits.maxExposure == 0 || block.timestamp - _offer.postedAt > _limits.maxQuoteAge) return true;
        IPriceIndex feed = IPriceIndex(_index);

        uint256 timestamp = _offer.postedAt;
        for (uint256 i; i <= MAX_QUOTE_UPDATES; ++i) {
            if (_outsideBand(_offer.indexPrice, feed.priceAt(timestamp), _limits.maxIndexMoveBps)) return true;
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

    /// @notice Set the pricer and publish the new authorization.
    /// @param _newPricer Account authorized to post offers, or zero to revoke it.
    function _setPricer(address _newPricer) private {
        pricer = _newPricer;
        emit PricerSet(_newPricer);
    }

    /// @notice Reject calls from accounts other than the vault owner.
    function _requireOwner() private view {
        if (msg.sender != owner) revert UnderwriterVault__Unauthorized();
    }

    /// @notice Reject calls from accounts other than the deploying market.
    function _requireMarket() private view {
        if (msg.sender != market) revert UnderwriterVault__Unauthorized();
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
    /// @dev Rejects stale offers, out-of-bound index history, and exposure above available capital or the index limit.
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
        _requireSale(_epoch);
        if (_units == 0 || _strike >= _ceiling) revert UnderwriterVault__InvalidOffer();

        Offer storage offer = offers[offerId(_epoch, _index, _strike, _ceiling)];
        RiskLimits memory limits = riskLimits[_index];
        if (!offer.active || offer.premiumPerUnit < limits.minPremiumPerUnit) revert UnderwriterVault__InvalidOffer();
        if (_stale(_index, offer, limits)) revert UnderwriterVault__StaleOffer();

        uint256 maximumPayout = uint256(_ceiling - _strike) * _units;
        if (maximumPayout > availableExposure(_index)) revert UnderwriterVault__InsufficientCapacity();
        uint256 premium = uint256(offer.premiumPerUnit) * _units;
        return (premium, maximumPayout);
    }
}
