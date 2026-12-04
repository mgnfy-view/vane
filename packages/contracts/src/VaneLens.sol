// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IVaneFeed } from "src/interfaces/IVaneFeed.sol";
import { IVaneLens } from "src/interfaces/IVaneLens.sol";
import { IVaneMarket } from "src/interfaces/IVaneMarket.sol";
import { IVaneVault } from "src/interfaces/IVaneVault.sol";
import { IVaneWallet } from "src/interfaces/IVaneWallet.sol";
import { IVaneWalletFactory } from "src/interfaces/IVaneWalletFactory.sol";

/// @title VaneLens.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Read the protocol data needed for each dashboard screen in one call.
/// @dev Reads the market, its vaults and feeds, and wallets created by the bound factory.
contract VaneLens is IVaneLens {
    // ==================== Immutables ====================

    /// @notice Market whose clock, feeds, and vaults the lens reads.
    IVaneMarket public immutable market;

    /// @notice Wallet registry for the same market.
    IVaneWalletFactory public immutable factory;

    // ==================== Initialization ====================

    /// @notice Bind to a market and its wallet factory.
    /// @param _market Market providing the shared epoch clock and the feed and vault lists.
    /// @param _factory Factory whose implementation uses the supplied market.
    constructor(IVaneMarket _market, IVaneWalletFactory _factory) {
        if (
            address(_market) == address(0) || address(_factory) == address(0)
                || _factory.implementation().market() != _market
        ) revert VaneLens__InvalidConfiguration();

        market = _market;
        factory = _factory;
    }

    // ==================== Internal functions ====================

    /// @notice Select the epoch on sale or, between sales, the epoch whose cover is active.
    /// @return Selected epoch. Zero before the first sale.
    /// @return Phase of the selected epoch.
    function _displayEpoch() private view returns (uint256, Phase) {
        (bool saleOpen, uint256 saleEpoch) = market.currentSaleEpoch();
        if (saleOpen) return (saleEpoch, Phase.Sale);

        // Outside a sale, the first cover start anchors the displayed epoch.
        // forge-lint: disable-next-line(unused-return)
        (, uint256 firstCoverStart,,) = market.epochTimes(0);
        uint256 timestamp = block.timestamp;
        // The displayed phase uses the market's chain-time schedule.
        // forge-lint: disable-next-line(block-timestamp)
        if (timestamp < firstCoverStart) return (0, Phase.Funding);

        return ((timestamp - firstCoverStart) / market.coverDuration(), Phase.Cover);
    }

    /// @notice Read one published offer, including whether a one-unit quote succeeds.
    /// @param _vault Vault that published the offer.
    /// @param _epoch Epoch of the offer.
    /// @param _terms Feed, strike and ceiling identifying the offer.
    /// @return Offer terms and current availability.
    function _offerSnapshot(IVaneVault _vault, uint256 _epoch, IVaneVault.OfferTerms memory _terms)
        private
        view
        returns (OfferSnapshot memory)
    {
        OfferSnapshot memory result;
        result.feed = _terms.index;
        result.strike = _terms.strike;
        result.ceiling = _terms.ceiling;
        // Each listed offer needs its own terms, capacity, and quote check.
        // forge-lint: disable-start(calls-loop)
        bytes32 id = _vault.offerId(_epoch, result.feed, result.strike, result.ceiling);
        // The snapshot displays premium and expiry, and quote success determines whether it is live.
        // forge-lint: disable-next-line(unused-return)
        (,, result.premiumPerUnit, result.validUntil,) = _vault.offers(id);
        result.availableExposure = _vault.availableExposure(result.feed);

        try _vault.quote(_epoch, result.feed, result.strike, result.ceiling, 1) returns (uint256, uint256) {
            result.live = true;
        } catch { }
        // forge-lint: disable-end(calls-loop)

        return result;
    }

    /// @notice Read the offer snapshots for one registered vault and epoch.
    /// @param _vault Vault that published the offers.
    /// @param _epoch Epoch to list.
    /// @return Published offers in first publication order.
    function _vaultOfferSnapshots(IVaneVault _vault, uint256 _epoch) private view returns (OfferSnapshot[] memory) {
        // The board reads each vault's bounded list of offers for the epoch.
        // forge-lint: disable-next-line(calls-loop)
        IVaneVault.OfferTerms[] memory terms = _vault.offerTerms(_epoch);
        OfferSnapshot[] memory result = new OfferSnapshot[](terms.length);
        for (uint256 i; i < terms.length; ++i) {
            result[i] = _offerSnapshot(_vault, _epoch, terms[i]);
        }

        return result;
    }

    // ==================== External views ====================

    /// @notice Read the displayed epoch, its boundaries, and any concurrent settlement window.
    /// @dev Sales take display precedence over cover. Before the first sale, the boundaries are for epoch zero.
    /// @return Snapshot of the market clock.
    function getEpoch() external view returns (EpochSnapshot memory) {
        EpochSnapshot memory result;
        (result.epoch, result.phase) = _displayEpoch();
        (result.saleStart, result.coverStart, result.coverEnd, result.settlementEnd) = market.epochTimes(result.epoch);

        if (result.phase != Phase.Funding && market.isCapitalWindowOpen()) {
            // Settlement epochs begin at cover end, which anchors this calculation.
            // forge-lint: disable-next-line(unused-return)
            (,, uint256 firstCoverEnd,) = market.epochTimes(0);
            result.settlementOpen = true;
            result.settlementEpoch = (block.timestamp - firstCoverEnd) / market.coverDuration();
        }

        return result;
    }

    /// @notice Read metadata and price data for every approved feed.
    /// @return Feed summaries in the market's registry order.
    function getFeeds() external view returns (FeedSnapshot[] memory) {
        address[] memory feedAddresses = market.feeds();
        FeedSnapshot[] memory result = new FeedSnapshot[](feedAddresses.length);
        for (uint256 i; i < feedAddresses.length; ++i) {
            IVaneFeed feed = IVaneFeed(feedAddresses[i]);
            // Each snapshot reads data from its own approved feed.
            // forge-lint: disable-start(calls-loop)
            // Feed summaries expose provider and model ID and omit the pricing URL.
            // forge-lint: disable-next-line(unused-return)
            (string memory provider, string memory modelId,) = feed.metadata();
            result[i] = FeedSnapshot(address(feed), provider, modelId, feed.currentPrice(), feed.observationCount());
            // forge-lint: disable-end(calls-loop)
        }

        return result;
    }

    /// @notice Read every offer published for the epoch, grouped by vault.
    /// @dev Expired, paused, or otherwise unquotable offers are included with live set to false.
    ///      Read individual vaults with getVaultOffers to bound the scope of each RPC call.
    /// @param _epoch Epoch to list.
    /// @return Offer groups in vault creation order.
    function getOfferBoard(uint256 _epoch) external view returns (VaultOffers[] memory) {
        address[] memory vaultAddresses = market.vaults();
        VaultOffers[] memory result = new VaultOffers[](vaultAddresses.length);
        for (uint256 i; i < vaultAddresses.length; ++i) {
            address vault = vaultAddresses[i];
            result[i] = VaultOffers(vault, _vaultOfferSnapshots(IVaneVault(vault), _epoch));
        }

        return result;
    }

    /// @notice Read offers from one registered vault for an epoch.
    /// @dev Expired, paused, or otherwise unquotable offers are included with live set to false.
    /// @param _vault Registered vault to query.
    /// @param _epoch Epoch to list.
    /// @return Published offers in first publication order.
    function getVaultOffers(address _vault, uint256 _epoch) external view returns (OfferSnapshot[] memory) {
        if (!market.isVault(_vault)) revert VaneLens__UnknownVault();

        return _vaultOfferSnapshots(IVaneVault(_vault), _epoch);
    }

    /// @notice Read a buyer's wallet configuration, balance, and displayed-epoch usage.
    /// @dev An owner without a wallet receives a zero address and an empty feed list.
    /// @param _owner Wallet owner.
    /// @return Wallet summary and usage for each approved feed.
    function getWallet(address _owner) external view returns (WalletSnapshot memory) {
        WalletSnapshot memory result;
        (result.epoch,) = _displayEpoch();
        result.wallet = factory.walletOf(_owner);
        if (result.wallet == address(0)) return result;

        IVaneWallet wallet = IVaneWallet(result.wallet);
        result.agent = wallet.agent();
        result.agentExpiry = wallet.agentExpiry();
        (
            result.limits.epochPremiumBudget,
            result.limits.agentAllowance,
            result.limits.maxPremiumRateBps,
            result.limits.defaultCoverUnits
        ) = wallet.limits();
        result.balance = market.usdc().balanceOf(result.wallet);
        result.premium = wallet.premiumByEpoch(result.epoch);
        result.agentPremium = wallet.agentPremiumByEpoch(result.epoch);

        address[] memory feedAddresses = market.feeds();
        result.feeds = new WalletFeed[](feedAddresses.length);
        for (uint256 i; i < feedAddresses.length; ++i) {
            address feed = feedAddresses[i];
            // Wallet limits and usage are tracked separately for each feed.
            // forge-lint: disable-start(calls-loop)
            (uint128 cap, bool explicit) = wallet.capFor(feed);
            result.feeds[i] = WalletFeed(feed, cap, explicit, wallet.coveredUnitsByEpoch(result.epoch, feed));
            // forge-lint: disable-end(calls-loop)
        }

        return result;
    }

    /// @notice Read an underwriter's vault configuration, balance, and collateral usage.
    /// @dev An owner without a vault receives a zero address and an empty feed list.
    /// @param _owner Vault owner.
    /// @return Vault summary and risk for each approved feed.
    function getVault(address _owner) external view returns (VaultSnapshot memory) {
        VaultSnapshot memory result;
        result.vault = market.vaultOf(_owner);
        if (result.vault == address(0)) return result;

        IVaneVault vault = IVaneVault(result.vault);
        result.pricer = vault.pricer();
        result.pricerExpiry = vault.pricerExpiry();
        result.salesPaused = vault.salesPaused();
        result.balance = market.usdc().balanceOf(result.vault);
        result.availableCapital = vault.availableCapital();
        result.totalLocked = vault.totalLocked();

        address[] memory feedAddresses = market.feeds();
        result.feeds = new VaultFeed[](feedAddresses.length);
        for (uint256 i; i < feedAddresses.length; ++i) {
            address feed = feedAddresses[i];
            IVaneVault.RiskLimits memory limits;
            // Vault limits and locked collateral are tracked separately for each feed.
            // forge-lint: disable-start(calls-loop)
            (limits.maxExposure, limits.minPremiumRateBps, limits.maxIndexMoveBps) = vault.riskLimits(feed);
            result.feeds[i] = VaultFeed(feed, limits, vault.lockedByIndex(feed));
            // forge-lint: disable-end(calls-loop)
        }

        return result;
    }
}
