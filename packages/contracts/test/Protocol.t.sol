// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IERC20 } from "@openzeppelin-contracts/token/ERC20/IERC20.sol";
import { IHRC719 } from "hedera-forking/contracts/IHRC719.sol";

import { Test } from "forge-std/Test.sol";
import { Hsc } from "hedera-forking/contracts/Hsc.sol";
import { HTS_ADDRESS, HtsSystemContract } from "hedera-forking/contracts/HtsSystemContract.sol";
import { HtsSystemContractJson } from "hedera-forking/contracts/HtsSystemContractJson.sol";

import { IVaneFeed } from "src/interfaces/IVaneFeed.sol";
import { IVaneLens } from "src/interfaces/IVaneLens.sol";
import { IVaneMarket } from "src/interfaces/IVaneMarket.sol";
import { IVaneVault } from "src/interfaces/IVaneVault.sol";
import { IVaneWallet } from "src/interfaces/IVaneWallet.sol";

import { VaneFeed } from "src/VaneFeed.sol";
import { VaneLens } from "src/VaneLens.sol";
import { VaneMarket } from "src/VaneMarket.sol";
import { VaneWalletFactory } from "src/VaneWalletFactory.sol";

contract ForkHts is HtsSystemContractJson {
    function installHip719Proxy(address _token) external {
        deployHIP719Proxy(_token);
    }
}

