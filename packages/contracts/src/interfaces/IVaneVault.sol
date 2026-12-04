// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IERC20 } from "@openzeppelin-contracts/token/ERC20/IERC20.sol";

/// @title IVaneVault.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Holds an underwriter's collateral and epoch-specific offers.
interface IVaneVault {
    // ==================== Types ====================

    /// @notice Owner-configured constraints for sales against one index.
    struct RiskLimits {
        /// @notice Maximum locked payout for this index across all unsettled positions, in USDC base units.
        ///         Zero disables new sales.
        uint128 maxExposure;
        /// @notice Minimum premium as a share of maximum payout, in basis points.
        uint16 minPremiumRateBps;
        /// @notice Maximum relative movement from the offer's index price, in basis points.
        uint32 maxIndexMoveBps;
    }

    /// @notice A premium posted against an observed index level.
    struct Offer {
        /// @notice Observed index price when the offer was posted.
        uint192 indexPrice;
        /// @notice Timestamp anchoring the index history checks.
        uint64 postedAt;
        /// @notice Premium in USDC base units per cover unit.
        uint128 premiumPerUnit;
        /// @notice First Unix second at which a purchase against this offer is rejected.
        uint64 validUntil;
        /// @notice Whether this offer remains enabled.
        bool active;
    }

    /// @notice Terms identifying a published offer within one vault epoch.
    struct OfferTerms {
        /// @notice Model feed pricing the cover.
        address index;
        /// @notice Price per cover unit where the payout starts, in USDC base units.
        uint128 strike;
        /// @notice Price per cover unit where the payout is capped, in USDC base units.
        uint128 ceiling;
    }

    // ==================== Events ====================

    /// @notice The vault changed its pricing authority and expiry.
    /// @param _pricer Account authorized to post offers.
    /// @param _pricerExpiry First Unix second at which the pricer is inactive, or zero when revoked.
    event PricerSet(address indexed _pricer, uint64 _pricerExpiry);
    /// @notice The owner set the limits for an index.
    /// @param _index Index being looked up or covered.
    /// @param _limits Exposure cap, minimum premium rate, and maximum index movement.
    event RiskLimitsSet(address indexed _index, RiskLimits _limits);
    /// @notice The pricer published an offer and its index anchor.
    /// @param _epoch Target cover epoch.
    /// @param _index Index being looked up or covered.
    /// @param _offerId Key derived from the epoch, index, strike, and ceiling.
    /// @param _strike Payout strike in USDC base units per cover unit.
    /// @param _ceiling Payout ceiling in USDC base units per cover unit.
    /// @param _premiumPerUnit Premium in USDC base units per cover unit.
    /// @param _indexPrice Index price anchoring the offer.
    /// @param _validUntil First Unix second at which the offer is inactive.
    event PricePosted(
        uint256 indexed _epoch,
        address indexed _index,
        bytes32 indexed _offerId,
        uint128 _strike,
        uint128 _ceiling,
        uint128 _premiumPerUnit,
        uint256 _indexPrice,
        uint64 _validUntil
    );
    /// @notice An offer was disabled.
    /// @param _offerId Key derived from the epoch, index, strike, and ceiling.
    event OfferPaused(bytes32 indexed _offerId);
    /// @notice The vault's sale pause changed.
    /// @param _paused Whether new sales are paused.
    event SalesPauseSet(bool _paused);
    /// @notice The owner withdrew unreserved USDC.
    /// @param _amount Amount withdrawn, in USDC base units.
    event CapitalWithdrawn(uint256 _amount);
    /// @notice USDC was reserved to cover a new position's maximum payout.
    /// @param _index Feed covered by the new position.
    /// @param _amount Maximum payout reserved, in USDC base units.
    event ExposureLocked(address indexed _index, uint256 _amount);
    /// @notice A settled position's maximum payout was released from open exposure.
    /// @param _index Feed covered by the settled position.
    /// @param _amount Maximum payout released, in USDC base units.
    event ExposureReleased(address indexed _index, uint256 _amount);
    /// @notice A payout transfer failed and its amount was reserved for later delivery.
    /// @param _beneficiary Original cover buyer and payout recipient.
    /// @param _amount Payout reserved for the beneficiary, in USDC base units.
    event PayoutDeferred(address indexed _beneficiary, uint256 _amount);
    /// @notice A deferred payout was delivered.
    /// @param _beneficiary Original cover buyer and payout recipient.
    /// @param _amount Deferred payout transferred, in USDC base units.
    event PayoutClaimed(address indexed _beneficiary, uint256 _amount);

