// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IHRC1215 } from "hiero-contracts/contracts/schedule-service/IHRC1215.sol";

import { ERC20 } from "@openzeppelin-contracts/token/ERC20/ERC20.sol";
import { Test } from "forge-std/src/Test.sol";
import { HederaResponseCodes } from "hiero-contracts/contracts/common/HederaResponseCodes.sol";

import { ICoverMarket } from "src/interfaces/ICoverMarket.sol";
import { IModelFeed } from "src/interfaces/IModelFeed.sol";
import { IPolicyWallet } from "src/interfaces/IPolicyWallet.sol";
import { IPolicyWalletFactory } from "src/interfaces/IPolicyWalletFactory.sol";
import { IPriceIndex } from "src/interfaces/IPriceIndex.sol";
import { IUnderwriterVault } from "src/interfaces/IUnderwriterVault.sol";

import { CoverMarket } from "src/CoverMarket.sol";
import { ModelFeed } from "src/ModelFeed.sol";
import { PolicyWalletFactory } from "src/PolicyWalletFactory.sol";
import { Hedera } from "src/libraries/Hedera.sol";

contract MockUsdc is ERC20 {
    error MockUsdc__RecipientBlocked();

    mapping(address => bool) public blocked;

    constructor() ERC20("Mock USDC", "USDC") { }

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address _recipient, uint256 _amount) external {
        _mint(_recipient, _amount);
    }

    function setBlocked(address _recipient, bool _value) external {
        blocked[_recipient] = _value;
    }

    function _update(address _from, address _to, uint256 _amount) internal override {
        if (blocked[_to]) revert MockUsdc__RecipientBlocked();
        super._update(_from, _to, _amount);
    }
}

contract MockTokenService {
    mapping(address => address) public associatedToken;
    bool public fails;

    function setFails(bool _value) external {
        fails = _value;
    }

    function associateToken(address _account, address _token) external returns (int64) {
        if (msg.sender != _account || fails) return HederaResponseCodes.INVALID_SIGNATURE;
        if (associatedToken[_account] == _token) return HederaResponseCodes.TOKEN_ALREADY_ASSOCIATED_TO_ACCOUNT;
        associatedToken[_account] = _token;
        return HederaResponseCodes.SUCCESS;
    }
}

contract MockScheduleService {
    bool public fails;
    uint256 public count;
    address public payer;
    address public target;
    uint256 public expiresAt;
    uint256 public gasLimit;
    uint256 public busySecond;
    bytes public data;

    function setFails(bool _value) external {
        fails = _value;
    }

    function setBusySecond(uint256 _timestamp) external {
        busySecond = _timestamp;
    }

    function hasScheduleCapacity(uint256 _expiry, uint256) external view returns (bool) {
        return _expiry != busySecond;
    }

    function scheduleCall(address _to, uint256 _expiry, uint256 _gas_, uint64 _value, bytes calldata _input)
        external
        returns (int64, address)
    {
        require(_value == 0);
        if (fails) return (HederaResponseCodes.INVALID_SIGNATURE, address(0));

        payer = msg.sender;
        target = _to;
        expiresAt = _expiry;
        gasLimit = _gas_;
        data = _input;
        return (HederaResponseCodes.SUCCESS, address(uint160(++count)));
    }

    function execute() external {
        require(block.timestamp >= expiresAt);
        (bool ok,) = target.call(data);
        require(ok);
    }
}

