// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IERC20 } from "@openzeppelin-contracts/token/ERC20/IERC20.sol";

/// @title Underwriter vault interface.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Holds an underwriter's collateral and epoch-specific offers.
interface IUnderwriterVault {
    // ==================== Types ====================

    /// @notice Owner-configured constraints for sales against one index.
    struct RiskLimits {
        /// @notice Maximum locked payout in USDC base units. Zero disables sales.
        uint128 maxExposure;
        /// @notice Minimum premium as a share of maximum payout, in basis points.
        uint16 minPremiumRateBps;
        /// @notice Maximum relative change from the previous premium for an offer.
        uint32 maxPremiumMoveBps;
        /// @notice Maximum relative index move since publication.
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

    // ==================== Events ====================

    /// @notice The vault changed its pricing authority and expiry.
    /// @param _pricer Account authorized to post offers.
    /// @param _pricerExpiry First Unix second at which the pricer is inactive, or zero when revoked.
    event PricerSet(address indexed _pricer, uint64 _pricerExpiry);
    /// @notice The owner set the limits for an index.
    /// @param _index Index being looked up or covered.
    /// @param _limits Configured risk or purchase bounds.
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
    /// @notice The owner deposited USDC into the vault.
    /// @param _amount Amount recorded or transferred, in base units.
    event CapitalDeposited(uint256 _amount);
    /// @notice The owner withdrew unreserved USDC.
    /// @param _amount Amount recorded or transferred, in base units.
    event CapitalWithdrawn(uint256 _amount);
    /// @notice USDC was reserved to cover a new position's maximum payout.
    /// @param _index Index being looked up or covered.
    /// @param _amount Amount recorded or transferred, in base units.
    event ExposureLocked(address indexed _index, uint256 _amount);
    /// @notice A settled position's maximum payout was released from open exposure.
    /// @param _index Index being looked up or covered.
    /// @param _amount Amount recorded or transferred, in base units.
    event ExposureReleased(address indexed _index, uint256 _amount);
    /// @notice A payout transfer failed and its amount was reserved for later delivery.
    /// @param _beneficiary Original cover buyer and payout recipient.
    /// @param _amount Amount recorded or transferred, in base units.
    event PayoutDeferred(address indexed _beneficiary, uint256 _amount);
    /// @notice A deferred payout was delivered.
    /// @param _beneficiary Original cover buyer and payout recipient.
    /// @param _amount Amount recorded or transferred, in base units.
    event PayoutClaimed(address indexed _beneficiary, uint256 _amount);

    // ==================== Errors ====================

    /// @notice The caller does not have the required role.
    error UnderwriterVault__Unauthorized();
    /// @notice An enabled pricer must have a future expiry.
    error UnderwriterVault__InvalidPricerExpiry();
    /// @notice The caller's pricing authority has expired.
    error UnderwriterVault__PricerExpired();
    /// @notice A dependency or policy input does not satisfy the contract's configuration constraints.
    error UnderwriterVault__InvalidConfiguration();
    /// @notice The action is unavailable in the current epoch or phase.
    error UnderwriterVault__InvalidPhase();
    /// @notice The offer is inactive or its terms fail validation.
    error UnderwriterVault__InvalidOffer();
    /// @notice The premium is below the owner's minimum rate for the offer's maximum payout.
    error UnderwriterVault__PremiumRateTooLow();
    /// @notice The offer needs a fresh index anchor before purchase.
    error UnderwriterVault__StaleOffer();
    /// @notice New sales at this vault are paused.
    error UnderwriterVault__SalesPaused();
    /// @notice The price change exceeds the configured relative bound.
    error UnderwriterVault__PriceChangeExceedsLimit();
    /// @notice Free capital or the remaining index limit cannot cover the requested amount.
    error UnderwriterVault__InsufficientCapacity();
    /// @notice The vault still has unsettled exposure.
    error UnderwriterVault__OutstandingCover();
    /// @notice The requested payout exceeds the reserved liability.
    error UnderwriterVault__InvalidSettlement();

    // ==================== Configuration ====================

    function associateToken() external;
    function setPricer(address _newPricer, uint64 _newPricerExpiry) external;
    function setRiskLimits(address _index, RiskLimits calldata _limits) external;
    function setSalesPaused(bool _paused) external;

    // ==================== User actions ====================

    function depositCapital(uint256 _amount) external;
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
    function quote(uint256 _epoch, address _index, uint128 _strike, uint128 _ceiling, uint128 _units)
        external
        view
        returns (uint256, uint256);
    function MAX_QUOTE_UPDATES() external view returns (uint256);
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
    function riskLimits(address _index) external view returns (uint128, uint16, uint32, uint32);
    function offers(bytes32 _offerId) external view returns (uint192, uint64, uint128, uint64, bool);
}
