// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { Ownable } from "@openzeppelin-contracts/access/Ownable.sol";
import { Test } from "forge-std/src/Test.sol";

import { IModelFeed } from "src/interfaces/IModelFeed.sol";

import { ModelFeed } from "src/ModelFeed.sol";

contract ModelFeedTest is Test {
    uint64 private constant START = 1_000_000;
    uint192 private constant INITIAL_PRICE = 2_000_000;
    uint32 private constant CHANGE_LIMIT = 5_000;

    address private owner = makeAddr("owner");
    address private reporter = makeAddr("reporter");
    address private usdc = makeAddr("usdc");
    ModelFeed private feed;
    IModelFeed.Metadata private configuredMetadata =
        IModelFeed.Metadata("Example Provider", "example-model", "https://example.com/api/pricing");

    function setUp() public {
        vm.warp(START);
        feed = new ModelFeed(owner, reporter, INITIAL_PRICE, CHANGE_LIMIT, usdc, configuredMetadata);
    }

    function testInitialObservation() public view {
        assertEq(feed.currentPrice(), INITIAL_PRICE);
        assertEq(feed.observationCount(), 1);
        assertEq(feed.cumulativePriceAt(START), 0);
    }

    function testReadConfiguredMetadataAndQuoteToken() public view {
        assertEq(feed.quoteToken(), usdc);
        (string memory provider, string memory modelId, string memory pricingUrl) = feed.metadata();
        assertEq(provider, configuredMetadata.provider);
        assertEq(modelId, configuredMetadata.modelId);
        assertEq(pricingUrl, configuredMetadata.pricingUrl);
    }

    function testRejectsZeroQuoteToken() public {
        vm.expectRevert(IModelFeed.ModelFeed__InvalidQuoteToken.selector);
        new ModelFeed(owner, reporter, INITIAL_PRICE, CHANGE_LIMIT, address(0), configuredMetadata);
    }

    function testRejectsEmptyMetadataFields() public {
        IModelFeed.Metadata memory incomplete = configuredMetadata;
        delete incomplete.provider;
        vm.expectRevert(IModelFeed.ModelFeed__InvalidMetadata.selector);
        new ModelFeed(owner, reporter, INITIAL_PRICE, CHANGE_LIMIT, usdc, incomplete);

        incomplete = configuredMetadata;
        delete incomplete.modelId;
        vm.expectRevert(IModelFeed.ModelFeed__InvalidMetadata.selector);
        new ModelFeed(owner, reporter, INITIAL_PRICE, CHANGE_LIMIT, usdc, incomplete);

        incomplete = configuredMetadata;
        delete incomplete.pricingUrl;
        vm.expectRevert(IModelFeed.ModelFeed__InvalidMetadata.selector);
        new ModelFeed(owner, reporter, INITIAL_PRICE, CHANGE_LIMIT, usdc, incomplete);
    }

    function testReportsEmitEffectivePriceAndCumulative() public {
        vm.warp(START + 10);
        vm.expectEmit(true, false, false, true, address(feed));
        emit IModelFeed.PriceReported(START + 10, 3_000_000, INITIAL_PRICE * 10);

        vm.prank(reporter);
        feed.reportPrice(3_000_000);

        (uint64 timestamp, uint192 price, uint256 cumulative) = feed.observations(1);
        assertEq(timestamp, START + 10);
        assertEq(price, 3_000_000);
        assertEq(cumulative, INITIAL_PRICE * 10);
    }

    function testOnlyAuthorizedReportersCanReport() public {
        vm.warp(START + 1);
        vm.expectRevert(abi.encodeWithSelector(IModelFeed.ModelFeed__UnauthorizedReporter.selector, owner));
        vm.prank(owner);
        feed.reportPrice(INITIAL_PRICE);
    }

    function testOwnerCanAddAndRevokeReporters() public {
        address nextReporter = makeAddr("next reporter");
        vm.startPrank(owner);
        vm.expectEmit(true, false, false, true, address(feed));
        emit IModelFeed.ReporterSet(nextReporter, true);
        feed.setReporter(nextReporter, true);
        vm.expectEmit(true, false, false, true, address(feed));
        emit IModelFeed.ReporterSet(reporter, false);
        feed.setReporter(reporter, false);
        vm.stopPrank();

        vm.warp(START + 1);
        vm.expectRevert(abi.encodeWithSelector(IModelFeed.ModelFeed__UnauthorizedReporter.selector, reporter));
        vm.prank(reporter);
        feed.reportPrice(INITIAL_PRICE);

        vm.prank(nextReporter);
        feed.reportPrice(2_500_000);
        assertEq(feed.currentPrice(), 2_500_000);
    }

    function testReporterCannotGrantAccessOrRaiseLimit() public {
        bytes memory errorData = abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, reporter);
        vm.startPrank(reporter);
        vm.expectRevert(errorData);
        feed.setReporter(address(this), true);
        vm.expectRevert(errorData);
        feed.setMaxChangeBps(10_000);
        vm.stopPrank();
    }

    function testOwnerCanChangeBoundForNextReport() public {
        vm.prank(owner);
        feed.setMaxChangeBps(10_000);

        _report(START + 1, 4_000_000);
        assertEq(feed.currentPrice(), 4_000_000);
    }

    function testPriceChangeBoundIncludesExactUpAndDownLimits() public {
        _report(START + 1, 3_000_000);
        _report(START + 2, 1_500_000);
        assertEq(feed.currentPrice(), 1_500_000);
    }

    function testRejectsUpwardChangeAboveBound() public {
        vm.warp(START + 1);
        vm.expectRevert(
            abi.encodeWithSelector(
                IModelFeed.ModelFeed__PriceChangeExceedsLimit.selector, INITIAL_PRICE, 3_000_001, CHANGE_LIMIT
            )
        );
        vm.prank(reporter);
        feed.reportPrice(3_000_001);
        assertEq(feed.observationCount(), 1);
    }

    function testRejectsDownwardChangeAboveBound() public {
        vm.warp(START + 1);
        vm.expectRevert(
            abi.encodeWithSelector(
                IModelFeed.ModelFeed__PriceChangeExceedsLimit.selector, INITIAL_PRICE, 999_999, CHANGE_LIMIT
            )
        );
        vm.prank(reporter);
        feed.reportPrice(999_999);
        assertEq(feed.observationCount(), 1);
    }

    function testRejectsSecondReportAtSameTimestamp() public {
        _report(START + 1, 3_000_000);
        vm.expectRevert(abi.encodeWithSelector(IModelFeed.ModelFeed__TimestampAlreadyReported.selector, START + 1));
        vm.prank(reporter);
        feed.reportPrice(4_500_000);
    }

    function testRejectsZeroPrice() public {
        vm.expectRevert(IModelFeed.ModelFeed__InvalidPrice.selector);
        new ModelFeed(owner, reporter, 0, CHANGE_LIMIT, usdc, configuredMetadata);

        vm.warp(START + 1);
        vm.expectRevert(IModelFeed.ModelFeed__InvalidPrice.selector);
        vm.prank(reporter);
        feed.reportPrice(0);
    }

    function testRejectsZeroReporter() public {
        vm.expectRevert(IModelFeed.ModelFeed__InvalidReporter.selector);
        new ModelFeed(owner, address(0), INITIAL_PRICE, CHANGE_LIMIT, usdc, configuredMetadata);

        vm.expectRevert(IModelFeed.ModelFeed__InvalidReporter.selector);
        vm.prank(owner);
        feed.setReporter(address(0), true);
    }

    function testAverageAcrossObservationsAndAfterLastReport() public {
        _report(START + 10, 3_000_000);
        _report(START + 20, 2_500_000);
        vm.warp(START + 30);

        assertEq(feed.cumulativePriceAt(START + 10), 20_000_000);
        assertEq(feed.cumulativePriceAt(START + 15), 35_000_000);
        assertEq(feed.averagePrice(START + 5, START + 25), 2_625_000);
        assertEq(feed.averagePrice(START + 20, START + 30), 2_500_000);
    }

    function testLaterReportsPreserveClosedAverages() public {
        _report(START + 10, 3_000_000);
        vm.warp(START + 20);
        uint256 closedAverage = feed.averagePrice(START + 5, START + 20);

        _report(START + 20, 2_000_000);
        _report(START + 30, 2_500_000);

        assertEq(closedAverage, 2_666_666);
        assertEq(feed.averagePrice(START + 5, START + 20), closedAverage);
    }

    function testRejectsInvalidIntervalsAndQueriesOutsideHistory() public {
        vm.expectRevert(abi.encodeWithSelector(IModelFeed.ModelFeed__InvalidInterval.selector, START, START));
        feed.averagePrice(START, START);
        vm.expectRevert(abi.encodeWithSelector(IModelFeed.ModelFeed__InvalidInterval.selector, START, START - 1));
        feed.averagePrice(START, START - 1);
        vm.expectRevert(
            abi.encodeWithSelector(IModelFeed.ModelFeed__TimestampBeforeFirstObservation.selector, START - 1)
        );
        feed.averagePrice(START - 1, START);
        vm.expectRevert(abi.encodeWithSelector(IModelFeed.ModelFeed__FutureTimestamp.selector, START + 1));
        feed.averagePrice(START, START + 1);
    }

    function testFuzzAverageMatchesElapsedTime(uint64 _beforeReport, uint64 _afterReport, uint192 _price) public {
        _beforeReport = uint64(bound(_beforeReport, 1, 365 days));
        _afterReport = uint64(bound(_afterReport, 1, 365 days));
        _price = uint192(bound(_price, 1_000_000, 3_000_000));

        _report(START + _beforeReport, _price);
        uint64 end = START + _beforeReport + _afterReport;
        vm.warp(end);

        uint256 cumulative = uint256(INITIAL_PRICE) * _beforeReport + uint256(_price) * _afterReport;
        assertEq(feed.cumulativePriceAt(end), cumulative);
        assertEq(feed.averagePrice(START, end), cumulative / (_beforeReport + _afterReport));
    }

    function _report(uint64 _timestamp, uint192 _price) private {
        vm.warp(_timestamp);
        vm.prank(reporter);
        feed.reportPrice(_price);
    }
}