contract UnresponsiveIndex is IPriceIndex {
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
    uint64 private constant SALE_START = 1_000;
    uint64 private constant COVER_START = 1_100;
    uint64 private constant COVER_END = 1_300;
    uint64 private constant SETTLEMENT_END = 1_400;
    uint64 private constant NEXT_SALE_START = 1_200;
    uint64 private constant NEXT_COVER_END = 1_500;
    uint128 private constant STRIKE = 2e6;
    uint128 private constant CEILING = 4e6;
    uint128 private constant PREMIUM = 0.2e6;
    uint128 private constant CAPITAL = 100e6;

    MockTokenService private constant HTS = MockTokenService(address(0x167));
    MockScheduleService private constant HSS = MockScheduleService(address(0x16b));

    address private immutable writer = makeAddr("underwriter");
    address private immutable secondWriter = makeAddr("other underwriter");
    address private immutable pricer = makeAddr("pricer");
    address private immutable buyer = makeAddr("buyer");
    address private immutable agent = makeAddr("agent");
    address private immutable reporter = makeAddr("reporter");

    MockUsdc private usdc;
    CoverMarket private market;
    PolicyWalletFactory private factory;
    IPolicyWallet private wallet;
    IUnderwriterVault private vault;
    IUnderwriterVault private secondVault;
    ModelFeed private firstFeed;
    ModelFeed private secondFeed;

    function setUp() public {
        vm.warp(SALE_START - 10);
        vm.etch(address(HTS), address(new MockTokenService()).code);
        vm.etch(address(HSS), address(new MockScheduleService()).code);
        usdc = new MockUsdc();
        market = new CoverMarket(
            usdc,
            ICoverMarket.EpochConfig(
                SALE_START, COVER_START - SALE_START, COVER_END - COVER_START, SETTLEMENT_END - COVER_END, 3, 1_000_000
            )
        );
        factory = new PolicyWalletFactory(market);
        vm.prank(buyer);
        wallet = factory.createWallet(agent, IPolicyWallet.Limits(10e6, 20, 5e6, 3e6));
        usdc.mint(address(wallet), 100e6);

        firstFeed = new ModelFeed(
            address(this),
            reporter,
            3e6,
            20_000,
            address(usdc),
            IModelFeed.Metadata("First Provider", "first-model", "https://example.com/first")
        );
        secondFeed = new ModelFeed(
            address(this),
            reporter,
            4e6,
            20_000,
            address(usdc),
            IModelFeed.Metadata("Second Provider", "second-model", "https://example.com/second")
        );

        vault = _fundVault(writer, false);
        secondVault = _fundVault(secondWriter, true);

        vm.warp(SALE_START);
        _post(vault, 0, firstFeed, PREMIUM);
        _post(secondVault, 0, firstFeed, 0.3e6);
        _post(secondVault, 0, secondFeed, 0.3e6);
    }

    function testVaultAndCloneAreAssociatedAndRegistered() public view {
        assertEq(factory.walletOf(buyer), address(wallet));
        assertEq(HTS.associatedToken(address(wallet)), address(usdc));
        assertEq(wallet.owner(), buyer);
        assertEq(wallet.agent(), agent);
        assertEq(market.vaultOf(writer), address(vault));
        assertEq(HTS.associatedToken(address(vault)), address(usdc));
    }

    function testCannotEnableSalesForDifferentQuoteToken() public {
        UnresponsiveIndex index = new UnresponsiveIndex(address(new MockUsdc()));
        IUnderwriterVault.RiskLimits memory limits = IUnderwriterVault.RiskLimits(CAPITAL, PREMIUM, 100, 100, 30);

        vm.expectRevert(IUnderwriterVault.UnderwriterVault__InvalidConfiguration.selector);
        vm.prank(writer);
        vault.setRiskLimits(address(index), limits);
    }

    function testAssociationFailureRollsBackRegistries() public {
        HTS.setFails(true);
        address newOwner = makeAddr("new owner");
        bytes memory failure = abi.encodeWithSelector(
            Hedera.Hedera__TokenAssociationFailed.selector, int64(HederaResponseCodes.INVALID_SIGNATURE)
        );

        vm.expectRevert(failure);
        vm.prank(newOwner);
        factory.createWallet(agent, IPolicyWallet.Limits(1, 1, 1, 1));
        assertEq(factory.walletOf(newOwner), address(0));

        vm.expectRevert(failure);
        vm.prank(newOwner);
        market.createVault(pricer);
        assertEq(market.vaultOf(newOwner), address(0));
    }

    function testCloneCannotBeReinitializedAndRegistryRejectsDuplicates() public {
        IPolicyWallet.Limits memory limits = IPolicyWallet.Limits(1, 1, 1, 1);
        IPolicyWallet implementation = factory.implementation();
        vm.expectRevert(IPolicyWallet.PolicyWallet__InvalidInitialization.selector);
        wallet.initialize(address(this), agent, limits);

        vm.expectRevert(IPolicyWallet.PolicyWallet__InvalidInitialization.selector);
        vm.prank(address(factory));
        implementation.initialize(buyer, agent, limits);

        vm.expectRevert(IPolicyWalletFactory.PolicyWalletFactory__WalletAlreadyExists.selector);
        vm.prank(buyer);
        factory.createWallet(agent, limits);

        vm.expectRevert(ICoverMarket.CoverMarket__VaultAlreadyExists.selector);
        vm.prank(writer);
        market.createVault(pricer);
    }

    function testSplitModelPurchaseUsesOneBudgetAndSchedulesEachVault() public {
        ICoverMarket.Order[] memory orders = new ICoverMarket.Order[](2);
        orders[0] = _order(vault, 0, 4);
        orders[1] = _order(secondVault, 0, 6);
        orders[1].index = address(secondFeed);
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

        vm.warp(COVER_END);
        market.settleEpoch(address(vault), 0);
        HSS.execute();
        assertEq(market.positionAt(ids[0]).payout, 4e6);
        assertEq(market.positionAt(ids[1]).payout, 12e6);
        assertEq(vault.totalLocked(), 0);
        assertEq(secondVault.totalLocked(), 0);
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

        vm.expectRevert(ICoverMarket.CoverMarket__CoverPeriodNotEnded.selector);
        market.settleEpoch(address(vault), 0);
        vm.warp(COVER_END);
        HSS.execute();

        ICoverMarket.Position memory first = market.positionAt(0);
        assertTrue(first.settled);
        assertEq(first.payout, 12e6);
        assertEq(market.positionAt(1).payout, 8e6);
        assertEq(usdc.balanceOf(address(wallet)), 118e6);
        assertEq(vault.totalLocked(), 0);
        assertEq(vault.lockedByIndex(address(firstFeed)), 0);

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

        vm.expectRevert(ICoverMarket.CoverMarket__Unauthorized.selector);
        vm.prank(agent);
        market.scheduleSettlement(address(vault), 0);

        vm.warp(COVER_END);
        vm.prank(makeAddr("anyone"));
        market.settleBatch(address(vault), 0, 1);
        assertEq(market.positionAt(0).payout, 5e6);
        assertEq(vault.totalLocked(), 0);
    }

    function testPermissionlessSettlementWhenSchedulerReturnsEmptyData() public {
        vm.mockCall(address(HSS), abi.encodeWithSelector(IHRC1215.scheduleCall.selector), bytes(""));

        _buy(vault, 0, 5);
        (,, address schedule) = market.epochStatus(address(vault), 0);
        assertEq(schedule, address(0));

        vm.warp(COVER_END);
        market.settleEpoch(address(vault), 0);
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

        vm.expectRevert(ICoverMarket.CoverMarket__ScheduleUnavailable.selector);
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

        vm.expectRevert(IUnderwriterVault.UnderwriterVault__InsufficientCapacity.selector);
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
        UnresponsiveIndex index = new UnresponsiveIndex(address(usdc));
        vm.prank(writer);
        vault.setRiskLimits(address(index), IUnderwriterVault.RiskLimits(CAPITAL, PREMIUM, 100, 100, 30));
        vm.prank(pricer);
        vault.postPrice(0, address(index), STRIKE, CEILING, PREMIUM);
        ICoverMarket.Order memory order = _order(vault, 0, 5);
        order.index = address(index);
        vm.prank(agent);
        wallet.buyCover(_single(order));
        _buy(vault, 0, 5);

        vm.warp(COVER_END);
        vm.expectRevert(UnresponsiveIndex.UnresponsiveIndex__NoAverage.selector);
        market.settleEpoch(address(vault), 0);
        market.settlePosition(1);
        assertEq(market.positionAt(1).payout, 5e6);
        assertFalse(market.positionAt(0).settled);
        assertEq(vault.totalLocked(), 10e6);
    }

    function testPhasesPreventLateSalesAndPrematureCapitalMovement() public {
        _buy(vault, 0, 3);
        assertFalse(market.isCapitalWindowOpen());

        vm.expectRevert(IUnderwriterVault.UnderwriterVault__InvalidPhase.selector);
        vm.prank(writer);
        vault.depositCapital(1);
        vm.warp(COVER_START);
        vm.expectRevert(IUnderwriterVault.UnderwriterVault__InvalidPhase.selector);
        vm.prank(agent);
        wallet.buyCover(_single(_order(vault, 0, 1)));
        vm.expectRevert(IUnderwriterVault.UnderwriterVault__InvalidPhase.selector);
        vm.prank(writer);
        vault.withdrawUnlocked(1);

        vm.warp(COVER_END);
        vm.expectRevert(IUnderwriterVault.UnderwriterVault__OutstandingCover.selector);
        vm.prank(writer);
        vault.withdrawUnlocked(1);
        market.settleEpoch(address(vault), 0);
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

    function testRenewalDuringCoverReservesAndSettlesBothEpochsSeparately() public {
        vm.prank(writer);
        vault.setRiskLimits(address(firstFeed), IUnderwriterVault.RiskLimits(18e6, PREMIUM, 100, 100, 30));

        _buy(vault, 0, 5);
        assertEq(HSS.expiresAt(), COVER_END);
        (,, address firstSchedule) = market.epochStatus(address(vault), 0);
        assertNotEq(firstSchedule, address(0));

        vm.warp(NEXT_SALE_START - 1);
        vm.expectRevert(IUnderwriterVault.UnderwriterVault__InvalidPhase.selector);
        _post(vault, 1, firstFeed, PREMIUM);

        vm.warp(NEXT_SALE_START);
        _post(vault, 1, firstFeed, PREMIUM);
        vm.expectRevert(IUnderwriterVault.UnderwriterVault__InsufficientCapacity.selector);
        market.quote(_order(vault, 1, 5));
        _buy(vault, 1, 4);

        assertEq(vault.totalLocked(), 18e6);
        assertEq(vault.lockedByIndex(address(firstFeed)), 18e6);
        (,, address nextSchedule) = market.epochStatus(address(vault), 1);
        assertNotEq(nextSchedule, address(0));
        assertNotEq(nextSchedule, firstSchedule);
        assertEq(HSS.expiresAt(), NEXT_COVER_END);
        assertEq(HSS.data(), abi.encodeCall(market.settleEpoch, (address(vault), 1)));

        vm.warp(COVER_END);
        vm.prank(reporter);
        firstFeed.reportPrice(4e6);

        vm.expectRevert(IUnderwriterVault.UnderwriterVault__InvalidPhase.selector);
        market.quote(_order(vault, 1, 1));
        market.settleEpoch(address(vault), 0);
        assertTrue(market.positionAt(0).settled);
        assertEq(market.positionAt(0).payout, 5e6);
        assertFalse(market.positionAt(1).settled);
        assertEq(vault.totalLocked(), 8e6);

        vm.expectRevert(ICoverMarket.CoverMarket__CoverPeriodNotEnded.selector);
        market.settlePosition(1);

        vm.warp(NEXT_COVER_END);
        HSS.execute();
        assertTrue(market.positionAt(1).settled);
        assertEq(market.positionAt(1).payout, 8e6);
        assertEq(vault.totalLocked(), 0);
    }

    function testVaultRiskAndBatchRollback() public {
        vm.prank(writer);
        vault.setRiskLimits(address(firstFeed), IUnderwriterVault.RiskLimits(12e6, 0.1e6, 2_000, 1_000, 30));
        ICoverMarket.Order[] memory orders = new ICoverMarket.Order[](2);
        orders[0] = _order(vault, 0, 5);
        orders[1] = _order(vault, 0, 5);
        vm.expectRevert(IUnderwriterVault.UnderwriterVault__InsufficientCapacity.selector);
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
        IUnderwriterVault unfunded = market.createVault(pricer);
        unfunded.setRiskLimits(address(firstFeed), IUnderwriterVault.RiskLimits(CAPITAL, PREMIUM, 100, 100, 30));
        vm.stopPrank();
        _post(unfunded, 0, firstFeed, 4e6);

        vm.expectRevert(IUnderwriterVault.UnderwriterVault__InsufficientCapacity.selector);
        vm.prank(agent);
        wallet.buyCover(_single(_order(unfunded, 0, 1)));
        assertEq(usdc.balanceOf(address(unfunded)), 0);
    }

    function testPositionLimitBoundsScheduledBatch() public {
        _buy(vault, 0, 1);
        _buy(vault, 0, 1);
        _buy(vault, 0, 1);
        vm.expectRevert(ICoverMarket.CoverMarket__EpochCapacityReached.selector);
        vm.prank(agent);
        wallet.buyCover(_single(_order(vault, 0, 1)));
    }

    function testWalletAppliesPerCallAndEpochLimitsAndOwnerApproval() public {
        vm.prank(buyer);
        wallet.setLimits(IPolicyWallet.Limits(5e6, 50, 4e6, 1e6));

        vm.expectRevert(IPolicyWallet.PolicyWallet__OwnerApprovalRequired.selector);
        vm.prank(agent);
        wallet.buyCover(_single(_order(vault, 0, 10)));

        vm.expectRevert(IPolicyWallet.PolicyWallet__PurchaseLimitExceeded.selector);
        vm.prank(buyer);
        wallet.buyCover(_single(_order(vault, 0, 21)));

        vm.prank(buyer);
        wallet.buyCover(_single(_order(vault, 0, 20)));
        vm.expectRevert(IPolicyWallet.PolicyWallet__BudgetExceeded.selector);
        vm.prank(buyer);
        wallet.buyCover(_single(_order(secondVault, 0, 4)));

        vm.warp(NEXT_SALE_START);
        _post(vault, 1, firstFeed, PREMIUM);
        _buy(vault, 1, 5);
        (uint256 paid,) = wallet.usageByEpoch(1);
        assertEq(paid, 1e6);
    }

    function testUsageCapAndOwnerOnlyActions() public {
        vm.prank(buyer);
        wallet.setLimits(IPolicyWallet.Limits(100e6, 5, 100e6, 100e6));
        _buy(vault, 0, 6);

        vm.expectRevert(IPolicyWallet.PolicyWallet__UsageExceeded.selector);
        vm.prank(agent);
        wallet.buyCover(_single(_order(secondVault, 0, 1)));
        vm.expectRevert(IPolicyWallet.PolicyWallet__Unauthorized.selector);
        vm.prank(agent);
        wallet.withdraw(1);
        vm.expectRevert(IPolicyWallet.PolicyWallet__Unauthorized.selector);
        vm.prank(agent);
        wallet.setLimits(IPolicyWallet.Limits(100e6, 100, 100e6, 100e6));
        vm.expectRevert(IPolicyWallet.PolicyWallet__Unauthorized.selector);
        vm.prank(agent);
        wallet.setAgent(address(this));
        vm.prank(buyer);
        wallet.withdraw(1e6);
        assertEq(usdc.balanceOf(buyer), 1e6);
    }

    function testOrderPremiumLimitAndPricerPermissions() public {
        ICoverMarket.Order memory order = _order(vault, 0, 2);
        order.maxPremium = 1;
        vm.expectRevert(abi.encodeWithSelector(ICoverMarket.CoverMarket__PremiumLimitExceeded.selector, 0.4e6, 1));
        vm.prank(agent);
        wallet.buyCover(_single(order));

        vm.expectRevert(IUnderwriterVault.UnderwriterVault__PriceChangeExceedsLimit.selector);
        vm.prank(pricer);
        vault.postPrice(0, address(firstFeed), STRIKE, CEILING, 0.25e6);
        vm.expectRevert(IUnderwriterVault.UnderwriterVault__Unauthorized.selector);
        vm.prank(pricer);
        vault.setRiskLimits(address(firstFeed), IUnderwriterVault.RiskLimits(100e6, 1, 10_000, 10_000, 30));
        vm.expectRevert(IUnderwriterVault.UnderwriterVault__Unauthorized.selector);
        vm.prank(pricer);
        vault.withdrawUnlocked(1);
        vm.expectRevert(IUnderwriterVault.UnderwriterVault__Unauthorized.selector);
        vault.releaseExposure(address(firstFeed), address(this), 1, 1);
    }

    function testQuoteStaysStaleAfterIndexRecovers() public {
        vm.warp(SALE_START + 1);
        vm.prank(reporter);
        firstFeed.reportPrice(4e6);
        vm.warp(SALE_START + 2);
        vm.prank(reporter);
        firstFeed.reportPrice(3e6);

        assertEq(firstFeed.currentPrice(), 3e6);
        vm.expectRevert(IUnderwriterVault.UnderwriterVault__StaleOffer.selector);
        market.quote(_order(vault, 0, 1));
        _post(vault, 0, firstFeed, 0.22e6);
        (uint256 premium,) = market.quote(_order(vault, 0, 1));
        assertEq(premium, 0.22e6);
    }

    function testQuoteExpiresWhileSalesRemainOpen() public {
        vm.warp(SALE_START + 31);
        vm.expectRevert(IUnderwriterVault.UnderwriterVault__StaleOffer.selector);
        market.quote(_order(vault, 0, 1));
    }

    function testQuoteRequiresRefreshWhenTooManyUpdatesAccumulate() public {
        uint256 updates = vault.MAX_QUOTE_UPDATES() + 1;
        for (uint256 i = 1; i <= updates; ++i) {
            vm.warp(SALE_START + i);
            vm.prank(reporter);
            firstFeed.reportPrice(3e6);
        }
        vm.expectRevert(IUnderwriterVault.UnderwriterVault__StaleOffer.selector);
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
        market.settleEpoch(address(vault), 0);

        uint256 expected =
            _price <= STRIKE ? 0 : uint256(_price >= CEILING ? CEILING - STRIKE : _price - STRIKE) * _units;
        assertEq(market.positionAt(0).payout, expected);
        assertLe(expected, reserve);
        assertEq(vault.totalLocked(), 0);
    }

    function testTwoModelsInOneVaultSettleIndependently() public {
        ICoverMarket.Order[] memory orders = new ICoverMarket.Order[](2);
        orders[0] = _order(secondVault, 0, 4);
        orders[1] = _order(secondVault, 0, 6);
        orders[1].index = address(secondFeed);

        vm.prank(agent);
        uint256[] memory ids = wallet.buyCover(orders);

        assertEq(HSS.count(), 1);
        assertEq(secondVault.lockedByIndex(address(firstFeed)), 8e6);
        assertEq(secondVault.lockedByIndex(address(secondFeed)), 12e6);

        vm.warp(COVER_START);
        vm.prank(reporter);
        firstFeed.reportPrice(STRIKE);
        vm.warp(COVER_END);
        HSS.execute();

        assertTrue(market.positionAt(ids[0]).settled);
        assertEq(market.positionAt(ids[0]).payout, 0);
        assertTrue(market.positionAt(ids[1]).settled);
        assertEq(market.positionAt(ids[1]).payout, 12e6);
        assertEq(secondVault.totalLocked(), 0);
        assertEq(usdc.balanceOf(address(wallet)), 109e6);
    }

    function testVaultRejectsOfferForAnUnsupportedModel() public {
        vm.expectRevert(IUnderwriterVault.UnderwriterVault__InvalidOffer.selector);
        vm.prank(pricer);
        vault.postPrice(0, address(secondFeed), STRIKE, CEILING, PREMIUM);
    }

    function _fundVault(address _underwriter, bool _backsSecondModel) private returns (IUnderwriterVault) {
        usdc.mint(_underwriter, CAPITAL);
        vm.startPrank(_underwriter);
        IUnderwriterVault created = market.createVault(pricer);
        IUnderwriterVault.RiskLimits memory limits = IUnderwriterVault.RiskLimits(100e6, 0.1e6, 2_000, 1_000, 30);
        created.setRiskLimits(address(firstFeed), limits);
        if (_backsSecondModel) created.setRiskLimits(address(secondFeed), limits);
        usdc.approve(address(created), CAPITAL);
        created.depositCapital(CAPITAL);
        vm.stopPrank();
        return created;
    }

    function _post(IUnderwriterVault _target, uint256 _epoch, ModelFeed _feed, uint128 _premium) private {
        vm.prank(pricer);
        _target.postPrice(_epoch, address(_feed), STRIKE, CEILING, _premium);
    }

    function _buy(IUnderwriterVault _target, uint256 _epoch, uint128 _units) private {
        ICoverMarket.Order[] memory orders = _single(_order(_target, _epoch, _units));
        vm.prank(agent);
        wallet.buyCover(orders);
    }

    function _order(IUnderwriterVault _target, uint256 _epoch, uint128 _units)
        private
        view
        returns (ICoverMarket.Order memory)
    {
        return ICoverMarket.Order(
            address(_target), address(firstFeed), _epoch, STRIKE, CEILING, _units, type(uint256).max
        );
    }

    function _single(ICoverMarket.Order memory _item) private pure returns (ICoverMarket.Order[] memory) {
        ICoverMarket.Order[] memory orders = new ICoverMarket.Order[](1);
        orders[0] = _item;
        return orders;
    }
}
