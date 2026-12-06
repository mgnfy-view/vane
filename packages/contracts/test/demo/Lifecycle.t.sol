// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IERC20 } from "@openzeppelin-contracts/token/ERC20/IERC20.sol";

import { Test } from "forge-std/Test.sol";
import { console2 } from "forge-std/console2.sol";

import { IVaneFeed } from "src/interfaces/IVaneFeed.sol";
import { IVaneMarket } from "src/interfaces/IVaneMarket.sol";
import { IVaneVault } from "src/interfaces/IVaneVault.sol";
import { IVaneWallet } from "src/interfaces/IVaneWallet.sol";

import { HtsFork } from "script/HtsFork.sol";
import { VaneFeed } from "src/VaneFeed.sol";
import { VaneMarket } from "src/VaneMarket.sol";
import { VaneWalletFactory } from "src/VaneWalletFactory.sol";

contract LifecycleTest is Test {
    uint256 private constant FORK_BLOCK = 43_922_759;
    IERC20 private constant USDC = IERC20(0x0000000000000000000000000000000000068cDa);
    uint64 private constant SALE_START = 1_796_392_853;
    uint64 private constant COVER_START = SALE_START + 100;
    uint64 private constant COVER_END = COVER_START + 200;

    address private immutable squall = makeAddr("squall");
    address private immutable squallPricer = makeAddr("squallPricer");
    address private immutable kitefin = makeAddr("kitefin");
    address private immutable kitefinAgent = makeAddr("kitefinAgent");
    address private immutable reporter = makeAddr("reporter");

    VaneFeed private feed;
    VaneMarket private market;
    IVaneVault private vault;
    IVaneWallet private wallet;

    function setUp() public {
        vm.createSelectFork(vm.envOr("HEDERA_FORK_RPC_URL", vm.rpcUrl("hedera_testnet")), FORK_BLOCK);
        assertEq(block.chainid, 296);
        HtsFork.setUp(vm, address(USDC));
        market = new VaneMarket(
            USDC, IVaneMarket.EpochConfig(SALE_START, COVER_START - SALE_START, COVER_END - COVER_START)
        );
        feed = new VaneFeed(
            address(this),
            reporter,
            20e6,
            address(USDC),
            IVaneFeed.Metadata(
                "Anthropic", "claude-opus-5-5", "https://platform.claude.com/docs/en/about-claude/pricing"
            )
        );
        market.addFeed(address(feed));

        deal(address(USDC), squall, 1_500e6);
        vm.startPrank(squall);
        vault = market.createVault(squallPricer, SALE_START + 2 days);
        vault.setRiskLimits(address(feed), IVaneVault.RiskLimits(1_500e6, 100, 1_000));
        assertTrue(USDC.transfer(address(vault), 1_500e6));
        vm.stopPrank();

        VaneWalletFactory factory = new VaneWalletFactory(market);
        vm.prank(kitefin);
        wallet = factory.createWallet(
            kitefinAgent,
            SALE_START + 1 days,
            IVaneWallet.Limits(100e6, 60e6, 1_000, 50),
            new IVaneWallet.CoverCapInput[](0)
        );
        deal(address(USDC), address(wallet), 100e6);
        vm.warp(SALE_START);
    }

    function testSpikeMonthPaysTheBuyer() public {
        uint256 id = _quoteAndBuy();

        console2.log("== 3. Kitefin tries one more unit ==");
        vm.expectRevert(
            abi.encodeWithSelector(IVaneWallet.VaneWallet__ModelCoverLimitExceeded.selector, address(feed), 50, 1, 50)
        );
        _buy(1);
        assertEq(wallet.coveredUnitsByEpoch(0, address(feed)), 50);
        console2.log("The owner capped Opus cover at 50 units, so the contract blocks unit 51.");

        console2.log("== 4. Too early to settle ==");
        vm.warp(COVER_START);
        vm.expectRevert(IVaneMarket.VaneMarket__CoverPeriodNotEnded.selector);
        market.settlePosition(id);
        console2.log("Cover has just begun. The market rejects early settlement.");

        console2.log("== 5. Opus prices rise ==");
        vm.prank(reporter);
        feed.reportPrice(32e6);
        vm.warp(COVER_START + 100);
        vm.prank(reporter);
        feed.reportPrice(48e6);
        vm.warp(COVER_END);
        uint256 average = feed.averagePrice(COVER_START, COVER_END);
        assertEq(average, 40e6);
        console2.log("Half the month at 32 and half at 48 puts the average at %s per unit.", _usdc(average));

        console2.log("== 6. Kitefin gets paid ==");
        market.settleBatch(address(vault), 0, 1);
        uint256 payout = market.positionAt(id).payout;
        assertEq(payout, 800e6);
        assertEq(USDC.balanceOf(address(wallet)), 852.5e6);
        vault.claimPayout(address(wallet));
        assertEq(USDC.balanceOf(address(wallet)), 852.5e6);
        console2.log("Settlement pays %s for 50 units above strike.", _usdc(payout));
        console2.log(
            "The wallet holds %s. The payout already arrived, so claiming again adds nothing.",
            _usdc(USDC.balanceOf(address(wallet)))
        );

        console2.log("== 7. Squall withdraws its remaining capital ==");
        _withdrawAll(747.5e6);

        console2.log("== 8. What cover saved Kitefin ==");
        IVaneMarket.Position memory position = market.positionAt(id);
        uint256 uninsured = average * position.units;
        uint256 insured = uninsured + position.premium - payout;
        assertEq(uninsured, 2_000e6);
        assertEq(insured, 1_247.5e6);
        assertEq(uninsured - insured, 752.5e6);
        assertEq(20e6 * uint256(position.units), 1_000e6);
        assertEq((insured + 0.5e6) / 1e6, 1_248);
        console2.log("Normal month: 1,000 USDC. Uninsured spike: 2,000 USDC.");
        console2.log("With Vane: 1,248 USDC rounded (%s). Saved %s.", _usdc(insured), _usdc(uninsured - insured));
    }

    function testFlatMonthReleasesCollateral() public {
        uint256 id = _quoteAndBuy();
        console2.log("== 3. Opus prices hold steady ==");
        vm.warp(COVER_END);
        uint256 average = feed.averagePrice(COVER_START, COVER_END);
        assertEq(average, 20e6);
        console2.log("Opus averaged %s per unit, below the 24 USDC strike.", _usdc(average));

        console2.log("== 4. Squall earns the premium ==");
        market.settleBatch(address(vault), 0, 1);
        assertTrue(market.positionAt(id).settled);
        assertEq(market.positionAt(id).payout, 0);
        assertEq(USDC.balanceOf(address(wallet)), 52.5e6);
        console2.log("No spike: the buyer paid for protection, and the underwriter earned the premium.");
        _withdrawAll(1_547.5e6);
    }

    function _quoteAndBuy() private returns (uint256) {
        console2.log("== 1. Squall quotes cover ==");
        vm.prank(squallPricer);
        vault.postPrice(0, address(feed), 24e6, 48e6, 0.95e6, COVER_START);
        (uint256 premium,) = market.quote(_order(1));
        assertEq(premium, 0.95e6);
        console2.log(
            "Squall offers Opus cover at a 24 USDC strike and 48 USDC ceiling for %s per unit.", _usdc(premium)
        );

        console2.log("== 2. Kitefin buys 50 units ==");
        uint256 id = _buy(50)[0];
        IVaneMarket.Position memory position = market.positionAt(id);
        assertEq(position.units, 50);
        assertEq(position.premium, 47.5e6);
        assertEq(vault.totalLocked(), 1_200e6);
        assertEq(USDC.balanceOf(address(wallet)), 52.5e6);
        console2.log(
            "Kitefin pays %s. Squall locks %s for the largest possible payout.",
            _usdc(position.premium),
            _usdc(vault.totalLocked())
        );
        return id;
    }

    function _order(uint128 _units) private view returns (IVaneMarket.Order memory) {
        return IVaneMarket.Order(address(vault), address(feed), 0, 24e6, 48e6, _units, uint256(_units) * 0.95e6);
    }

    function _buy(uint128 _units) private returns (uint256[] memory) {
        IVaneMarket.Order[] memory orders = new IVaneMarket.Order[](1);
        orders[0] = _order(_units);
        vm.prank(kitefinAgent);
        return wallet.buyCover(orders);
    }

    function _withdrawAll(uint256 _expected) private {
        assertEq(vault.totalLocked(), 0);
        assertEq(vault.availableCapital(), _expected);
        assertEq(USDC.balanceOf(address(vault)), _expected);
        vm.prank(squall);
        vault.withdrawUnlocked(_expected);
        assertEq(USDC.balanceOf(address(vault)), 0);
        assertEq(USDC.balanceOf(squall), _expected);
        console2.log("The reserve is released. Squall withdraws its entire balance of %s.", _usdc(_expected));
    }

    function _usdc(uint256 _amount) private pure returns (string memory) {
        uint256 cents = _amount % 1e6 / 1e4;
        return string.concat(vm.toString(_amount / 1e6), ".", cents < 10 ? "0" : "", vm.toString(cents), " USDC");
    }
}
