// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IERC20 } from "@openzeppelin-contracts/token/ERC20/IERC20.sol";

import { SafeCast } from "@openzeppelin-contracts/utils/math/SafeCast.sol";
import { Script } from "forge-std/src/Script.sol";

import { ICoverMarket } from "src/interfaces/ICoverMarket.sol";
import { IModelFeed } from "src/interfaces/IModelFeed.sol";

import { CoverMarket } from "src/CoverMarket.sol";
import { ModelFeed } from "src/ModelFeed.sol";
import { PolicyWalletFactory } from "src/PolicyWalletFactory.sol";

/// @title Vane protocol deployment.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Deploy the cover market, wallet factory, and two model feeds.
/// @dev Reads public configuration. Foundry only broadcasts when the operator supplies broadcast options.
contract DeployVane is Script {
    // ==================== Types ====================

    /// @notice Public configuration for one Vane deployment.
    struct Config {
        /// @notice Native USDC token facade on the selected network.
        IERC20 usdc;
        /// @notice Market timing and settlement execution bounds.
        ICoverMarket.EpochConfig epoch;
        /// @notice Contract owner authorized to manage both initial feeds.
        address feedOwner;
        /// @notice Initial authorized reporter for both feeds.
        address reporter;
        /// @notice Relative change bound per price report, in basis points.
        uint32 maxChangeBps;
        /// @notice Starting price for the first feed, in USDC base units per cover unit.
        uint192 firstPrice;
        /// @notice Starting price for the second feed, in USDC base units per cover unit.
        uint192 secondPrice;
        /// @notice Identity and pricing reference for the first model feed.
        IModelFeed.Metadata firstModel;
        /// @notice Identity and pricing reference for the second model feed.
        IModelFeed.Metadata secondModel;
    }

    // ==================== Errors ====================

    /// @notice The initial funding window must extend beyond the current block.
    error DeployVane__FundingWindowRequired();

    // ==================== User actions ====================

    /// @notice Deploy the initial market and index contracts.
    /// @dev Leaves vault creation and funding to each underwriter. Signing uses Foundry CLI wallet options.
    /// @return Newly deployed market.
    /// @return Factory bound to that market.
    /// @return The model feeds in deployment order.
    function run() external returns (CoverMarket, PolicyWalletFactory, IModelFeed[] memory) {
        Config memory config = _loadConfig();
        // Leave time to configure and fund the vaults before the first sale.
        // forge-lint: disable-next-line(block-timestamp)
        if (config.epoch.firstSaleStart <= block.timestamp) revert DeployVane__FundingWindowRequired();

        vm.startBroadcast();
        CoverMarket market = new CoverMarket(config.usdc, config.epoch);
        PolicyWalletFactory factory = new PolicyWalletFactory(market);
        IModelFeed[] memory feeds = new IModelFeed[](2);
        feeds[0] = new ModelFeed(
            config.feedOwner,
            config.reporter,
            config.firstPrice,
            config.maxChangeBps,
            address(config.usdc),
            config.firstModel
        );
        feeds[1] = new ModelFeed(
            config.feedOwner,
            config.reporter,
            config.secondPrice,
            config.maxChangeBps,
            address(config.usdc),
            config.secondModel
        );
        vm.stopBroadcast();

        return (market, factory, feeds);
    }

    // ==================== Internal functions ====================

    /// @notice Read the public deployment inputs listed in the contracts environment example.
    /// @return Parsed configuration, with numeric inputs checked against their Solidity types.
    function _loadConfig() internal view returns (Config memory) {
        Config memory config;
        config.usdc = IERC20(vm.envAddress("VANE_USDC"));
        config.epoch = ICoverMarket.EpochConfig({
            firstSaleStart: SafeCast.toUint64(vm.envUint("VANE_FIRST_SALE_START")),
            saleDuration: SafeCast.toUint64(vm.envUint("VANE_SALE_SECONDS")),
            coverDuration: SafeCast.toUint64(vm.envUint("VANE_COVER_SECONDS")),
            settlementDuration: SafeCast.toUint64(vm.envUint("VANE_SETTLEMENT_SECONDS")),
            maxPositionsPerVault: SafeCast.toUint32(vm.envUint("VANE_MAX_POSITIONS_PER_VAULT")),
            settlementGasLimit: SafeCast.toUint32(vm.envUint("VANE_SETTLEMENT_GAS_LIMIT"))
        });
        config.feedOwner = vm.envAddress("VANE_FEED_OWNER");
        config.reporter = vm.envAddress("VANE_REPORTER");
        config.maxChangeBps = SafeCast.toUint32(vm.envUint("VANE_FEED_MAX_CHANGE_BPS"));
        config.firstPrice = SafeCast.toUint192(vm.envUint("VANE_FIRST_MODEL_PRICE"));
        config.secondPrice = SafeCast.toUint192(vm.envUint("VANE_SECOND_MODEL_PRICE"));
        config.firstModel = IModelFeed.Metadata({
            provider: vm.envString("VANE_FIRST_MODEL_PROVIDER"),
            modelId: vm.envString("VANE_FIRST_MODEL_ID"),
            pricingUrl: vm.envString("VANE_FIRST_MODEL_PRICING_URL")
        });
        config.secondModel = IModelFeed.Metadata({
            provider: vm.envString("VANE_SECOND_MODEL_PROVIDER"),
            modelId: vm.envString("VANE_SECOND_MODEL_ID"),
            pricingUrl: vm.envString("VANE_SECOND_MODEL_PRICING_URL")
        });
        return config;
    }
}
