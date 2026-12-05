// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IERC20 } from "@openzeppelin-contracts/token/ERC20/IERC20.sol";

import { SafeCast } from "@openzeppelin-contracts/utils/math/SafeCast.sol";
import { Script } from "forge-std/Script.sol";

import { IVaneFeed } from "src/interfaces/IVaneFeed.sol";
import { IVaneMarket } from "src/interfaces/IVaneMarket.sol";

import { HtsFork } from "script/HtsFork.sol";
import { VaneFeed } from "src/VaneFeed.sol";
import { VaneLens } from "src/VaneLens.sol";
import { VaneMarket } from "src/VaneMarket.sol";
import { VaneWalletFactory } from "src/VaneWalletFactory.sol";

/// @title DeployVane.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Deploy the cover market, wallet factory, configured model feeds, and read-only lens.
/// @dev Reads public configuration. Foundry only broadcasts when the operator supplies broadcast options.
contract DeployVane is Script {
    /// @notice Chain ID whose native HTS facade needs emulation for the deployment dry run.
    uint256 private constant HEDERA_TESTNET_CHAIN_ID = 296;

    // ==================== Types ====================

    /// @notice Metadata and initial price for one model feed.
    struct FeedConfig {
        /// @notice Provider, model ID, and pricing reference.
        IVaneFeed.Metadata metadata;
        /// @notice Starting price in USDC base units per cover unit.
        uint192 initialPrice;
    }

    /// @notice Public configuration for one Vane deployment.
    struct Config {
        /// @notice Native USDC token facade on the selected network.
        IERC20 usdc;
        /// @notice Market timing for sale and cover periods.
        IVaneMarket.EpochConfig epoch;
        /// @notice Contract owner authorized to manage the initial feeds.
        address feedOwner;
        /// @notice Initial authorized reporter for the feeds.
        address reporter;
        /// @notice Feed configurations in deployment and registration order.
        FeedConfig[] feeds;
    }

    // ==================== Errors ====================

    /// @notice The initial funding window must extend beyond the current block.
    error DeployVane__FundingWindowRequired();

    // ==================== User actions ====================

    /// @notice Deploy the market and wallet factory, register the configured feeds, and bind the lens.
    /// @dev Leaves vault creation and funding to each underwriter. Signing uses Foundry CLI wallet options.
    /// @return Newly deployed market.
    /// @return Factory bound to that market.
    /// @return The model feeds in deployment order.
    /// @return Lens that reads from the market and wallet factory.
    function run() external returns (VaneMarket, VaneWalletFactory, IVaneFeed[] memory, VaneLens) {
        Config memory config = _loadConfig();
        // Leave time to configure and fund the vaults before the first sale.
        // forge-lint: disable-next-line(block-timestamp)
        if (config.epoch.firstSaleStart <= block.timestamp) revert DeployVane__FundingWindowRequired();

        // Native USDC is read by the market constructor during Foundry's local script execution.
        if (block.chainid == HEDERA_TESTNET_CHAIN_ID) HtsFork.setUp(vm, address(config.usdc));

        vm.startBroadcast();
        VaneMarket market = new VaneMarket(config.usdc, config.epoch);
        VaneWalletFactory factory = new VaneWalletFactory(market);
        IVaneFeed[] memory feeds = new IVaneFeed[](config.feeds.length);
        for (uint256 i; i < feeds.length; ++i) {
            FeedConfig memory feed = config.feeds[i];
            feeds[i] =
                new VaneFeed(config.feedOwner, config.reporter, feed.initialPrice, address(config.usdc), feed.metadata);
            market.addFeed(address(feeds[i]));
        }
        VaneLens lens = new VaneLens(market, factory);
        vm.stopBroadcast();

        return (market, factory, feeds, lens);
    }

    // ==================== Internal functions ====================

    /// @notice Read the public deployment inputs listed in the contracts environment example.
    /// @return Parsed configuration, with numeric inputs checked against their Solidity types.
    function _loadConfig() internal view returns (Config memory) {
        Config memory config;
        config.usdc = IERC20(vm.envAddress("VANE_USDC"));
        config.epoch = IVaneMarket.EpochConfig({
            firstSaleStart: SafeCast.toUint64(vm.envUint("VANE_FIRST_SALE_START")),
            saleDuration: SafeCast.toUint64(vm.envUint("VANE_SALE_SECONDS")),
            coverDuration: SafeCast.toUint64(vm.envUint("VANE_COVER_SECONDS"))
        });
        uint256 feedCount = vm.envUint("VANE_FEED_COUNT");
        config.feeds = new FeedConfig[](feedCount);
        if (feedCount != 0) {
            config.feedOwner = vm.envAddress("VANE_FEED_OWNER");
            config.reporter = vm.envAddress("VANE_REPORTER");
        }

        for (uint256 i; i < feedCount; ++i) {
            string memory prefix = string.concat("VANE_FEED_", vm.toString(i + 1));
            config.feeds[i] = FeedConfig({
                metadata: IVaneFeed.Metadata({
                    provider: vm.envString(string.concat(prefix, "_PROVIDER")),
                    modelId: vm.envString(string.concat(prefix, "_MODEL_ID")),
                    pricingUrl: vm.envString(string.concat(prefix, "_PRICING_URL"))
                }),
                initialPrice: SafeCast.toUint192(vm.envUint(string.concat(prefix, "_PRICE")))
            });
        }
        return config;
    }
}
