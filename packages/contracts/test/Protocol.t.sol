// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {ERC20} from "@openzeppelin-contracts/token/ERC20/ERC20.sol";
import {Test} from "forge-std/src/Test.sol";

import {BasketIndex} from "../src/BasketIndex.sol";
import {CoverMarket} from "../src/CoverMarket.sol";
import {ModelFeed} from "../src/ModelFeed.sol";
import {PolicyWallet} from "../src/PolicyWallet.sol";
import {PolicyWalletFactory} from "../src/PolicyWalletFactory.sol";
import {UnderwriterVault} from "../src/UnderwriterVault.sol";
import {IEpochClock} from "../src/interfaces/IEpochClock.sol";
import {Hedera, IScheduleService, ITokenService} from "../src/interfaces/IHedera.sol";
import {IPriceIndex} from "../src/interfaces/IPriceIndex.sol";

contract MockUsdc is ERC20 {
    error RecipientBlocked();

    mapping(address => bool) public blocked;

    constructor() ERC20("Mock USDC", "USDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address recipient, uint256 amount) external {
        _mint(recipient, amount);
    }

    function setBlocked(address recipient, bool value) external {
        blocked[recipient] = value;
    }

    function _update(address from, address to, uint256 amount) internal override {
        if (blocked[to]) revert RecipientBlocked();
        super._update(from, to, amount);
    }
}

contract MockTokenService is ITokenService {
    mapping(address => address) public associatedToken;
    bool public fails;

    function setFails(bool value) external {
        fails = value;
    }

    function associateToken(address account, address token) external returns (int64 responseCode) {
        if (msg.sender != account || fails) return 7;
        if (associatedToken[account] == token) return 194;
        associatedToken[account] = token;
        return 22;
    }
}

contract MockScheduleService is IScheduleService {
    bool public fails;
    uint256 public count;
    address public payer;
    address public target;
    uint256 public expiresAt;
    uint256 public gasLimit;
    uint256 public busySecond;
    bytes public data;

    function setFails(bool value) external {
        fails = value;
    }

    function setBusySecond(uint256 timestamp) external {
        busySecond = timestamp;
    }

    function hasScheduleCapacity(uint256 expiry, uint256) external view returns (bool) {
        return expiry != busySecond;
    }

    function scheduleCall(address to, uint256 expiry, uint256 gas_, uint64 value, bytes calldata input)
        external
        returns (int64 responseCode, address scheduleAddress)
    {
        require(value == 0);
        if (fails) return (7, address(0));

        payer = msg.sender;
        target = to;
        expiresAt = expiry;
        gasLimit = gas_;
        data = input;
        return (22, address(uint160(++count)));
    }

    function execute() external {
        require(block.timestamp >= expiresAt);
        (bool ok,) = target.call(data);
        require(ok);
    }
}

contract UnresponsiveIndex is IPriceIndex {
    error NoAverage();

    function isActive() external pure returns (bool) {
        return true;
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
        revert NoAverage();
    }
}