    // ==================== Errors ====================

    /// @notice The caller does not have the required role.
    error VaneVault__Unauthorized();
    /// @notice An enabled pricer must have a future expiry.
    error VaneVault__InvalidPricerExpiry();
    /// @notice The caller's pricing authority has expired.
    error VaneVault__PricerExpired();
    /// @notice A dependency or policy input does not satisfy the contract's configuration constraints.
    error VaneVault__InvalidConfiguration();
    /// @notice The action is unavailable in the current epoch or phase.
    error VaneVault__InvalidPhase();
    /// @notice The offer is inactive or its terms fail validation.
    error VaneVault__InvalidOffer();
    /// @notice The vault has published the maximum number of distinct offers for the epoch.
    error VaneVault__OfferLimitReached();
    /// @notice The market has not approved this feed for new cover.
    error VaneVault__UnregisteredFeed();
    /// @notice The premium is below the owner's minimum rate for the offer's maximum payout.
    error VaneVault__PremiumRateTooLow();
    /// @notice The offer is expired, the index is disabled, or the recorded prices require a fresh offer.
    error VaneVault__StaleOffer();
    /// @notice New sales at this vault are paused.
    error VaneVault__SalesPaused();
    /// @notice Free capital or the remaining index limit cannot cover the requested amount.
    error VaneVault__InsufficientCapacity();
    /// @notice The requested payout exceeds the reserved liability.
    error VaneVault__InvalidSettlement();

    // ==================== Configuration ====================

    function associateToken() external;
    function setPricer(address _newPricer, uint64 _newPricerExpiry) external;
    function setRiskLimits(address _index, RiskLimits calldata _limits) external;
    function setSalesPaused(bool _paused) external;

    // ==================== User actions ====================

    function withdrawUnlocked(uint256 _amount) external;
    function postPrice(
        uint256 _epoch,
        address _index,
        uint128 _strike,
        uint128 _ceiling,
        uint128 _premiumPerUnit,
        uint64 _validUntil
    ) external;
    function pauseOffer(uint256 _epoch, address _index, uint128 _strike, uint128 _ceiling) external;
    function lockExposure(uint256 _epoch, address _index, uint128 _strike, uint128 _ceiling, uint128 _units)
        external
        returns (uint256, uint256);
    function releaseExposure(address _index, address _beneficiary, uint256 _maximumPayout, uint256 _payout) external;
    function claimPayout(address _beneficiary) external;

    // ==================== Views ====================

    function availableCapital() external view returns (uint256);
    function availableExposure(address _index) external view returns (uint256);
    function offerId(uint256 _epoch, address _index, uint128 _strike, uint128 _ceiling) external pure returns (bytes32);
    function offerTerms(uint256 _epoch) external view returns (OfferTerms[] memory);
    function quote(uint256 _epoch, address _index, uint128 _strike, uint128 _ceiling, uint128 _units)
        external
        view
        returns (uint256, uint256);
    function MAX_QUOTE_UPDATES() external view returns (uint256);
    function MAX_OFFERS_PER_EPOCH() external view returns (uint256);
    function usdc() external view returns (IERC20);
    function owner() external view returns (address);
    function market() external view returns (address);
    function pricer() external view returns (address);
    function pricerExpiry() external view returns (uint64);
    function salesPaused() external view returns (bool);
    function totalLocked() external view returns (uint256);
    function totalClaimable() external view returns (uint256);
    function lockedByIndex(address _index) external view returns (uint256);
    function claimable(address _beneficiary) external view returns (uint256);
    function riskLimits(address _index) external view returns (uint128, uint16, uint32);
    function offers(bytes32 _offerId) external view returns (uint192, uint64, uint128, uint64, bool);
}
