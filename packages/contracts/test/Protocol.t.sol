// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IERC20 } from "@openzeppelin-contracts/token/ERC20/IERC20.sol";
import { IHRC719 } from "hedera-forking/contracts/IHRC719.sol";
import { IHederaTokenService } from "hiero-contracts/contracts/token-service/IHederaTokenService.sol";

import { Ownable } from "@openzeppelin-contracts/access/Ownable.sol";
import { Test } from "forge-std/Test.sol";
import { Hsc } from "hedera-forking/contracts/Hsc.sol";
import { HTS_ADDRESS, HtsSystemContract } from "hedera-forking/contracts/HtsSystemContract.sol";
import { HtsSystemContractJson } from "hedera-forking/contracts/HtsSystemContractJson.sol";
import { HederaResponseCodes } from "hiero-contracts/contracts/common/HederaResponseCodes.sol";

import { IVaneFeed } from "src/interfaces/IVaneFeed.sol";
import { IVaneLens } from "src/interfaces/IVaneLens.sol";
import { IVaneMarket } from "src/interfaces/IVaneMarket.sol";
import { IVaneVault } from "src/interfaces/IVaneVault.sol";
import { IVaneWallet } from "src/interfaces/IVaneWallet.sol";
import { IVaneWalletFactory } from "src/interfaces/IVaneWalletFactory.sol";

import { VaneFeed } from "src/VaneFeed.sol";
import { VaneLens } from "src/VaneLens.sol";
import { VaneMarket } from "src/VaneMarket.sol";
import { VaneWalletFactory } from "src/VaneWalletFactory.sol";
import { Hedera } from "src/libraries/Hedera.sol";

contract ForkHts is HtsSystemContractJson {
    function installHip719Proxy(address _token) external {
        deployHIP719Proxy(_token);
    }
}

contract UnresponsiveIndex {
    error UnresponsiveIndex__NoAverage();

    address public immutable quoteToken;

    constructor(address _quoteToken) {
        quoteToken = _quoteToken;
    }

    function currentPrice() external pure returns (uint256) {
        return 3e6;
    }

    function priceAt(uint256) external pure returns (uint256) {
        return 3e6;
    }

    function nextUpdateAfter(uint256) external pure returns (uint256) {
        return 0;
    }

    function averagePrice(uint256, uint256) external pure returns (uint256) {
        revert UnresponsiveIndex__NoAverage();
    }
}

