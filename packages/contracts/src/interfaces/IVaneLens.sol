// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IVaneMarket } from "src/interfaces/IVaneMarket.sol";
import { IVaneVault } from "src/interfaces/IVaneVault.sol";
import { IVaneWallet } from "src/interfaces/IVaneWallet.sol";
import { IVaneWalletFactory } from "src/interfaces/IVaneWalletFactory.sol";

/// @title IVaneLens.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Aggregates protocol data for the epoch, feed, offer, wallet, and vault screens.
interface IVaneLens {
    // ==================== Types ====================

    /// @notice Phase of the epoch selected for display. An earlier epoch can settle at the same time.
    enum Phase {
        Funding,
        Sale,
        Cover
    }

    /// @notice Current sale or cover epoch and the concurrent settlement window, if any.
    struct EpochSnapshot {
        /// @notice Zero-based epoch open for sale, in cover, or awaiting its first sale.
        uint256 epoch;
        /// @notice Phase of that epoch.
        Phase phase;
        /// @notice Inclusive start of sales, in Unix seconds.
        uint256 saleStart;
        /// @notice Inclusive start of cover and exclusive end of sales, in Unix seconds.
        uint256 coverStart;
        /// @notice Exclusive end of cover and inclusive start of settlement, in Unix seconds.
        uint256 coverEnd;
        /// @notice Exclusive end of the settlement window, in Unix seconds.
        uint256 settlementEnd;
        /// @notice Whether an earlier epoch is in its settlement window.
        bool settlementOpen;
        /// @notice Epoch in its settlement window. Read only when settlementOpen is true.
        uint256 settlementEpoch;
    }

    /// @notice Identity and latest reported price of an approved model feed.
    struct FeedSnapshot {
        /// @notice Registered feed address.
        address feed;
        /// @notice Provider publishing the API price.
        string provider;
        /// @notice Model identifier used by the provider's API.
        string modelId;
        /// @notice Latest price in USDC base units per million output tokens.
        uint256 currentPrice;
        /// @notice Number of recorded price observations.
        uint256 observationCount;
    }

    /// @notice Published offer terms and executable quote status.
    struct OfferSnapshot {
        /// @notice Model feed used for this offer.
        address feed;
        /// @notice Price at which the payout starts, in USDC base units per cover unit.
        uint128 strike;
        /// @notice Price at which the payout is capped, in USDC base units per cover unit.
        uint128 ceiling;
        /// @notice Posted premium in USDC base units per cover unit.
        uint128 premiumPerUnit;
        /// @notice Exclusive expiry of the quote, in Unix seconds.
        uint64 validUntil;
        /// @notice Remaining payout capacity for this feed, in USDC base units.
        uint256 availableExposure;
        /// @notice Whether the vault currently quotes a purchase of one unit.
        bool live;
    }

    /// @notice Published offers from one vault for the requested epoch.
    struct VaultOffers {
        /// @notice Registered vault address.
        address vault;
        /// @notice Offers in first publication order.
        OfferSnapshot[] offers;
    }

    /// @notice Wallet usage and cap for one approved feed.
    struct WalletFeed {
        /// @notice Registered feed address.
        address feed;
        /// @notice Maximum whole cover units the wallet may buy for the feed in one epoch.
        uint128 cap;
        /// @notice Whether the wallet owner set an explicit cap for this feed.
        bool explicit;
        /// @notice Whole cover units already bought for the feed in the displayed epoch.
        uint256 usedThisEpoch;
    }

    /// @notice Wallet state and purchasing usage for the displayed epoch.
    struct WalletSnapshot {
        /// @notice Wallet address, or zero if the owner has no wallet.
        address wallet;
        /// @notice Current agent key, or zero when revoked.
        address agent;
        /// @notice First Unix second at which the agent key is inactive.
        uint64 agentExpiry;
        /// @notice Current wallet budget, agent limits, and default per-feed cap.
        IVaneWallet.Limits limits;
        /// @notice Wallet balance in USDC base units.
        uint256 balance;
        /// @notice Epoch used for all usage counters in this snapshot.
        uint256 epoch;
        /// @notice Total wallet premium paid for this epoch, in USDC base units.
        uint256 premium;
        /// @notice Premium paid under agent authorization for this epoch, in USDC base units.
        uint256 agentPremium;
        /// @notice Cover unit caps and usage for approved feeds.
        WalletFeed[] feeds;
    }

    /// @notice Vault configuration and outstanding exposure for one approved feed.
    struct VaultFeed {
        /// @notice Registered feed address.
        address feed;
        /// @notice Current exposure, minimum premium rate, and index move limits.
        IVaneVault.RiskLimits limits;
        /// @notice Outstanding locked payout for this feed, in USDC base units.
        uint256 locked;
    }

    /// @notice Vault state, collateral, and model-level risk.
    struct VaultSnapshot {
        /// @notice Vault address, or zero if the owner has no vault.
        address vault;
        /// @notice Current pricer key, or zero when revoked.
        address pricer;
        /// @notice First Unix second at which the pricer key is inactive.
        uint64 pricerExpiry;
        /// @notice Whether new sales are paused.
        bool salesPaused;
        /// @notice Vault balance in USDC base units.
        uint256 balance;
        /// @notice Unreserved collateral in USDC base units.
        uint256 availableCapital;
        /// @notice Outstanding locked payout across all feeds, in USDC base units.
        uint256 totalLocked;
        /// @notice Risk limits and locked exposure for approved feeds.
        VaultFeed[] feeds;
    }

    // ==================== Errors ====================

    /// @notice A dependency is missing or the wallet factory belongs to another market.
    error VaneLens__InvalidConfiguration();
    /// @notice The vault address is absent from the market's vault registry.
    error VaneLens__UnknownVault();

    // ==================== Views ====================

    function getEpoch() external view returns (EpochSnapshot memory);
    function getFeeds() external view returns (FeedSnapshot[] memory);
    function getOfferBoard(uint256 _epoch) external view returns (VaultOffers[] memory);
    function getVaultOffers(address _vault, uint256 _epoch) external view returns (OfferSnapshot[] memory);
    function getWallet(address _owner) external view returns (WalletSnapshot memory);
    function getVault(address _owner) external view returns (VaultSnapshot memory);
    function market() external view returns (IVaneMarket);
    function factory() external view returns (IVaneWalletFactory);
}