contract ProtocolTest is Test {
    uint256 private constant FORK_BLOCK = 43_922_759;
    IERC20 private constant USDC = IERC20(0x0000000000000000000000000000000000068cDa);
    // Sales begin ten seconds after the pinned block's timestamp.
    uint64 private constant SALE_START = 1_796_392_853;
    uint64 private constant COVER_START = SALE_START + 100;
    uint64 private constant COVER_END = COVER_START + 200;
    uint64 private constant NEXT_SALE_START = SALE_START + 200;
    uint64 private constant AGENT_EXPIRY = SALE_START + 1 days;
    uint64 private constant PRICER_EXPIRY = SALE_START + 2 days;
    uint64 private constant QUOTE_LIFETIME = 30;
    uint128 private constant STRIKE = 2e6;
    uint128 private constant CEILING = 4e6;
    uint128 private constant PREMIUM = 0.2e6;
    uint128 private constant CAPITAL = 100e6;
    uint128 private constant DEFAULT_COVER_UNITS = 24;

    address private immutable writer = makeAddr("underwriter");
    address private immutable secondWriter = makeAddr("other underwriter");
    address private immutable pricer = makeAddr("pricer");
    address private immutable buyer = makeAddr("buyer");
    address private immutable agent = makeAddr("agent");
    address private immutable reporter = makeAddr("reporter");

    VaneMarket private market;
    VaneWalletFactory private factory;
    VaneLens private lens;
    IVaneWallet private wallet;
    IVaneVault private vault;
    IVaneVault private secondVault;
    VaneFeed private firstFeed;
    VaneFeed private secondFeed;

    function setUp() public {
        vm.createSelectFork(vm.envOr("HEDERA_FORK_RPC_URL", vm.rpcUrl("hedera_testnet")), FORK_BLOCK);
        assertEq(block.chainid, 296);
        Hsc.htsSetup();
        // Hashio exposes the HTS facade as an EIP-7702 designation. The emulator expects HIP-719 proxy calldata.
        if (keccak256(address(USDC).code) == keccak256(abi.encodePacked(hex"ef0100", HTS_ADDRESS))) {
            vm.etch(HTS_ADDRESS, type(ForkHts).runtimeCode);
            ForkHts(HTS_ADDRESS).installHip719Proxy(address(USDC));
        }

        market = new VaneMarket(
            USDC, IVaneMarket.EpochConfig(SALE_START, COVER_START - SALE_START, COVER_END - COVER_START)
        );
        factory = new VaneWalletFactory(market);
        lens = new VaneLens(market, factory);

        firstFeed = new VaneFeed(
            address(this),
            reporter,
            3e6,
            address(USDC),
            IVaneFeed.Metadata("First Provider", "first-model", "https://example.com/first")
        );
        secondFeed = new VaneFeed(
            address(this),
            reporter,
            4e6,
            address(USDC),
            IVaneFeed.Metadata("Second Provider", "second-model", "https://example.com/second")
        );
        market.addFeed(address(firstFeed));
        market.addFeed(address(secondFeed));

        IVaneWallet.CoverCapInput[] memory caps = new IVaneWallet.CoverCapInput[](1);
        caps[0] = IVaneWallet.CoverCapInput(address(secondFeed), 12);
        vm.prank(buyer);
        wallet =
            factory.createWallet(agent, AGENT_EXPIRY, IVaneWallet.Limits(10e6, 3e6, 2_000, DEFAULT_COVER_UNITS), caps);
        deal(address(USDC), address(wallet), 100e6);
        // Cache the initial zero allowance in the shared fork fixture.
        assertEq(USDC.allowance(address(wallet), address(market)), 0);

        vault = _fundVault(writer, false);
        secondVault = _fundVault(secondWriter, true);

        vm.warp(SALE_START);
        _post(vault, 0, firstFeed, PREMIUM);
        _post(secondVault, 0, firstFeed, 0.3e6);
        _post(secondVault, 0, secondFeed, 0.3e6);
    }

    // ==================== Purchase and settlement ====================

    function testAgentBuysAndSettlesTwoModelsOnHederaFork() public {
        assertEq(factory.walletOf(buyer), address(wallet));
        _assertAssociated(address(wallet));
        _assertAssociated(address(vault));

        IVaneMarket.Order[] memory orders = new IVaneMarket.Order[](2);
        orders[0] = _order(vault, 0, 4);
        orders[1] = _order(secondVault, 0, 6);
        orders[1].index = address(secondFeed);
        vm.expectEmit(true, false, false, true, address(wallet));
        emit IVaneWallet.CoverBought(0, 2.6e6, 10, true);
        vm.prank(agent);
        uint256[] memory ids = wallet.buyCover(orders);

        assertEq(USDC.allowance(address(wallet), address(market)), 0);
        assertEq(vault.totalLocked(), 8e6);
        assertEq(secondVault.totalLocked(), 12e6);

        vm.expectRevert(IVaneMarket.VaneMarket__CoverPeriodNotEnded.selector);
        market.settlePosition(ids[0]);
        vm.warp(COVER_START);
        vm.prank(reporter);
        secondFeed.reportPrice(5e6);
        vm.warp(COVER_START + 100);
        vm.prank(reporter);
        firstFeed.reportPrice(4e6);
        vm.warp(COVER_END);
        vm.prank(reporter);
        firstFeed.reportPrice(1e6);

        market.settleBatch(address(vault), 0, 1);
        market.settleBatch(address(secondVault), 0, 1);
        assertEq(market.positionAt(ids[0]).payout, 6e6);
        assertEq(market.positionAt(ids[1]).payout, 12e6);
        assertEq(vault.totalLocked(), 0);
        market.settlePosition(ids[0]);
        assertEq(USDC.balanceOf(address(wallet)), 115.4e6);
    }

    function testRemovingFeedStopsPurchasesAndAllowsLateSettlement() public {
        _buy(vault, 0, 3);
        address feed = address(firstFeed);
        _setCoverCap(feed, DEFAULT_COVER_UNITS);
        market.removeFeed(feed);

        vm.expectRevert(IVaneVault.VaneVault__UnregisteredFeed.selector);
        _buy(vault, 0, 1);

        vm.warp(COVER_END + 1 days);
        market.settlePosition(0);
        assertEq(market.positionAt(0).payout, 3e6);
        assertEq(vault.totalLocked(), 0);
    }

    function testOwnerCanWithdrawOnlyUnreservedCapitalDuringSale() public {
        _buy(vault, 0, 4);
        uint256 unlocked = vault.availableCapital();
        assertEq(unlocked, 92.8e6);

        vm.expectRevert(IVaneVault.VaneVault__Unauthorized.selector);
        vm.prank(pricer);
        vault.withdrawUnlocked(1);

        vm.expectRevert(IVaneVault.VaneVault__InsufficientCapacity.selector);
        vm.prank(writer);
        vault.withdrawUnlocked(unlocked + 1);

        vm.prank(writer);
        vault.withdrawUnlocked(unlocked);
        assertEq(USDC.balanceOf(writer), unlocked);
        assertEq(USDC.balanceOf(address(vault)), 8e6);
        assertEq(vault.totalLocked(), 8e6);

        vm.expectRevert(IVaneVault.VaneVault__InsufficientCapacity.selector);
        market.quote(_order(vault, 0, 1));

        vm.warp(COVER_END);
        market.settlePosition(0);
        assertEq(market.positionAt(0).payout, 4e6);
        assertEq(vault.availableCapital(), 4e6);
    }

    function testBlockedPayoutRemainsReservedAndCanBeRetried() public {
        _buy(vault, 0, 10);
        // Inject a rejected transfer while keeping the forked USDC facade for funding and retries.
        vm.mockCall(address(USDC), abi.encodeCall(IERC20.transfer, (address(wallet), 10e6)), abi.encode(false));
        vm.warp(COVER_END);
        market.settleBatch(address(vault), 0, 1);
        assertEq(vault.totalLocked(), 0);
        assertEq(vault.claimable(address(wallet)), 10e6);
        assertEq(vault.availableCapital(), 92e6);

        vm.warp(COVER_END + 1 days);
        vm.expectRevert(IVaneVault.VaneVault__InsufficientCapacity.selector);
        vm.prank(writer);
        vault.withdrawUnlocked(92e6 + 1);

        vm.prank(writer);
        vault.withdrawUnlocked(92e6);
        assertEq(USDC.balanceOf(address(vault)), 10e6);

        vm.clearMockedCalls();
        vault.claimPayout(address(wallet));
        assertEq(USDC.balanceOf(address(wallet)), 108e6);
        assertEq(vault.totalClaimable(), 0);
    }

    // ==================== Vault offers and risk limits ====================

    function testVaultCapsDistinctOffersAndAllowsRepricing() public {
        uint256 cap = vault.MAX_OFFERS_PER_EPOCH();
        assertEq(cap, 32);
        address feed = address(firstFeed);
        uint64 validUntil = SALE_START + QUOTE_LIFETIME;
        vm.startPrank(pricer);
        for (uint256 i = 1; i < cap; ++i) {
            vault.postPrice(0, feed, STRIKE, CEILING + uint128(i), PREMIUM, validUntil);
        }
        vault.pauseOffer(0, feed, STRIKE, CEILING);
        vm.expectRevert(IVaneVault.VaneVault__OfferLimitReached.selector);
        vault.postPrice(0, feed, STRIKE, CEILING + uint128(cap), PREMIUM, validUntil);
        vm.stopPrank();

        _post(vault, 0, firstFeed, PREMIUM + 1);
        IVaneLens.OfferSnapshot[] memory epochOffers = lens.getVaultOffers(address(vault), 0);
        assertEq(epochOffers.length, cap);
        assertEq(epochOffers[0].premiumPerUnit, PREMIUM + 1);
        assertTrue(epochOffers[0].live);

        vm.warp(NEXT_SALE_START);
        _post(vault, 1, firstFeed, PREMIUM);
        assertEq(lens.getVaultOffers(address(vault), 1).length, 1);
        assertEq(lens.getVaultOffers(address(vault), 0).length, cap);
    }

    function testVaultEnforcesCurrentPremiumRateFloor() public {
        IVaneVault.RiskLimits memory limits = IVaneVault.RiskLimits(CAPITAL, 1_001, 1_000);
        vm.expectRevert(IVaneVault.VaneVault__Unauthorized.selector);
        vm.prank(pricer);
        vault.setRiskLimits(address(firstFeed), limits);
        vm.prank(writer);
        vault.setRiskLimits(address(firstFeed), limits);

        vm.expectRevert(IVaneVault.VaneVault__PremiumRateTooLow.selector);
        market.quote(_order(vault, 0, 1));
        vm.expectRevert(IVaneVault.VaneVault__PremiumRateTooLow.selector);
        _post(vault, 0, firstFeed, PREMIUM);
        _post(vault, 0, firstFeed, 0.2002e6);
        (uint256 premium,) = market.quote(_order(vault, 0, 1));
        assertEq(premium, 0.2002e6);
    }

    function testPricerExpiryStopsWritesAtBoundary() public {
        uint64 expiry = SALE_START + 1;
        vm.prank(writer);
        vault.setPricer(pricer, expiry);

        vm.warp(expiry);
        vm.expectRevert(IVaneVault.VaneVault__PricerExpired.selector);
        _post(vault, 0, firstFeed, PREMIUM);

        _buy(vault, 0, 1);
        vm.prank(writer);
        vault.pauseOffer(0, address(firstFeed), STRIKE, CEILING);
        vm.expectRevert(IVaneVault.VaneVault__InvalidOffer.selector);
        market.quote(_order(vault, 0, 1));
    }

    function testVaultRiskAndBatchRollback() public {
        vm.prank(writer);
        vault.setRiskLimits(address(firstFeed), IVaneVault.RiskLimits(12e6, 500, 1_000));
        IVaneMarket.Order[] memory orders = new IVaneMarket.Order[](2);
        orders[0] = _order(vault, 0, 5);
        orders[1] = _order(vault, 0, 5);
        vm.expectRevert(IVaneVault.VaneVault__InsufficientCapacity.selector);
        vm.prank(agent);
        wallet.buyCover(orders);

        assertEq(vault.totalLocked(), 0);
        assertEq(USDC.balanceOf(address(wallet)), 100e6);
        (uint256 sold,) = market.epochStatus(address(vault), 0);
        assertEq(sold, 0);
        assertEq(wallet.premiumByEpoch(0), 0);
        assertEq(wallet.agentPremiumByEpoch(0), 0);
        assertEq(wallet.coveredUnitsByEpoch(0, address(firstFeed)), 0);
    }

    // ==================== Wallet budgets and agent permissions ====================

    function testWalletAppliesSharedEpochBudgetToOwnerAndAgent() public {
        vm.prank(buyer);
        wallet.setLimits(IVaneWallet.Limits(1e6, 1e6, 2_000, DEFAULT_COVER_UNITS));

        vm.expectEmit(true, false, false, true, address(wallet));
        emit IVaneWallet.CoverBought(0, 0.6e6, 3, false);
        vm.prank(buyer);
        wallet.buyCover(_single(_order(vault, 0, 3)));
        assertEq(wallet.agentPremiumByEpoch(0), 0);

        vm.expectEmit(true, false, false, true, address(wallet));
        emit IVaneWallet.CoverBought(0, 0.4e6, 2, true);
        _buy(vault, 0, 2);
        assertEq(wallet.premiumByEpoch(0), 1e6);
        assertEq(wallet.agentPremiumByEpoch(0), 0.4e6);

        vm.expectRevert(IVaneWallet.VaneWallet__BudgetExceeded.selector);
        _buy(vault, 0, 1);
        vm.expectRevert(IVaneWallet.VaneWallet__BudgetExceeded.selector);
        vm.prank(buyer);
        wallet.buyCover(_single(_order(vault, 0, 1)));
    }

    function testAgentAllowanceAccumulatesAcrossBatchesAndResetsByEpoch() public {
        IVaneWallet.Limits memory limits = IVaneWallet.Limits(5e6, 1e6, 2_000, DEFAULT_COVER_UNITS);
        vm.expectRevert(IVaneWallet.VaneWallet__Unauthorized.selector);
        vm.prank(agent);
        wallet.setLimits(limits);
        vm.prank(buyer);
        wallet.setLimits(limits);

        _buy(vault, 0, 2);
        _buy(secondVault, 0, 2);
        assertEq(wallet.agentPremiumByEpoch(0), 1e6);

        vm.expectRevert(IVaneWallet.VaneWallet__AgentAllowanceExceeded.selector);
        _buy(vault, 0, 1);
        assertEq(wallet.premiumByEpoch(0), 1e6);
        assertEq(wallet.coveredUnitsByEpoch(0, address(firstFeed)), 4);

        vm.prank(buyer);
        wallet.buyCover(_single(_order(vault, 0, 1)));
        assertEq(wallet.premiumByEpoch(0), 1.2e6);
        assertEq(wallet.agentPremiumByEpoch(0), 1e6);

        vm.warp(NEXT_SALE_START);
        _post(vault, 1, firstFeed, PREMIUM);
        _buy(vault, 1, 5);
        assertEq(wallet.premiumByEpoch(1), 1e6);
        assertEq(wallet.agentPremiumByEpoch(1), 1e6);
    }

    function testHigherRateOrderInBatchRequiresOwner() public {
        vm.prank(buyer);
        wallet.setLimits(IVaneWallet.Limits(10e6, 3e6, 1_250, DEFAULT_COVER_UNITS));
        IVaneMarket.Order[] memory orders = new IVaneMarket.Order[](2);
        orders[0] = _order(vault, 0, 1);
        orders[1] = _order(secondVault, 0, 1);

        // The batch averages 12.5%, while the second order costs 15% of its maximum payout.
        vm.expectRevert(abi.encodeWithSelector(IVaneWallet.VaneWallet__PremiumRateExceeded.selector, 1));
        vm.prank(agent);
        wallet.buyCover(orders);

        vm.prank(buyer);
        wallet.buyCover(orders);
        assertEq(wallet.premiumByEpoch(0), 0.5e6);
        assertEq(wallet.coveredUnitsByEpoch(0, address(firstFeed)), 2);
    }

    function testAgentExpiresAtBoundaryAndOwnerCanRenewIt() public {
        vm.expectRevert(IVaneWallet.VaneWallet__Unauthorized.selector);
        vm.prank(pricer);
        wallet.buyCover(_single(_order(vault, 0, 1)));

        uint64 expiry = SALE_START + 1;
        vm.prank(buyer);
        wallet.setAgent(agent, expiry);
        _buy(vault, 0, 1);

        vm.warp(expiry);
        vm.expectRevert(IVaneWallet.VaneWallet__AgentExpired.selector);
        _buy(vault, 0, 1);

        vm.prank(buyer);
        wallet.buyCover(_single(_order(vault, 0, 1)));

        vm.prank(buyer);
        wallet.setAgent(agent, AGENT_EXPIRY);
        _buy(vault, 0, 1);
    }

    function testClearingExplicitZeroCapRestoresDefaultWithoutResettingUsage() public {
        _buy(vault, 0, 2);
        address feed = address(firstFeed);
        _setCoverCap(feed, 0);

        vm.expectRevert(abi.encodeWithSelector(IVaneWallet.VaneWallet__ModelCoverLimitExceeded.selector, feed, 2, 1, 0));
        _buy(vault, 0, 1);

        address[] memory feeds = new address[](1);
        feeds[0] = feed;
        vm.prank(buyer);
        wallet.clearCoverCaps(feeds);

        _buy(vault, 0, 1);
        IVaneLens.WalletSnapshot memory summary = lens.getWallet(buyer);
        assertEq(summary.feeds[0].cap, DEFAULT_COVER_UNITS);
        assertFalse(summary.feeds[0].explicit);
        assertEq(summary.feeds[0].usedThisEpoch, 3);
        vm.expectRevert(
            abi.encodeWithSelector(
                IVaneWallet.VaneWallet__ModelCoverLimitExceeded.selector, feed, 3, 22, DEFAULT_COVER_UNITS
            )
        );
        _buy(secondVault, 0, 22);
    }

    // ==================== Feed reporting and quote freshness ====================

    function testReporterRotationProtectsPriceCheckpoints() public {
        address nextReporter = makeAddr("replacement reporter");
        firstFeed.setReporter(reporter, false);
        firstFeed.setReporter(nextReporter, true);

        uint64 timestamp = SALE_START + 1;
        vm.warp(timestamp);
        vm.expectRevert(abi.encodeWithSelector(IVaneFeed.VaneFeed__UnauthorizedReporter.selector, reporter));
        vm.prank(reporter);
        firstFeed.reportPrice(4e6);

        vm.expectEmit(true, false, false, true, address(firstFeed));
        emit IVaneFeed.PriceReported(timestamp, 4e6, 33e6);
        vm.prank(nextReporter);
        firstFeed.reportPrice(4e6);

        vm.expectRevert(abi.encodeWithSelector(IVaneFeed.VaneFeed__TimestampAlreadyReported.selector, timestamp));
        vm.prank(nextReporter);
        firstFeed.reportPrice(2e6);
        assertEq(firstFeed.currentPrice(), 4e6);
    }

    function testFeedMoveRequiresFreshQuoteEvenAfterRecovery() public {
        vm.warp(SALE_START + 1);
        vm.prank(reporter);
        firstFeed.reportPrice(4e6);
        assertEq(lens.getFeeds()[0].currentPrice, 4e6);
        vm.warp(SALE_START + 2);
        vm.prank(reporter);
        firstFeed.reportPrice(3e6);

        vm.expectRevert(IVaneVault.VaneVault__StaleOffer.selector);
        _buy(vault, 0, 1);
        _post(vault, 0, firstFeed, 0.22e6);
        _buy(vault, 0, 1);
        assertEq(market.positionAt(0).premium, 0.22e6);
    }

    function testQuoteExpiresWhileSalesRemainOpen() public {
        uint64 expiry = SALE_START + QUOTE_LIFETIME;
        vm.warp(expiry - 1);
        (uint256 premium,) = market.quote(_order(vault, 0, 1));
        assertEq(premium, PREMIUM);

        vm.warp(expiry);
        vm.expectRevert(IVaneVault.VaneVault__StaleOffer.selector);
        market.quote(_order(vault, 0, 1));
    }

    // ==================== Lens views ====================

    function testLensEpochReportsSaleAndCoverBoundaries() public {
        vm.warp(NEXT_SALE_START);
        IVaneLens.EpochSnapshot memory epoch = lens.getEpoch();
        assertEq(uint256(epoch.phase), uint256(IVaneLens.Phase.Sale));
        assertEq(epoch.epoch, 1);
        assertEq(epoch.saleStart, NEXT_SALE_START);
        assertEq(epoch.coverStart, COVER_END);

        vm.warp(COVER_END);
        epoch = lens.getEpoch();
        assertEq(uint256(epoch.phase), uint256(IVaneLens.Phase.Cover));
        assertEq(epoch.epoch, 1);
        assertEq(epoch.coverEnd, COVER_END + (COVER_END - COVER_START));
    }

    function testLensReadsEachVaultIndependently() public {
        bytes memory failure = abi.encodeWithSignature("Error(string)", "vault unavailable");
        vm.mockCallRevert(address(secondVault), abi.encodeCall(IVaneVault.offerTerms, (0)), failure);

        vm.expectRevert(failure);
        lens.getVaultOffers(address(secondVault), 0);
        assertEq(lens.getVaultOffers(address(vault), 0).length, 1);

        vm.expectRevert(IVaneLens.VaneLens__UnknownVault.selector);
        lens.getVaultOffers(buyer, 0);
    }

    // ==================== Test helpers ====================

    function _assertAssociated(address _account) private view {
        // HIP-719's isAssociated requires an account on the mirror node. Check the emulator's slot for a local clone.
        (uint32 accountId,) = HtsSystemContract(HTS_ADDRESS).getAccountId(_account);
        bytes32 slot = bytes32(abi.encodePacked(IHRC719.isAssociated.selector, uint192(0), accountId));
        assertEq(vm.load(address(USDC), slot), bytes32(uint256(1)));
    }

    function _setCoverCap(address _feed, uint128 _units) private {
        IVaneWallet.CoverCapInput[] memory caps = new IVaneWallet.CoverCapInput[](1);
        caps[0] = IVaneWallet.CoverCapInput(_feed, _units);
        vm.prank(buyer);
        wallet.setCoverCaps(caps);
    }

    function _fundVault(address _underwriter, bool _backsSecondModel) private returns (IVaneVault) {
        deal(address(USDC), _underwriter, CAPITAL);
        vm.startPrank(_underwriter);
        IVaneVault created = market.createVault(pricer, PRICER_EXPIRY);
        IVaneVault.RiskLimits memory limits = IVaneVault.RiskLimits(100e6, 500, 1_000);
        created.setRiskLimits(address(firstFeed), limits);
        if (_backsSecondModel) created.setRiskLimits(address(secondFeed), limits);
        assertTrue(USDC.transfer(address(created), CAPITAL));
        vm.stopPrank();
        return created;
    }

    function _post(IVaneVault _target, uint256 _epoch, VaneFeed _feed, uint128 _premium) private {
        uint64 validUntil = uint64(vm.getBlockTimestamp() + QUOTE_LIFETIME);
        vm.prank(pricer);
        _target.postPrice(_epoch, address(_feed), STRIKE, CEILING, _premium, validUntil);
    }

    function _buy(IVaneVault _target, uint256 _epoch, uint128 _units) private {
        IVaneMarket.Order[] memory orders = _single(_order(_target, _epoch, _units));
        vm.prank(agent);
        wallet.buyCover(orders);
    }

    function _order(IVaneVault _target, uint256 _epoch, uint128 _units)
        private
        view
        returns (IVaneMarket.Order memory)
    {
        return IVaneMarket.Order(
            address(_target), address(firstFeed), _epoch, STRIKE, CEILING, _units, type(uint256).max
        );
    }

    function _single(IVaneMarket.Order memory _item) private pure returns (IVaneMarket.Order[] memory) {
        IVaneMarket.Order[] memory orders = new IVaneMarket.Order[](1);
        orders[0] = _item;
        return orders;
    }
}