contract ProtocolTest is Test {
    uint256 private constant FORK_BLOCK = 72_433_403;
    IERC20 private constant USDC = IERC20(0x000000000000000000000000000000000006f89a);
    // Sales begin ten seconds after the pinned block's timestamp.
    uint64 private constant SALE_START = 1_733_457_374;
    uint64 private constant COVER_START = SALE_START + 100;
    uint64 private constant COVER_END = COVER_START + 200;
    uint64 private constant SETTLEMENT_END = COVER_END + 100;
    uint64 private constant NEXT_SALE_START = SALE_START + 200;
    uint64 private constant NEXT_COVER_END = COVER_END + 200;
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
        vm.createSelectFork(vm.envOr("HEDERA_FORK_RPC_URL", vm.rpcUrl("hedera_mainnet")), FORK_BLOCK);
        assertEq(block.chainid, 295);
        Hsc.htsSetup();
        // Hashio exposes the HTS facade as an EIP-7702 designation. The emulator expects HIP-719 proxy calldata.
        if (keccak256(address(USDC).code) == keccak256(abi.encodePacked(hex"ef0100", HTS_ADDRESS))) {
            vm.etch(HTS_ADDRESS, type(ForkHts).runtimeCode);
            ForkHts(HTS_ADDRESS).installHip719Proxy(address(USDC));
        }

        market = new VaneMarket(
            USDC,
            IVaneMarket.EpochConfig(
                SALE_START, COVER_START - SALE_START, COVER_END - COVER_START, SETTLEMENT_END - COVER_END
            )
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
        // Cache the initial allowance in the fork fixture so each fuzz run starts with the same zero allowance.
        assertEq(USDC.allowance(address(wallet), address(market)), 0);

        vault = _fundVault(writer, false);
        secondVault = _fundVault(secondWriter, true);

        vm.warp(SALE_START);
        _post(vault, 0, firstFeed, PREMIUM);
        _post(secondVault, 0, firstFeed, 0.3e6);
        _post(secondVault, 0, secondFeed, 0.3e6);
    }

    function testVaultAndCloneAreAssociatedAndRegistered() public view {
        assertEq(factory.walletOf(buyer), address(wallet));
        _assertAssociated(address(wallet));
        assertEq(wallet.owner(), buyer);
        assertEq(wallet.agent(), agent);
        assertEq(wallet.agentExpiry(), AGENT_EXPIRY);
        (uint128 defaultCap, bool defaultExplicit) = wallet.capFor(address(firstFeed));
        assertEq(defaultCap, DEFAULT_COVER_UNITS);
        assertFalse(defaultExplicit);
        (bool secondExplicit, uint128 secondCap) = wallet.coverCaps(address(secondFeed));
        assertTrue(secondExplicit);
        assertEq(secondCap, 12);
        assertEq(market.vaultOf(writer), address(vault));
        _assertAssociated(address(vault));
        assertEq(vault.pricerExpiry(), PRICER_EXPIRY);

        address[] memory listedVaults = market.vaults();
        assertEq(listedVaults.length, 2);
        assertEq(listedVaults[0], address(vault));
        assertEq(listedVaults[1], address(secondVault));
    }

    function testLensEpochReportsSaleAndConcurrentSettlement() public {
        vm.warp(SALE_START - 1);
        IVaneLens.EpochSnapshot memory epoch = lens.getEpoch();
        assertEq(uint256(epoch.phase), uint256(IVaneLens.Phase.Funding));
        assertEq(epoch.epoch, 0);
        assertFalse(epoch.settlementOpen);

        vm.warp(NEXT_SALE_START);
        epoch = lens.getEpoch();
        assertEq(uint256(epoch.phase), uint256(IVaneLens.Phase.Sale));
        assertEq(epoch.epoch, 1);
        assertEq(epoch.saleStart, NEXT_SALE_START);
        assertEq(epoch.coverStart, COVER_END);
        assertEq(epoch.coverEnd, NEXT_COVER_END);
        assertEq(epoch.settlementEnd, NEXT_COVER_END + market.settlementDuration());

        vm.warp(COVER_END);
        epoch = lens.getEpoch();
        assertEq(uint256(epoch.phase), uint256(IVaneLens.Phase.Cover));
        assertEq(epoch.epoch, 1);
        assertTrue(epoch.settlementOpen);
        assertEq(epoch.settlementEpoch, 0);

        vm.warp(SETTLEMENT_END);
        epoch = lens.getEpoch();
        assertEq(uint256(epoch.phase), uint256(IVaneLens.Phase.Sale));
        assertEq(epoch.epoch, 2);
        assertFalse(epoch.settlementOpen);
    }

    function testLensReadsRegisteredFeedMetadataAndCurrentObservation() public {
        assertEq(lens.getFeeds().length, 2);
        market.removeFeed(address(secondFeed));
        vm.warp(SALE_START + 1);
        vm.prank(reporter);
        firstFeed.reportPrice(3.1e6);

        IVaneLens.FeedSnapshot[] memory feeds = lens.getFeeds();
        assertEq(feeds.length, 1);
        assertEq(feeds[0].feed, address(firstFeed));
        assertEq(feeds[0].provider, "First Provider");
        assertEq(feeds[0].modelId, "first-model");
        assertEq(feeds[0].currentPrice, 3.1e6);
        assertEq(feeds[0].observationCount, 2);
    }

    function testLensListsEachOfferOnceAndReportsQuoteFailures() public {
        _post(vault, 0, firstFeed, 0.22e6);
        _buy(vault, 0, 1);
        uint64 expiry = SALE_START + QUOTE_LIFETIME;
        vm.prank(pricer);
        vault.postPrice(0, address(firstFeed), STRIKE, CEILING + 1, PREMIUM, expiry);
        vm.prank(writer);
        vault.pauseOffer(0, address(firstFeed), STRIKE, CEILING + 1);
        market.removeFeed(address(secondFeed));

        IVaneLens.VaultOffers[] memory board = lens.getOfferBoard(0);
        assertEq(board.length, 2);
        assertEq(abi.encode(lens.getVaultOffers(address(vault), 0)), abi.encode(board[0].offers));
        assertEq(abi.encode(lens.getVaultOffers(address(secondVault), 0)), abi.encode(board[1].offers));
        assertEq(board[0].vault, address(vault));
        assertEq(board[0].offers.length, 2);
        IVaneLens.OfferSnapshot memory offer = board[0].offers[0];
        assertEq(offer.feed, address(firstFeed));
        assertEq(offer.strike, STRIKE);
        assertEq(offer.ceiling, CEILING);
        assertEq(offer.premiumPerUnit, 0.22e6);
        assertEq(offer.validUntil, expiry);
        assertEq(offer.availableExposure, CAPITAL - 2e6);
        assertTrue(offer.live);
        assertFalse(board[0].offers[1].live);
        assertEq(board[1].vault, address(secondVault));
        assertEq(board[1].offers.length, 2);
        assertTrue(board[1].offers[0].live);
        assertEq(board[1].offers[1].feed, address(secondFeed));
        assertFalse(board[1].offers[1].live);

        vm.warp(expiry);
        board = lens.getOfferBoard(0);
        assertFalse(board[0].offers[0].live);
        assertFalse(board[1].offers[0].live);
        assertEq(lens.getVaultOffers(address(vault), 1).length, 0);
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

    function testLensReadsWalletUsageForDisplayedEpoch() public {
        _buy(vault, 0, 2);
        vm.prank(buyer);
        wallet.buyCover(_single(_order(vault, 0, 3)));

        IVaneLens.WalletSnapshot memory summary = lens.getWallet(buyer);
        assertEq(summary.wallet, address(wallet));
        assertEq(summary.agent, agent);
        assertEq(summary.agentExpiry, AGENT_EXPIRY);
        assertEq(summary.limits.epochPremiumBudget, 10e6);
        assertEq(summary.limits.agentAllowance, 3e6);
        assertEq(summary.limits.maxPremiumRateBps, 2_000);
        assertEq(summary.limits.defaultCoverUnits, DEFAULT_COVER_UNITS);
        assertEq(summary.balance, 99e6);
        assertEq(summary.epoch, 0);
        assertEq(summary.premium, 1e6);
        assertEq(summary.agentPremium, 0.4e6);
        assertEq(summary.feeds.length, 2);
        assertEq(summary.feeds[0].feed, address(firstFeed));
        assertEq(summary.feeds[0].cap, DEFAULT_COVER_UNITS);
        assertFalse(summary.feeds[0].explicit);
        assertEq(summary.feeds[0].usedThisEpoch, 5);
        assertEq(summary.feeds[1].cap, 12);
        assertTrue(summary.feeds[1].explicit);
        assertEq(summary.feeds[1].usedThisEpoch, 0);

        vm.warp(NEXT_SALE_START);
        summary = lens.getWallet(buyer);
        assertEq(summary.epoch, 1);
        assertEq(summary.premium, 0);
        assertEq(summary.agentPremium, 0);
        assertEq(summary.feeds[0].usedThisEpoch, 0);
    }

    function testLensReadsVaultCapitalAndFeedRisk() public {
        _buy(vault, 0, 2);
        vm.prank(pricer);
        vault.setSalesPaused(true);

        IVaneLens.VaultSnapshot memory summary = lens.getVault(writer);
        assertEq(summary.vault, address(vault));
        assertEq(summary.pricer, pricer);
        assertEq(summary.pricerExpiry, PRICER_EXPIRY);
        assertTrue(summary.salesPaused);
        assertEq(summary.balance, 100.4e6);
        assertEq(summary.availableCapital, 96.4e6);
        assertEq(summary.totalLocked, 4e6);
        assertEq(summary.feeds.length, 2);
        assertEq(summary.feeds[0].feed, address(firstFeed));
        assertEq(summary.feeds[0].limits.maxExposure, CAPITAL);
        assertEq(summary.feeds[0].limits.minPremiumRateBps, 500);
        assertEq(summary.feeds[0].limits.maxIndexMoveBps, 1_000);
        assertEq(summary.feeds[0].locked, 4e6);
        assertEq(summary.feeds[1].feed, address(secondFeed));
        assertEq(summary.feeds[1].limits.maxExposure, 0);
        assertEq(summary.feeds[1].locked, 0);
    }

    function testLensReturnsEmptySnapshotsForMissingAccounts() public view {
        IVaneLens.WalletSnapshot memory walletSummary = lens.getWallet(agent);
        IVaneLens.VaultSnapshot memory vaultSummary = lens.getVault(agent);
        assertEq(walletSummary.wallet, address(0));
        assertEq(walletSummary.feeds.length, 0);
        assertEq(vaultSummary.vault, address(0));
        assertEq(vaultSummary.feeds.length, 0);
    }

    function testLensRejectsFactoryFromAnotherMarket() public {
        VaneMarket otherMarket = new VaneMarket(USDC, IVaneMarket.EpochConfig(SALE_START, 100, 200, 100));
        vm.expectRevert(IVaneLens.VaneLens__InvalidConfiguration.selector);
        new VaneLens(otherMarket, factory);
    }

    function testCannotRegisterFeedWithDifferentQuoteToken() public {
        UnresponsiveIndex index = new UnresponsiveIndex(makeAddr("other quote token"));

        vm.expectRevert(IVaneMarket.VaneMarket__InvalidFeed.selector);
        market.addFeed(address(index));
    }

    function testFeedRegistryListsActiveFeeds() public {
        address feed = address(firstFeed);
        assertTrue(market.isFeed(feed));
        vm.expectRevert(IVaneMarket.VaneMarket__FeedAlreadyExists.selector);
        market.addFeed(feed);

        vm.expectEmit(true, false, false, false, address(market));
        emit IVaneMarket.FeedRemoved(feed);
        market.removeFeed(feed);
        assertFalse(market.isFeed(feed));
        address[] memory remaining = market.feeds();
        assertEq(remaining.length, 1);
        assertEq(remaining[0], address(secondFeed));

        vm.expectRevert(IVaneMarket.VaneMarket__UnknownFeed.selector);
        market.removeFeed(feed);

        vm.expectEmit(true, false, false, false, address(market));
        emit IVaneMarket.FeedAdded(feed);
        market.addFeed(feed);
        assertTrue(market.isFeed(feed));
        assertEq(market.feeds().length, 2);
    }

    function testFeedRegistryFollowsTwoStepOwnership() public {
        address feed = address(new UnresponsiveIndex(address(USDC)));
        market.transferOwnership(writer);

        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, writer));
        vm.prank(writer);
        market.addFeed(feed);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, writer));
        vm.prank(writer);
        market.removeFeed(address(firstFeed));

        vm.prank(writer);
        market.acceptOwnership();
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, address(this)));
        market.addFeed(feed);
        vm.prank(writer);
        market.addFeed(feed);
        assertTrue(market.isFeed(feed));
    }

    function testCannotEnableSalesForUnregisteredFeed() public {
        UnresponsiveIndex index = new UnresponsiveIndex(address(USDC));
        vm.expectRevert(IVaneVault.VaneVault__InvalidConfiguration.selector);
        vm.prank(writer);
        vault.setRiskLimits(address(index), IVaneVault.RiskLimits(CAPITAL, 1_000, 100));
    }

    function testRemovingFeedStopsPurchasesAndKeepsSettlementOpen() public {
        _buy(vault, 0, 2);
        _buy(vault, 0, 3);
        address feed = address(firstFeed);
        market.removeFeed(feed);

        IVaneMarket.Order memory order = _order(vault, 0, 1);
        vm.expectRevert(IVaneVault.VaneVault__UnregisteredFeed.selector);
        market.quote(order);
        vm.expectRevert(IVaneVault.VaneVault__UnregisteredFeed.selector);
        market.buyCover(_single(order));
        vm.expectRevert(abi.encodeWithSelector(IVaneWallet.VaneWallet__ModelCoverLimitExceeded.selector, feed, 5, 1, 0));
        _buy(vault, 0, 1);

        _setCoverCap(feed, DEFAULT_COVER_UNITS);
        vm.expectRevert(IVaneVault.VaneVault__UnregisteredFeed.selector);
        _buy(vault, 0, 1);

        vm.prank(writer);
        vault.setRiskLimits(feed, IVaneVault.RiskLimits(0, 0, 0));

        vm.warp(COVER_END);
        market.settlePosition(0);
        market.settleBatch(address(vault), 0, 2);
        assertEq(market.positionAt(0).payout, 2e6);
        assertEq(market.positionAt(1).payout, 3e6);
        assertEq(vault.totalLocked(), 0);
        assertEq(USDC.balanceOf(address(wallet)), 104e6);
    }

    function testAssociationFailureRollsBackRegistries() public {
        vm.mockCall(
            HTS_ADDRESS,
            abi.encodeWithSelector(IHederaTokenService.associateToken.selector),
            abi.encode(HederaResponseCodes.INVALID_SIGNATURE)
        );
        address newOwner = makeAddr("new owner");
        bytes memory failure = abi.encodeWithSelector(
            Hedera.Hedera__TokenAssociationFailed.selector, int64(HederaResponseCodes.INVALID_SIGNATURE)
        );

        vm.expectRevert(failure);
        vm.prank(newOwner);
        factory.createWallet(
            agent,
            AGENT_EXPIRY,
            IVaneWallet.Limits(1, 1, 2_000, DEFAULT_COVER_UNITS),
            new IVaneWallet.CoverCapInput[](0)
        );
        assertEq(factory.walletOf(newOwner), address(0));

        vm.expectRevert(failure);
        vm.prank(newOwner);
        market.createVault(pricer, PRICER_EXPIRY);
        assertEq(market.vaultOf(newOwner), address(0));
        assertEq(market.vaults().length, 2);
    }

    function testCloneCannotBeReinitializedAndRegistryRejectsDuplicates() public {
        IVaneWallet.Limits memory limits = IVaneWallet.Limits(1, 1, 2_000, DEFAULT_COVER_UNITS);
        IVaneWallet.CoverCapInput[] memory modelLimits = new IVaneWallet.CoverCapInput[](0);
        IVaneWallet implementation = factory.implementation();
        vm.expectRevert(IVaneWallet.VaneWallet__InvalidInitialization.selector);
        wallet.initialize(address(this), agent, AGENT_EXPIRY, limits, modelLimits);

        vm.expectRevert(IVaneWallet.VaneWallet__InvalidInitialization.selector);
        vm.prank(address(factory));
        implementation.initialize(buyer, agent, AGENT_EXPIRY, limits, modelLimits);

        vm.expectRevert(IVaneWalletFactory.VaneWalletFactory__WalletAlreadyExists.selector);
        vm.prank(buyer);
        factory.createWallet(agent, AGENT_EXPIRY, limits, modelLimits);

        vm.expectRevert(IVaneMarket.VaneMarket__VaultAlreadyExists.selector);
        vm.prank(writer);
        market.createVault(pricer, PRICER_EXPIRY);
    }

    function testSplitModelPurchaseUsesOneBudgetAndSettlesEachVault() public {
        IVaneMarket.Order[] memory orders = new IVaneMarket.Order[](2);
        orders[0] = _order(vault, 0, 4);
        orders[1] = _order(secondVault, 0, 6);
        orders[1].index = address(secondFeed);
        vm.prank(agent);
        uint256[] memory ids = wallet.buyCover(orders);

        assertEq(ids.length, 2);
        assertEq(USDC.balanceOf(address(wallet)), 97.4e6);
        assertEq(USDC.allowance(address(wallet), address(market)), 0);
        assertEq(USDC.balanceOf(address(vault)), CAPITAL + 0.8e6);
        assertEq(USDC.balanceOf(address(secondVault)), CAPITAL + 1.8e6);
        assertEq(vault.totalLocked(), 8e6);
        assertEq(secondVault.totalLocked(), 12e6);
        assertEq(wallet.premiumByEpoch(0), 2.6e6);
        assertEq(wallet.coveredUnitsByEpoch(0, address(firstFeed)), 4);
        assertEq(wallet.coveredUnitsByEpoch(0, address(secondFeed)), 6);

        vm.warp(COVER_END);
        market.settleBatch(address(vault), 0, 1);
        market.settleBatch(address(secondVault), 0, 1);
        assertEq(market.positionAt(ids[0]).payout, 4e6);
        assertEq(market.positionAt(ids[1]).payout, 12e6);
        assertEq(vault.totalLocked(), 0);
        assertEq(secondVault.totalLocked(), 0);
    }

    function testSettlementPaysCappedAverageAndIsIdempotent() public {
        _buy(vault, 0, 6);
        _buy(vault, 0, 4);

        vm.warp(COVER_START);
        vm.prank(reporter);
        firstFeed.reportPrice(6e6);
        vm.warp(COVER_START + 100);
        vm.prank(reporter);
        firstFeed.reportPrice(4e6);

        vm.expectRevert(IVaneMarket.VaneMarket__CoverPeriodNotEnded.selector);
        market.settleBatch(address(vault), 0, 2);
        vm.warp(COVER_END);
        market.settleBatch(address(vault), 0, 2);

        IVaneMarket.Position memory first = market.positionAt(0);
        assertTrue(first.settled);
        assertEq(first.payout, 12e6);
        assertEq(market.positionAt(1).payout, 8e6);
        assertEq(USDC.balanceOf(address(wallet)), 118e6);
        assertEq(vault.totalLocked(), 0);
        assertEq(vault.lockedByIndex(address(firstFeed)), 0);

        market.settleBatch(address(vault), 0, 2);
        market.settlePosition(0);
        assertEq(USDC.balanceOf(address(wallet)), 118e6);
        vm.prank(writer);
        vault.withdrawUnlocked(82e6);
        assertEq(USDC.balanceOf(address(vault)), 0);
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

        vm.expectRevert(IVaneVault.VaneVault__InsufficientCapacity.selector);
        vm.prank(writer);
        vault.withdrawUnlocked(92e6 + 1);

        vm.clearMockedCalls();
        vault.claimPayout(address(wallet));
        assertEq(USDC.balanceOf(address(wallet)), 108e6);
        assertEq(vault.totalClaimable(), 0);
    }

    function testSettlementContinuesAfterIndividualPosition() public {
        _buy(vault, 0, 5);
        _buy(vault, 0, 5);
        vm.warp(COVER_END);
        vm.prank(makeAddr("anyone"));
        market.settlePosition(1);
        market.settleBatch(address(vault), 0, 1);
        market.settleBatch(address(vault), 0, 1);

        (uint256 sold, uint256 settled) = market.epochStatus(address(vault), 0);
        assertEq(sold, 2);
        assertEq(settled, 2);
        assertEq(USDC.balanceOf(address(wallet)), 108e6);
    }

    function testUnresponsiveIndexDoesNotBlockIndividualSettlementForAnotherIndex() public {
        UnresponsiveIndex index = new UnresponsiveIndex(address(USDC));
        market.addFeed(address(index));
        _setCoverCap(address(index), 5);
        vm.prank(writer);
        vault.setRiskLimits(address(index), IVaneVault.RiskLimits(CAPITAL, 1_000, 100));
        vm.prank(pricer);
        vault.postPrice(0, address(index), STRIKE, CEILING, PREMIUM, SALE_START + QUOTE_LIFETIME);
        IVaneMarket.Order memory order = _order(vault, 0, 5);
        order.index = address(index);
        vm.prank(agent);
        wallet.buyCover(_single(order));
        _buy(vault, 0, 5);

        vm.warp(COVER_END);
        vm.expectRevert(UnresponsiveIndex.UnresponsiveIndex__NoAverage.selector);
        market.settleBatch(address(vault), 0, 2);
        market.settlePosition(1);
        assertEq(market.positionAt(1).payout, 5e6);
        assertFalse(market.positionAt(0).settled);
        assertEq(vault.totalLocked(), 10e6);
    }

    function testDirectFundingIncreasesAvailableCapitalDuringSale() public {
        _buy(vault, 0, 3);
        assertFalse(market.isCapitalWindowOpen());
        uint256 availableBefore = vault.availableCapital();

        deal(address(USDC), writer, USDC.balanceOf(writer) + 1e6);
        vm.prank(writer);
        assertTrue(USDC.transfer(address(vault), 1e6));
        assertEq(vault.availableCapital(), availableBefore + 1e6);
    }

    function testPhasesPreventLateSalesAndPrematureWithdrawals() public {
        _buy(vault, 0, 3);
        assertFalse(market.isCapitalWindowOpen());

        vm.warp(COVER_START);
        vm.expectRevert(IVaneVault.VaneVault__InvalidPhase.selector);
        vm.prank(agent);
        wallet.buyCover(_single(_order(vault, 0, 1)));
        vm.expectRevert(IVaneVault.VaneVault__InvalidPhase.selector);
        vm.prank(writer);
        vault.withdrawUnlocked(1);

        vm.warp(COVER_END);
        market.settleBatch(address(vault), 0, 1);
        vm.prank(writer);
        vault.withdrawUnlocked(1);
        vm.warp(SETTLEMENT_END - 1);
        assertTrue(market.isCapitalWindowOpen());
        vm.warp(SETTLEMENT_END);
        assertFalse(market.isCapitalWindowOpen());
    }

    function testEpochBoundariesKeepCoverContinuous() public view {
        (uint256 firstSale, uint256 firstStart, uint256 firstEnd, uint256 firstSettlementEnd) = market.epochTimes(0);
        (uint256 nextSale, uint256 nextStart, uint256 nextEnd, uint256 nextSettlementEnd) = market.epochTimes(1);

        assertEq(firstSale, SALE_START);
        assertEq(firstStart, COVER_START);
        assertEq(firstEnd, COVER_END);
        assertEq(firstSettlementEnd, SETTLEMENT_END);
        assertEq(nextSale, NEXT_SALE_START);
        assertGt(nextSale, firstStart);
        assertLt(nextSale, firstEnd);
        assertEq(nextStart, firstEnd);
        assertEq(nextEnd, NEXT_COVER_END);
        assertEq(nextSettlementEnd, NEXT_COVER_END + market.settlementDuration());
    }

    function testRejectsZeroFirstSaleStart() public {
        vm.expectRevert(IVaneMarket.VaneMarket__InvalidConfiguration.selector);
        new VaneMarket(USDC, IVaneMarket.EpochConfig(0, 100, 200, 100));
    }

    function testRejectsSaleLongerThanCover() public {
        vm.expectRevert(IVaneMarket.VaneMarket__InvalidConfiguration.selector);
        new VaneMarket(USDC, IVaneMarket.EpochConfig(SALE_START, 201, 200, 100));
    }

    function testRejectsSettlementAsLongAsCover() public {
        vm.expectRevert(IVaneMarket.VaneMarket__InvalidConfiguration.selector);
        new VaneMarket(USDC, IVaneMarket.EpochConfig(SALE_START, 100, 200, 200));
    }

    function testCurrentSaleEpochUsesInclusiveStartAndExclusiveEnd() public {
        _assertSaleEpoch(market, SALE_START - 1, false, 0);
        _assertSaleEpoch(market, SALE_START, true, 0);
        _assertSaleEpoch(market, COVER_START - 1, true, 0);
        _assertSaleEpoch(market, COVER_START, false, 0);
        _assertSaleEpoch(market, NEXT_SALE_START, true, 1);
        _assertSaleEpoch(market, COVER_END, false, 0);
    }

    function testCurrentSaleEpochSwitchesAtBoundaryForBackToBackSales() public {
        VaneMarket backToBack = new VaneMarket(USDC, IVaneMarket.EpochConfig(SALE_START, 200, 200, 199));

        _assertSaleEpoch(backToBack, NEXT_SALE_START - 1, true, 0);
        _assertSaleEpoch(backToBack, NEXT_SALE_START, true, 1);
    }

    function testRenewalDuringCoverReservesAndSettlesBothEpochsSeparately() public {
        vm.prank(writer);
        vault.setRiskLimits(address(firstFeed), IVaneVault.RiskLimits(18e6, 1_000, 100));

        _buy(vault, 0, 5);

        vm.warp(NEXT_SALE_START - 1);
        vm.expectRevert(IVaneVault.VaneVault__InvalidPhase.selector);
        _post(vault, 1, firstFeed, PREMIUM);

        vm.warp(NEXT_SALE_START);
        _post(vault, 1, firstFeed, PREMIUM);
        vm.expectRevert(IVaneVault.VaneVault__InsufficientCapacity.selector);
        market.quote(_order(vault, 1, 5));
        _buy(vault, 1, 4);

        assertEq(vault.totalLocked(), 18e6);
        assertEq(vault.lockedByIndex(address(firstFeed)), 18e6);

        vm.warp(COVER_END);
        uint256 available = vault.availableCapital();
        vm.expectRevert(IVaneVault.VaneVault__InsufficientCapacity.selector);
        vm.prank(writer);
        vault.withdrawUnlocked(available + 1);
        vm.prank(writer);
        vault.withdrawUnlocked(available);
        assertEq(vault.availableCapital(), 0);
        assertEq(USDC.balanceOf(address(vault)), 18e6);

        vm.prank(reporter);
        firstFeed.reportPrice(4e6);

        vm.expectRevert(IVaneVault.VaneVault__InvalidPhase.selector);
        market.quote(_order(vault, 1, 1));
        market.settleBatch(address(vault), 0, 1);
        assertTrue(market.positionAt(0).settled);
        assertEq(market.positionAt(0).payout, 5e6);
        assertFalse(market.positionAt(1).settled);
        assertEq(vault.totalLocked(), 8e6);

        vm.expectRevert(IVaneMarket.VaneMarket__CoverPeriodNotEnded.selector);
        market.settlePosition(1);

        vm.warp(NEXT_COVER_END);
        market.settleBatch(address(vault), 1, 1);
        assertTrue(market.positionAt(1).settled);
        assertEq(market.positionAt(1).payout, 8e6);
        assertEq(vault.totalLocked(), 0);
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

    function testPremiumCannotBackItsOwnMaximumPayout() public {
        address unfundedOwner = makeAddr("unfunded underwriter");
        vm.startPrank(unfundedOwner);
        IVaneVault unfunded = market.createVault(pricer, PRICER_EXPIRY);
        unfunded.setRiskLimits(address(firstFeed), IVaneVault.RiskLimits(CAPITAL, 1_000, 100));
        vm.stopPrank();
        _post(unfunded, 0, firstFeed, 4e6);

        vm.expectRevert(IVaneVault.VaneVault__InsufficientCapacity.selector);
        vm.prank(agent);
        wallet.buyCover(_single(_order(unfunded, 0, 1)));
        assertEq(USDC.balanceOf(address(unfunded)), 0);
    }

    function testPositionsSettleInCallerSizedBatches() public {
        for (uint256 i = 0; i < 4; ++i) {
            _buy(vault, 0, 1);
        }
        assertEq(vault.totalLocked(), 8e6);

        vm.warp(COVER_END);
        vm.expectRevert(IVaneMarket.VaneMarket__EmptyBatch.selector);
        market.settleBatch(address(vault), 0, 0);

        vm.prank(makeAddr("anyone"));
        market.settleBatch(address(vault), 0, 2);
        (uint256 sold, uint256 settled) = market.epochStatus(address(vault), 0);
        assertEq(sold, 4);
        assertEq(settled, 2);
        assertEq(vault.totalLocked(), 4e6);

        vm.warp(SETTLEMENT_END);
        vm.prank(makeAddr("another caller"));
        market.settleBatch(address(vault), 0, 3);
        (sold, settled) = market.epochStatus(address(vault), 0);
        assertEq(sold, 4);
        assertEq(settled, 4);
        assertEq(vault.totalLocked(), 0);
        assertEq(USDC.balanceOf(address(wallet)), 103.2e6);
    }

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
        vm.prank(buyer);
        wallet.setLimits(IVaneWallet.Limits(5e6, 1e6, 2_000, DEFAULT_COVER_UNITS));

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

    function testAgentPremiumRateIncludesExactLimit() public {
        vm.prank(buyer);
        wallet.setLimits(IVaneWallet.Limits(10e6, 3e6, 1_000, DEFAULT_COVER_UNITS));
        _buy(vault, 0, 1);

        _post(vault, 0, firstFeed, PREMIUM + 1);
        vm.expectRevert(abi.encodeWithSelector(IVaneWallet.VaneWallet__PremiumRateExceeded.selector, 0));
        _buy(vault, 0, 1);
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

    function testRotatingAndRevokingAgentRemovesPurchaseAuthority() public {
        address nextAgent = makeAddr("replacement agent");
        IVaneMarket.Order[] memory orders = _single(_order(vault, 0, 1));
        _buy(vault, 0, 1);

        vm.prank(buyer);
        wallet.setAgent(nextAgent, AGENT_EXPIRY);
        vm.expectRevert(IVaneWallet.VaneWallet__Unauthorized.selector);
        vm.prank(agent);
        wallet.buyCover(orders);
        vm.prank(nextAgent);
        wallet.buyCover(orders);
        assertEq(wallet.agentPremiumByEpoch(0), 0.4e6);

        vm.prank(buyer);
        wallet.setLimits(IVaneWallet.Limits(10e6, 0.4e6, 2_000, DEFAULT_COVER_UNITS));
        vm.expectRevert(IVaneWallet.VaneWallet__AgentAllowanceExceeded.selector);
        vm.prank(nextAgent);
        wallet.buyCover(orders);

        vm.prank(buyer);
        wallet.setAgent(address(0), 0);
        assertEq(wallet.agentExpiry(), 0);
        vm.expectRevert(IVaneWallet.VaneWallet__Unauthorized.selector);
        vm.prank(nextAgent);
        wallet.buyCover(orders);
    }

    function testWalletRejectsInvalidAgentGuardrailConfiguration() public {
        vm.expectRevert(IVaneWallet.VaneWallet__InvalidAgentExpiry.selector);
        vm.prank(buyer);
        wallet.setAgent(agent, SALE_START);

        vm.expectRevert(IVaneWallet.VaneWallet__InvalidPremiumRate.selector);
        vm.prank(buyer);
        wallet.setLimits(IVaneWallet.Limits(10e6, 3e6, 10_001, DEFAULT_COVER_UNITS));
    }

    function testDefaultCoverCapCountsAcrossVaultsAndResetsByEpoch() public {
        vm.prank(buyer);
        wallet.setLimits(IVaneWallet.Limits(10e6, 4e6, 2_000, 6));
        _buy(vault, 0, 4);
        _buy(secondVault, 0, 2);

        bytes memory exceeded = abi.encodeWithSelector(
            IVaneWallet.VaneWallet__ModelCoverLimitExceeded.selector, address(firstFeed), 6, 1, 6
        );
        vm.expectRevert(exceeded);
        vm.prank(agent);
        wallet.buyCover(_single(_order(secondVault, 0, 1)));
        vm.expectRevert(exceeded);
        vm.prank(buyer);
        wallet.buyCover(_single(_order(secondVault, 0, 1)));

        IVaneMarket.Order memory secondOrder = _order(secondVault, 0, 7);
        secondOrder.index = address(secondFeed);
        vm.prank(agent);
        wallet.buyCover(_single(secondOrder));
        assertEq(wallet.coveredUnitsByEpoch(0, address(secondFeed)), 7);

        vm.warp(NEXT_SALE_START);
        _post(vault, 1, firstFeed, PREMIUM);
        _buy(vault, 1, 2);
        assertEq(wallet.coveredUnitsByEpoch(0, address(firstFeed)), 6);
        assertEq(wallet.coveredUnitsByEpoch(1, address(firstFeed)), 2);
    }

    function testModelCoverCapCountsEveryOrderInBatch() public {
        _setCoverCap(address(firstFeed), 6);
        IVaneMarket.Order[] memory orders = new IVaneMarket.Order[](2);
        orders[0] = _order(vault, 0, 4);
        orders[1] = _order(secondVault, 0, 4);

        vm.expectRevert(
            abi.encodeWithSelector(
                IVaneWallet.VaneWallet__ModelCoverLimitExceeded.selector, address(firstFeed), 4, 4, 6
            )
        );
        vm.prank(agent);
        wallet.buyCover(orders);

        assertEq(wallet.coveredUnitsByEpoch(0, address(firstFeed)), 0);
        assertEq(wallet.premiumByEpoch(0), 0);
    }

    function testClearingExplicitZeroCapRestoresDefaultWithoutResettingUsage() public {
        _buy(vault, 0, 2);
        address feed = address(firstFeed);
        vm.expectEmit(true, false, false, true, address(wallet));
        emit IVaneWallet.CoverCapSet(feed, true, 0);
        _setCoverCap(feed, 0);

        IVaneLens.WalletSnapshot memory summary = lens.getWallet(buyer);
        assertEq(summary.feeds[0].cap, 0);
        assertTrue(summary.feeds[0].explicit);
        assertEq(summary.feeds[0].usedThisEpoch, 2);
        vm.expectRevert(abi.encodeWithSelector(IVaneWallet.VaneWallet__ModelCoverLimitExceeded.selector, feed, 2, 1, 0));
        _buy(vault, 0, 1);

        address[] memory feeds = new address[](1);
        feeds[0] = feed;
        vm.expectEmit(true, false, false, true, address(wallet));
        emit IVaneWallet.CoverCapSet(feed, false, 0);
        vm.prank(buyer);
        wallet.clearCoverCaps(feeds);

        _buy(vault, 0, 1);
        summary = lens.getWallet(buyer);
        assertEq(summary.feeds[0].cap, DEFAULT_COVER_UNITS);
        assertFalse(summary.feeds[0].explicit);
        assertEq(summary.feeds[0].usedThisEpoch, 3);
    }

    function testWalletCreationWithoutExplicitCapsUsesDefaultForRegisteredFeeds() public {
        IVaneWallet created = factory.createWallet(
            address(0), 0, IVaneWallet.Limits(10e6, 0, 0, 8), new IVaneWallet.CoverCapInput[](0)
        );
        (uint128 cap, bool explicit) = created.capFor(address(firstFeed));
        assertEq(cap, 8);
        assertFalse(explicit);

        market.removeFeed(address(firstFeed));
        (cap, explicit) = created.capFor(address(firstFeed));
        assertEq(cap, 0);
        assertFalse(explicit);

        market.addFeed(address(firstFeed));
        (cap, explicit) = created.capFor(address(firstFeed));
        assertEq(cap, 8);
        assertFalse(explicit);
    }

    function testWalletOwnerOnlyActions() public {
        vm.expectRevert(IVaneWallet.VaneWallet__Unauthorized.selector);
        vm.prank(agent);
        wallet.withdraw(1);
        vm.expectRevert(IVaneWallet.VaneWallet__Unauthorized.selector);
        vm.prank(agent);
        wallet.setLimits(IVaneWallet.Limits(100e6, 100e6, 2_000, DEFAULT_COVER_UNITS));
        IVaneWallet.CoverCapInput[] memory modelLimits = new IVaneWallet.CoverCapInput[](1);
        modelLimits[0] = IVaneWallet.CoverCapInput(address(firstFeed), type(uint128).max);
        vm.expectRevert(IVaneWallet.VaneWallet__Unauthorized.selector);
        vm.prank(agent);
        wallet.setCoverCaps(modelLimits);
        address[] memory feeds = new address[](1);
        feeds[0] = address(firstFeed);
        vm.expectRevert(IVaneWallet.VaneWallet__Unauthorized.selector);
        vm.prank(agent);
        wallet.clearCoverCaps(feeds);
        vm.expectRevert(IVaneWallet.VaneWallet__Unauthorized.selector);
        vm.prank(agent);
        wallet.setAgent(address(this), AGENT_EXPIRY);
        vm.prank(buyer);
        wallet.withdraw(1e6);
        assertEq(USDC.balanceOf(buyer), 1e6);
    }

    function testOrderPremiumLimitAndPricerPermissions() public {
        IVaneMarket.Order memory order = _order(vault, 0, 2);
        order.maxPremium = 1;
        vm.expectRevert(abi.encodeWithSelector(IVaneMarket.VaneMarket__PremiumLimitExceeded.selector, 0.4e6, 1));
        vm.prank(agent);
        wallet.buyCover(_single(order));

        vm.expectRevert(IVaneVault.VaneVault__Unauthorized.selector);
        vm.prank(pricer);
        vault.setRiskLimits(address(firstFeed), IVaneVault.RiskLimits(100e6, 1, 10_000));
        vm.expectRevert(IVaneVault.VaneVault__Unauthorized.selector);
        vm.prank(pricer);
        vault.withdrawUnlocked(1);
        vm.expectRevert(IVaneVault.VaneVault__Unauthorized.selector);
        vault.releaseExposure(address(firstFeed), address(this), 1, 1);
    }

    function testPricerCanRepriceActiveAndPausedOffers() public {
        _post(vault, 0, firstFeed, 0.6e6);
        (uint256 premium,) = market.quote(_order(vault, 0, 1));
        assertEq(premium, 0.6e6);

        vm.prank(writer);
        vault.pauseOffer(0, address(firstFeed), STRIKE, CEILING);
        _post(vault, 0, firstFeed, 0.15e6);

        _buy(vault, 0, 1);
        assertEq(market.positionAt(0).premium, 0.15e6);
    }

    function testVaultEnforcesCurrentPremiumRateFloor() public {
        vm.prank(writer);
        vault.setRiskLimits(address(firstFeed), IVaneVault.RiskLimits(CAPITAL, 1_000, 1_000));

        uint128 ceiling = CEILING + 1;
        uint64 validUntil = SALE_START + QUOTE_LIFETIME;
        vm.expectRevert(IVaneVault.VaneVault__PremiumRateTooLow.selector);
        vm.prank(pricer);
        vault.postPrice(0, address(firstFeed), STRIKE, ceiling, PREMIUM, validUntil);

        vm.prank(pricer);
        vault.postPrice(0, address(firstFeed), STRIKE, ceiling, PREMIUM + 1, validUntil);
        IVaneMarket.Order memory order = _order(vault, 0, 1);
        order.ceiling = ceiling;
        (uint256 premium, uint256 maximumPayout) = market.quote(order);
        assertEq(premium, PREMIUM + 1);
        assertEq(maximumPayout, ceiling - STRIKE);

        vm.prank(writer);
        vault.setRiskLimits(address(firstFeed), IVaneVault.RiskLimits(CAPITAL, 1_001, 1_000));
        vm.expectRevert(IVaneVault.VaneVault__PremiumRateTooLow.selector);
        market.quote(order);
    }

    function testPricerExpiryStopsWritesAtBoundary() public {
        uint64 expiry = SALE_START + 1;
        vm.expectRevert(IVaneVault.VaneVault__InvalidPricerExpiry.selector);
        vm.prank(writer);
        vault.setPricer(pricer, SALE_START);

        vm.prank(writer);
        vault.setPricer(pricer, expiry);
        _post(vault, 0, firstFeed, PREMIUM);

        vm.warp(expiry);
        vm.expectRevert(IVaneVault.VaneVault__PricerExpired.selector);
        _post(vault, 0, firstFeed, PREMIUM);
        vm.expectRevert(IVaneVault.VaneVault__PricerExpired.selector);
        vm.prank(pricer);
        vault.pauseOffer(0, address(firstFeed), STRIKE, CEILING);
        vm.expectRevert(IVaneVault.VaneVault__PricerExpired.selector);
        vm.prank(pricer);
        vault.setSalesPaused(true);

        _buy(vault, 0, 1);
        vm.prank(writer);
        vault.pauseOffer(0, address(firstFeed), STRIKE, CEILING);
        vm.expectRevert(IVaneVault.VaneVault__InvalidOffer.selector);
        market.quote(_order(vault, 0, 1));

        vm.prank(writer);
        vault.setPricer(pricer, PRICER_EXPIRY);
        _post(vault, 0, firstFeed, PREMIUM);
        _buy(vault, 0, 1);
    }

    function testSalesPauseBlocksPurchasesAndLetsPositionsSettle() public {
        _buy(vault, 0, 1);
        IVaneMarket.Order memory order = _order(vault, 0, 1);

        vm.expectRevert(IVaneVault.VaneVault__Unauthorized.selector);
        vm.prank(buyer);
        vault.setSalesPaused(true);

        vm.prank(pricer);
        vault.setSalesPaused(true);
        assertTrue(vault.salesPaused());
        vm.expectRevert(IVaneVault.VaneVault__SalesPaused.selector);
        market.quote(order);
        vm.expectRevert(IVaneVault.VaneVault__SalesPaused.selector);
        vm.prank(buyer);
        market.buyCover(_single(order));

        vm.expectRevert(IVaneVault.VaneVault__Unauthorized.selector);
        vm.prank(pricer);
        vault.setSalesPaused(false);
        vm.prank(writer);
        vault.setSalesPaused(false);
        (uint256 premium,) = market.quote(order);
        assertEq(premium, PREMIUM);

        vm.prank(writer);
        vault.setSalesPaused(true);
        vm.warp(COVER_END);
        market.settlePosition(0);
        assertEq(market.positionAt(0).payout, 1e6);
        assertEq(vault.totalLocked(), 0);
    }

    function testQuoteStaysStaleAfterIndexRecovers() public {
        vm.warp(SALE_START + 1);
        vm.prank(reporter);
        firstFeed.reportPrice(4e6);
        vm.warp(SALE_START + 2);
        vm.prank(reporter);
        firstFeed.reportPrice(3e6);

        assertEq(firstFeed.currentPrice(), 3e6);
        vm.expectRevert(IVaneVault.VaneVault__StaleOffer.selector);
        market.quote(_order(vault, 0, 1));
        _post(vault, 0, firstFeed, 0.22e6);
        (uint256 premium,) = market.quote(_order(vault, 0, 1));
        assertEq(premium, 0.22e6);
    }

    function testQuoteExpiresWhileSalesRemainOpen() public {
        uint64 expiry = SALE_START + QUOTE_LIFETIME;
        vm.warp(expiry - 1);
        (uint256 premium,) = market.quote(_order(vault, 0, 1));
        assertEq(premium, PREMIUM);

        vm.warp(expiry);
        vm.expectRevert(IVaneVault.VaneVault__StaleOffer.selector);
        market.quote(_order(vault, 0, 1));

        vm.expectRevert(IVaneVault.VaneVault__InvalidOffer.selector);
        vm.prank(pricer);
        vault.postPrice(0, address(firstFeed), STRIKE, CEILING, PREMIUM, expiry);

        _post(vault, 0, firstFeed, PREMIUM);
        _buy(vault, 0, 1);
    }

    function testQuoteRequiresRefreshWhenTooManyUpdatesAccumulate() public {
        uint256 updates = vault.MAX_QUOTE_UPDATES() + 1;
        for (uint256 i = 1; i <= updates; ++i) {
            vm.warp(SALE_START + i);
            vm.prank(reporter);
            firstFeed.reportPrice(3e6);
        }
        vm.expectRevert(IVaneVault.VaneVault__StaleOffer.selector);
        market.quote(_order(vault, 0, 1));
    }

    function testFuzzPayoutNeverExceedsReservedCapital(uint192 _price, uint128 _units) public {
        _price = uint192(bound(_price, 1e6, 6e6));
        _units = uint128(bound(_units, 1, 10));
        _buy(vault, 0, _units);
        uint256 reserve = uint256(CEILING - STRIKE) * _units;
        assertEq(vault.totalLocked(), reserve);

        vm.warp(COVER_START);
        vm.prank(reporter);
        firstFeed.reportPrice(_price);
        vm.warp(COVER_END);
        market.settleBatch(address(vault), 0, 1);

        uint256 expected =
            _price <= STRIKE ? 0 : uint256(_price >= CEILING ? CEILING - STRIKE : _price - STRIKE) * _units;
        assertEq(market.positionAt(0).payout, expected);
        assertLe(expected, reserve);
        assertEq(vault.totalLocked(), 0);
    }

    function testTwoModelsInOneVaultSettleIndependently() public {
        IVaneMarket.Order[] memory orders = new IVaneMarket.Order[](2);
        orders[0] = _order(secondVault, 0, 4);
        orders[1] = _order(secondVault, 0, 6);
        orders[1].index = address(secondFeed);

        vm.prank(agent);
        uint256[] memory ids = wallet.buyCover(orders);

        assertEq(secondVault.lockedByIndex(address(firstFeed)), 8e6);
        assertEq(secondVault.lockedByIndex(address(secondFeed)), 12e6);

        vm.warp(COVER_START);
        vm.prank(reporter);
        firstFeed.reportPrice(STRIKE);
        vm.warp(COVER_END);
        market.settleBatch(address(secondVault), 0, 2);

        assertTrue(market.positionAt(ids[0]).settled);
        assertEq(market.positionAt(ids[0]).payout, 0);
        assertTrue(market.positionAt(ids[1]).settled);
        assertEq(market.positionAt(ids[1]).payout, 12e6);
        assertEq(secondVault.totalLocked(), 0);
        assertEq(USDC.balanceOf(address(wallet)), 109e6);
    }

    function testVaultRejectsOfferForAnUnsupportedModel() public {
        vm.expectRevert(IVaneVault.VaneVault__InvalidOffer.selector);
        vm.prank(pricer);
        vault.postPrice(0, address(secondFeed), STRIKE, CEILING, PREMIUM, SALE_START + QUOTE_LIFETIME);
    }

    function _assertSaleEpoch(IVaneMarket _market, uint256 _timestamp, bool _open, uint256 _epoch) private {
        vm.warp(_timestamp);
        (bool open, uint256 epoch) = _market.currentSaleEpoch();

        assertEq(open, _open);
        assertEq(epoch, _epoch);
    }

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
        vm.prank(pricer);
        _target.postPrice(_epoch, address(_feed), STRIKE, CEILING, _premium, uint64(block.timestamp + QUOTE_LIFETIME));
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
