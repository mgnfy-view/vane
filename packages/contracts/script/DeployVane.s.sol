// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin-contracts/token/ERC20/IERC20.sol";
import {SafeCast} from "@openzeppelin-contracts/utils/math/SafeCast.sol";
import {Script} from "forge-std/src/Script.sol";

import {BasketIndex} from "../src/BasketIndex.sol";
import {CoverMarket} from "../src/CoverMarket.sol";
import {ModelFeed} from "../src/ModelFeed.sol";
import {PolicyWalletFactory} from "../src/PolicyWalletFactory.sol";

contract DeployVane is Script {
    error FundingWindowRequired();

    function run()
        external
        returns (CoverMarket market, PolicyWalletFactory factory, ModelFeed[] memory feeds, BasketIndex basket)
    {
        IERC20 usdc = IERC20(vm.envAddress("VANE_USDC"));
        CoverMarket.EpochConfig memory config = CoverMarket.EpochConfig({
            firstSaleStart: SafeCast.toUint64(vm.envUint("VANE_FIRST_SALE_START")),
            saleDuration: SafeCast.toUint64(vm.envUint("VANE_SALE_SECONDS")),
            coverDuration: SafeCast.toUint64(vm.envUint("VANE_COVER_SECONDS")),
            settlementDuration: SafeCast.toUint64(vm.envUint("VANE_SETTLEMENT_SECONDS")),
            maxPositionsPerVault: SafeCast.toUint32(vm.envUint("VANE_MAX_POSITIONS_PER_VAULT")),
            settlementGasLimit: SafeCast.toUint32(vm.envUint("VANE_SETTLEMENT_GAS_LIMIT"))
        });
        // Leave time to configure and fund the vaults before the first sale.
        // forge-lint: disable-next-line(block-timestamp)
        if (config.firstSaleStart <= block.timestamp) revert FundingWindowRequired();

        address feedOwner = vm.envAddress("VANE_FEED_OWNER");
        address reporter = vm.envAddress("VANE_REPORTER");
        uint32 maxChangeBps = SafeCast.toUint32(vm.envUint("VANE_FEED_MAX_CHANGE_BPS"));
        uint192 firstPrice = SafeCast.toUint192(vm.envUint("VANE_FIRST_MODEL_PRICE"));
        uint192 secondPrice = SafeCast.toUint192(vm.envUint("VANE_SECOND_MODEL_PRICE"));
        uint16 firstWeight = SafeCast.toUint16(vm.envUint("VANE_FIRST_MODEL_WEIGHT_BPS"));
        uint16[] memory weights = new uint16[](2);
        weights[0] = firstWeight;
        weights[1] = 10_000 - firstWeight;

        vm.startBroadcast();
        market = new CoverMarket(usdc, config);
        factory = new PolicyWalletFactory(market);
        feeds = new ModelFeed[](2);
        feeds[0] = new ModelFeed(feedOwner, reporter, firstPrice, maxChangeBps);
        feeds[1] = new ModelFeed(feedOwner, reporter, secondPrice, maxChangeBps);
        basket = new BasketIndex(feeds, weights);
        vm.stopBroadcast();
    }
}