contract ProtocolTest is Test {
    uint64 private constant SALE_START = 1_000;
    uint64 private constant COVER_START = 1_100;
    uint64 private constant COVER_END = 1_300;
    uint64 private constant NEXT_EPOCH = 1_400;
    uint128 private constant STRIKE = 2e6;
    uint128 private constant CEILING = 4e6;
    uint128 private constant PREMIUM = 0.2e6;
    uint128 private constant CAPITAL = 100e6;

    address private immutable writer = makeAddr("underwriter");
    address private immutable secondWriter = makeAddr("other underwriter");
    address private immutable pricer = makeAddr("pricer");
    address private immutable buyer = makeAddr("buyer");
    address private immutable agent = makeAddr("agent");
    address private immutable reporter = makeAddr("reporter");

    MockTokenService private constant HTS = MockTokenService(address(0x167));
    MockScheduleService private constant HSS = MockScheduleService(address(0x16b));
    MockUsdc private usdc;
    CoverMarket private market;
    PolicyWalletFactory private factory;
    PolicyWallet private wallet;
    UnderwriterVault private vault;
    UnderwriterVault private secondVault;
    ModelFeed private firstFeed;
    ModelFeed private secondFeed;
    BasketIndex private basket;

    function setUp() public {
        vm.warp(SALE_START - 10);
        vm.etch(address(HTS), address(new MockTokenService()).code);
        vm.etch(address(HSS), address(new MockScheduleService()).code);
        usdc = new MockUsdc();
        market = new CoverMarket(usdc, CoverMarket.EpochConfig(SALE_START, 100, 200, 100, 3, 1_000_000));
        factory = new PolicyWalletFactory(market);
        vm.prank(buyer);
        wallet = factory.createWallet(agent, PolicyWallet.Limits(10e6, 20, 5e6, 3e6));
        usdc.mint(address(wallet), 100e6);

        firstFeed = new ModelFeed(address(this), reporter, 2e6, 20_000);
        secondFeed = new ModelFeed(address(this), reporter, 4e6, 20_000);
        ModelFeed[] memory feeds = new ModelFeed[](2);
        feeds[0] = firstFeed;
        feeds[1] = secondFeed;
        uint16[] memory weights = new uint16[](2);
        weights[0] = 5_000;
        weights[1] = 5_000;
        basket = new BasketIndex(feeds, weights);

        vault = _fundVault(writer);
        secondVault = _fundVault(secondWriter);

        vm.warp(SALE_START);
        _post(vault, 0, PREMIUM);
        _post(secondVault, 0, 0.3e6);
    }

    function testVaultAndCloneAreAssociatedAndRegistered() public view {
        assertEq(factory.walletOf(buyer), address(wallet));
        assertEq(HTS.associatedToken(address(wallet)), address(usdc));
        assertEq(wallet.owner(), buyer);
        assertEq(wallet.agent(), agent);
        assertEq(market.vaultOf(writer), address(vault));
        assertEq(HTS.associatedToken(address(vault)), address(usdc));
    }

    function testAssociationFailureRollsBackRegistries() public {
        HTS.setFails(true);
        address newOwner = makeAddr("new owner");

        vm.expectRevert(abi.encodeWithSelector(Hedera.TokenAssociationFailed.selector, int64(7)));
        vm.prank(newOwner);
        factory.createWallet(agent, PolicyWallet.Limits(1, 1, 1, 1));
        assertEq(factory.walletOf(newOwner), address(0));

        vm.expectRevert(abi.encodeWithSelector(Hedera.TokenAssociationFailed.selector, int64(7)));
        vm.prank(newOwner);
        market.createVault(pricer);
        assertEq(market.vaultOf(newOwner), address(0));
    }

    function testCloneCannotBeReinitializedAndRegistryRejectsDuplicates() public {
        PolicyWallet.Limits memory limits = PolicyWallet.Limits(1, 1, 1, 1);
        PolicyWallet implementation = factory.implementation();
        vm.expectRevert(PolicyWallet.InvalidInitialization.selector);
        wallet.initialize(address(this), agent, limits);

        vm.expectRevert(PolicyWallet.InvalidInitialization.selector);
        vm.prank(address(factory));
        implementation.initialize(buyer, agent, limits);

        vm.expectRevert(PolicyWalletFactory.WalletAlreadyExists.selector);
        vm.prank(buyer);
        factory.createWallet(agent, limits);

        vm.expectRevert(CoverMarket.VaultAlreadyExists.selector);
        vm.prank(writer);
        market.createVault(pricer);
    }

    function testSplitPurchaseUsesOneBudgetAndSchedulesEachVault() public {
        CoverMarket.Order[] memory orders = new CoverMarket.Order[](2);
        orders[0] = _order(vault, 0, 4);
        orders[1] = _order(secondVault, 0, 6);
        vm.prank(agent);
        uint256[] memory ids = wallet.buyCover(orders);

        assertEq(ids.length, 2);
        assertEq(usdc.balanceOf(address(wallet)), 97.4e6);
        assertEq(usdc.allowance(address(wallet), address(market)), 0);
        assertEq(usdc.balanceOf(address(vault)), CAPITAL + 0.8e6);
        assertEq(usdc.balanceOf(address(secondVault)), CAPITAL + 1.8e6);
        assertEq(vault.totalLocked(), 8e6);
        assertEq(secondVault.totalLocked(), 12e6);
        (uint256 paid, uint256 units) = wallet.usageByEpoch(0);
        assertEq(paid, 2.6e6);
        assertEq(units, 10);
        assertEq(HSS.count(), 2);
        assertEq(HSS.payer(), address(secondVault));
        assertEq(HSS.target(), address(market));
        assertEq(HSS.expiresAt(), COVER_END);
        assertEq(HSS.gasLimit(), market.settlementGasLimit());
        assertEq(HSS.data(), abi.encodeCall(market.settleEpoch, (address(secondVault), 0)));
    }

    function testScheduledSettlementPaysCappedAverageAndIsIdempotent() public {
        _buy(vault, 0, 6);
        _buy(vault, 0, 4);
        assertEq(HSS.count(), 1);

        vm.warp(COVER_START);
        vm.prank(reporter);
        firstFeed.reportPrice(6e6);
        vm.warp(COVER_START + 100);
        vm.prank(reporter);
        firstFeed.reportPrice(4e6);

        vm.expectRevert(CoverMarket.CoverPeriodNotEnded.selector);
        market.settleEpoch(address(vault), 0);
        vm.warp(COVER_END);
        HSS.execute();

        CoverMarket.Position memory first = market.positionAt(0);
        assertTrue(first.settled);
        assertEq(first.payout, 12e6);
        assertEq(market.positionAt(1).payout, 8e6);
        assertEq(usdc.balanceOf(address(wallet)), 118e6);
        assertEq(vault.totalLocked(), 0);
        assertEq(vault.lockedByIndex(address(basket)), 0);

        market.settleEpoch(address(vault), 0);
        market.settlePosition(0);
        assertEq(usdc.balanceOf(address(wallet)), 118e6);
        vm.prank(writer);
        vault.withdrawUnlocked(82e6);
        assertEq(usdc.balanceOf(address(vault)), 0);
    }

    function testPermissionlessSettlementWhenSchedulingFails() public {
        HSS.setFails(true);
        _buy(vault, 0, 5);
        (,, address schedule) = market.epochStatus(address(vault), 0);
        assertEq(schedule, address(0));

        vm.expectRevert(CoverMarket.Unauthorized.selector);
        vm.prank(agent);
        market.scheduleSettlement(address(vault), 0);

        vm.warp(COVER_END);
        vm.prank(makeAddr("anyone"));
        market.settleBatch(address(vault), 0, 1);
        assertEq(market.positionAt(0).payout, 5e6);
        assertEq(vault.totalLocked(), 0);
    }

    function testVaultOwnerCanRetryFailedScheduleOnce() public {
        HSS.setFails(true);
        _buy(vault, 0, 5);
        HSS.setFails(false);

        vm.prank(writer);
        market.scheduleSettlement(address(vault), 0);
        (,, address schedule) = market.epochStatus(address(vault), 0);
        assertNotEq(schedule, address(0));

        vm.expectRevert(CoverMarket.ScheduleUnavailable.selector);
        vm.prank(writer);
        market.scheduleSettlement(address(vault), 0);
    }

    function testSchedulerChoosesLaterSecondWhenCoverEndIsBusy() public {
        HSS.setBusySecond(COVER_END);
        _buy(vault, 0, 5);
        assertEq(HSS.expiresAt(), COVER_END + 1);

        vm.warp(COVER_END + 1);
        HSS.execute();
        assertEq(market.positionAt(0).payout, 5e6);
    }

    function testBlockedPayoutRemainsReservedAndCanBeRetried() public {
        _buy(vault, 0, 10);
        usdc.setBlocked(address(wallet), true);
        vm.warp(COVER_END);
        market.settleEpoch(address(vault), 0);
        assertEq(vault.totalLocked(), 0);
        assertEq(vault.claimable(address(wallet)), 10e6);
        assertEq(vault.availableCapital(), 92e6);

        vm.expectRevert(UnderwriterVault.InsufficientCapacity.selector);
        vm.prank(writer);
        vault.withdrawUnlocked(92e6 + 1);

        usdc.setBlocked(address(wallet), false);
        vault.claimPayout(address(wallet));
        assertEq(usdc.balanceOf(address(wallet)), 108e6);
        assertEq(vault.totalClaimable(), 0);
    }

    function testSettlementContinuesAfterIndividualPosition() public {
        _buy(vault, 0, 5);
        _buy(vault, 0, 5);
        vm.warp(COVER_END);
        market.settlePosition(1);
        market.settleBatch(address(vault), 0, 1);
        market.settleEpoch(address(vault), 0);

        (uint256 sold, uint256 settled,) = market.epochStatus(address(vault), 0);
        assertEq(sold, 2);
        assertEq(settled, 2);
        assertEq(usdc.balanceOf(address(wallet)), 108e6);
    }

    function testUnresponsiveIndexDoesNotBlockIndividualSettlementForAnotherIndex() public {
        UnresponsiveIndex index = new UnresponsiveIndex();
        vm.prank(writer);
        vault.setRiskLimits(address(index), UnderwriterVault.RiskLimits(CAPITAL, PREMIUM, 100, 100, 30));
        vm.prank(pricer);
        vault.postPrice(0, address(index), STRIKE, CEILING, PREMIUM);
        CoverMarket.Order memory order = _order(vault, 0, 5);
        order.index = address(index);
        vm.prank(agent);
        wallet.buyCover(_single(order));
        _buy(vault, 0, 5);

        vm.warp(COVER_END);
        vm.expectRevert(UnresponsiveIndex.NoAverage.selector);
        market.settleEpoch(address(vault), 0);
        market.settlePosition(1);
        assertEq(market.positionAt(1).payout, 5e6);
        assertFalse(market.positionAt(0).settled);
        assertEq(vault.totalLocked(), 10e6);
    }

    function testPhasesPreventLateSalesAndPrematureCapitalMovement() public {
        _buy(vault, 0, 3);
        (uint256 epoch, IEpochClock.Phase phase) = market.activeEpoch();
        assertEq(epoch, 0);
        assertEq(uint256(phase), uint256(IEpochClock.Phase.Sale));

        vm.expectRevert(UnderwriterVault.InvalidPhase.selector);
        vm.prank(writer);
        vault.depositCapital(1);
        vm.warp(COVER_START);
        vm.expectRevert(UnderwriterVault.InvalidPhase.selector);
        vm.prank(agent);
        wallet.buyCover(_single(_order(vault, 0, 1)));
        vm.expectRevert(UnderwriterVault.InvalidPhase.selector);
        vm.prank(writer);
        vault.withdrawUnlocked(1);

        vm.warp(COVER_END);
        vm.expectRevert(UnderwriterVault.OutstandingCover.selector);
        vm.prank(writer);
        vault.withdrawUnlocked(1);
        market.settleEpoch(address(vault), 0);
        vm.prank(writer);
        vault.withdrawUnlocked(1);
        vm.warp(NEXT_EPOCH);
        (epoch, phase) = market.activeEpoch();
        assertEq(epoch, 1);
        assertEq(uint256(phase), uint256(IEpochClock.Phase.Sale));
    }

    function testVaultRiskAndBatchRollback() public {
        vm.prank(writer);
        vault.setRiskLimits(address(basket), UnderwriterVault.RiskLimits(12e6, 0.1e6, 2_000, 1_000, 30));
        CoverMarket.Order[] memory orders = new CoverMarket.Order[](2);
        orders[0] = _order(vault, 0, 5);
        orders[1] = _order(vault, 0, 5);
        vm.expectRevert(UnderwriterVault.InsufficientCapacity.selector);
        vm.prank(agent);
        wallet.buyCover(orders);

        assertEq(vault.totalLocked(), 0);
        assertEq(usdc.balanceOf(address(wallet)), 100e6);
        assertEq(HSS.count(), 0);
        (uint256 paid, uint256 units) = wallet.usageByEpoch(0);
        assertEq(paid + units, 0);
    }

    function testPremiumCannotBackItsOwnMaximumPayout() public {
        address unfundedOwner = makeAddr("unfunded underwriter");
        vm.startPrank(unfundedOwner);
        UnderwriterVault unfunded = market.createVault(pricer);
        unfunded.setRiskLimits(address(basket), UnderwriterVault.RiskLimits(CAPITAL, PREMIUM, 100, 100, 30));
        vm.stopPrank();
        _post(unfunded, 0, 4e6);

        vm.expectRevert(UnderwriterVault.InsufficientCapacity.selector);
        vm.prank(agent);
        wallet.buyCover(_single(_order(unfunded, 0, 1)));
        assertEq(usdc.balanceOf(address(unfunded)), 0);
    }

    function testPositionLimitBoundsScheduledBatch() public {
        _buy(vault, 0, 1);
        _buy(vault, 0, 1);
        _buy(vault, 0, 1);
        vm.expectRevert(CoverMarket.EpochCapacityReached.selector);
        vm.prank(agent);
        wallet.buyCover(_single(_order(vault, 0, 1)));
    }

    function testWalletAppliesPerCallAndEpochLimitsAndOwnerApproval() public {
        vm.prank(buyer);
        wallet.setLimits(PolicyWallet.Limits(5e6, 50, 4e6, 1e6));

        vm.expectRevert(PolicyWallet.OwnerApprovalRequired.selector);
        vm.prank(agent);
        wallet.buyCover(_single(_order(vault, 0, 10)));

        vm.expectRevert(PolicyWallet.PurchaseLimitExceeded.selector);
        vm.prank(buyer);
        wallet.buyCover(_single(_order(vault, 0, 21)));

        vm.prank(buyer);
        wallet.buyCover(_single(_order(vault, 0, 20)));
        vm.expectRevert(PolicyWallet.BudgetExceeded.selector);
        vm.prank(buyer);
        wallet.buyCover(_single(_order(secondVault, 0, 4)));

        vm.warp(NEXT_EPOCH);
        _post(vault, 1, PREMIUM);
        _buy(vault, 1, 5);
        (uint256 paid,) = wallet.usageByEpoch(1);
        assertEq(paid, 1e6);
    }

    function testUsageCapAndOwnerOnlyActions() public {
        vm.prank(buyer);
        wallet.setLimits(PolicyWallet.Limits(100e6, 5, 100e6, 100e6));
        _buy(vault, 0, 6);

        vm.expectRevert(PolicyWallet.UsageExceeded.selector);
        vm.prank(agent);
        wallet.buyCover(_single(_order(secondVault, 0, 1)));
        vm.expectRevert(PolicyWallet.Unauthorized.selector);
        vm.prank(agent);
        wallet.withdraw(1);
        vm.expectRevert(PolicyWallet.Unauthorized.selector);
        vm.prank(agent);
        wallet.setLimits(PolicyWallet.Limits(100e6, 100, 100e6, 100e6));
        vm.expectRevert(PolicyWallet.Unauthorized.selector);
        vm.prank(agent);
        wallet.setAgent(address(this));
        vm.prank(buyer);
        wallet.withdraw(1e6);
        assertEq(usdc.balanceOf(buyer), 1e6);
    }

    function testOrderPremiumLimitAndPricerPermissions() public {
        CoverMarket.Order memory order = _order(vault, 0, 2);
        order.maxPremium = 1;
        vm.expectRevert(abi.encodeWithSelector(CoverMarket.PremiumLimitExceeded.selector, 0.4e6, 1));
        vm.prank(agent);
        wallet.buyCover(_single(order));

        vm.expectRevert(UnderwriterVault.PriceChangeExceedsLimit.selector);
        vm.prank(pricer);
        vault.postPrice(0, address(basket), STRIKE, CEILING, 0.25e6);
        vm.expectRevert(UnderwriterVault.Unauthorized.selector);
        vm.prank(pricer);
        vault.setRiskLimits(address(basket), UnderwriterVault.RiskLimits(100e6, 1, 10_000, 10_000, 30));
        vm.expectRevert(UnderwriterVault.Unauthorized.selector);
        vm.prank(pricer);
        vault.withdrawUnlocked(1);
        vm.expectRevert(UnderwriterVault.Unauthorized.selector);
        vault.releaseExposure(address(basket), address(this), 1, 1);
    }

    function testQuoteStaysStaleAfterIndexRecovers() public {
        vm.warp(SALE_START + 1);
        vm.prank(reporter);
        firstFeed.reportPrice(4e6);
        vm.warp(SALE_START + 2);
        vm.prank(reporter);
        firstFeed.reportPrice(2e6);

        assertEq(basket.currentPrice(), 3e6);
        vm.expectRevert(UnderwriterVault.StaleOffer.selector);
        market.quote(_order(vault, 0, 1));
        _post(vault, 0, 0.22e6);
        (uint256 premium,) = market.quote(_order(vault, 0, 1));
        assertEq(premium, 0.22e6);
    }

    function testQuoteExpiresWhileSalesRemainOpen() public {
        vm.warp(SALE_START + 31);
        vm.expectRevert(UnderwriterVault.StaleOffer.selector);
        market.quote(_order(vault, 0, 1));
    }

    function testQuoteRequiresRefreshWhenTooManyUpdatesAccumulate() public {
        uint256 updates = vault.MAX_QUOTE_UPDATES() + 1;
        for (uint256 i = 1; i <= updates; ++i) {
            vm.warp(SALE_START + i);
            vm.prank(reporter);
            firstFeed.reportPrice(2e6);
        }
        vm.expectRevert(UnderwriterVault.StaleOffer.selector);
        market.quote(_order(vault, 0, 1));
    }

    function testFuzzPayoutNeverExceedsReservedCapital(uint192 price, uint128 units) public {
        price = uint192(bound(price, 1e6, 6e6));
        units = uint128(bound(units, 1, 10));
        _buy(vault, 0, units);
        uint256 reserve = uint256(CEILING - STRIKE) * units;
        assertEq(vault.totalLocked(), reserve);

        vm.warp(COVER_START);
        vm.startPrank(reporter);
        firstFeed.reportPrice(price);
        secondFeed.reportPrice(price);
        vm.stopPrank();
        vm.warp(COVER_END);
        market.settleEpoch(address(vault), 0);

        uint256 expected = price <= STRIKE ? 0 : uint256(price >= CEILING ? CEILING - STRIKE : price - STRIKE) * units;
        assertEq(market.positionAt(0).payout, expected);
        assertLe(expected, reserve);
        assertEq(vault.totalLocked(), 0);
    }

    function testBasketRolloverPreservesPriceAndClosedHistory() public {
        vm.warp(SALE_START + 10);
        ModelFeed successor = new ModelFeed(address(this), reporter, 8e6, 20_000);
        firstFeed.retire(successor);
        assertFalse(basket.isActive());
        vm.expectRevert(UnderwriterVault.StaleOffer.selector);
        market.quote(_order(vault, 0, 1));

        uint256 beforeRoll = basket.currentPrice();
        uint256 pastAverage = basket.averagePrice(SALE_START, SALE_START + 10);
        basket.rollComponent(0);
        assertEq(basket.currentPrice(), beforeRoll);
        assertTrue(basket.isActive());

        vm.warp(SALE_START + 20);
        vm.prank(reporter);
        successor.reportPrice(12e6);
        assertEq(basket.currentPrice(), 3.5e6);
        assertEq(basket.nextUpdateAfter(SALE_START), SALE_START + 10);
        assertEq(basket.nextUpdateAfter(SALE_START + 10), SALE_START + 20);

        vm.warp(SALE_START + 30);
        assertEq(basket.averagePrice(SALE_START, SALE_START + 10), pastAverage);
        assertEq(basket.averagePrice(SALE_START, SALE_START + 30), 3_166_666);
    }

    function _fundVault(address underwriter) private returns (UnderwriterVault created) {
        usdc.mint(underwriter, CAPITAL);
        vm.startPrank(underwriter);
        created = market.createVault(pricer);
        created.setRiskLimits(address(basket), UnderwriterVault.RiskLimits(100e6, 0.1e6, 2_000, 1_000, 30));
        usdc.approve(address(created), CAPITAL);
        created.depositCapital(CAPITAL);
        vm.stopPrank();
    }

    function _post(UnderwriterVault target, uint256 epoch, uint128 premium) private {
        vm.prank(pricer);
        target.postPrice(epoch, address(basket), STRIKE, CEILING, premium);
    }

    function _buy(UnderwriterVault target, uint256 epoch, uint128 units) private {
        CoverMarket.Order[] memory orders = _single(_order(target, epoch, units));
        vm.prank(agent);
        wallet.buyCover(orders);
    }

    function _order(UnderwriterVault target, uint256 epoch, uint128 units)
        private
        view
        returns (CoverMarket.Order memory)
    {
        return CoverMarket.Order(address(target), address(basket), epoch, STRIKE, CEILING, units, type(uint256).max);
    }

    function _single(CoverMarket.Order memory order) private pure returns (CoverMarket.Order[] memory orders) {
        orders = new CoverMarket.Order[](1);
        orders[0] = order;
    }
}
