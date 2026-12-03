// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Ownable} from "@openzeppelin-contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin-contracts/access/Ownable2Step.sol";
import {SafeCast} from "@openzeppelin-contracts/utils/math/SafeCast.sol";

import {IPriceIndex} from "./interfaces/IPriceIndex.sol";

/// @notice Tracks a model's price in USDC base units per million output tokens.
/// @dev A price applies from its observation timestamp until the next observation.
contract ModelFeed is IPriceIndex, Ownable2Step {
    struct Observation {
        uint64 timestamp;
        uint192 price;
        uint256 cumulativePrice;
    }

    error InvalidReporter();
    error UnauthorizedReporter(address reporter);
    error InvalidPrice();
    error TimestampAlreadyReported(uint256 timestamp);
    error PriceChangeExceedsLimit(uint192 previousPrice, uint192 newPrice, uint32 maxChangeBps);
    error TimestampBeforeFirstObservation(uint256 timestamp);
    error FutureTimestamp(uint256 timestamp);
    error InvalidInterval(uint256 start, uint256 end);
    error InvalidSuccessor();
    error FeedRetired();

    event ReporterSet(address indexed reporter, bool authorized);
    event MaxChangeSet(uint32 maxChangeBps);
    event PriceReported(uint64 indexed timestamp, uint192 price, uint256 cumulativePrice);
    event Retired(address indexed successor);

    uint256 private constant BASIS_POINTS = 10_000;

    mapping(address reporter => bool authorized) public isReporter;
    uint32 public maxChangeBps;
    ModelFeed public successor;
    Observation[] public observations;

    constructor(address initialOwner, address initialReporter, uint192 initialPrice, uint32 initialMaxChangeBps)
        Ownable(initialOwner)
    {
        if (initialPrice == 0) revert InvalidPrice();

        _setReporter(initialReporter, true);
        _setMaxChange(initialMaxChangeBps);
        _recordObservation(SafeCast.toUint64(block.timestamp), initialPrice, 0);
    }

    function setReporter(address reporter, bool authorized) external onlyOwner {
        _setReporter(reporter, authorized);
    }

    /// @notice Sets the largest relative price change per observation, in basis points.
    function setMaxChangeBps(uint32 newMaxChangeBps) external onlyOwner {
        _setMaxChange(newMaxChangeBps);
    }

    /// @notice Freezes this feed and declares the successor that baskets may link to.
    function retire(ModelFeed next) external onlyOwner {
        if (!isActive()) revert FeedRetired();
        if (next == this || address(next).code.length == 0 || !next.isActive()) revert InvalidSuccessor();
        successor = next;
        emit Retired(address(next));
    }

    function isActive() public view returns (bool) {
        return address(successor) == address(0);
    }

    /// @notice Records a nonzero price effective at the current block timestamp.
    function reportPrice(uint192 newPrice) external {
        if (!isReporter[msg.sender]) revert UnauthorizedReporter(msg.sender);
        if (!isActive()) revert FeedRetired();
        if (newPrice == 0) revert InvalidPrice();

        Observation storage latest = observations[observations.length - 1];
        uint64 timestamp = SafeCast.toUint64(block.timestamp);
        if (timestamp <= latest.timestamp) revert TimestampAlreadyReported(timestamp);

        uint256 previousPrice = latest.price;
        uint256 change = newPrice > previousPrice ? newPrice - previousPrice : previousPrice - newPrice;
        uint32 limit = maxChangeBps;
        if (change * BASIS_POINTS > previousPrice * limit) {
            revert PriceChangeExceedsLimit(latest.price, newPrice, limit);
        }

        _recordObservation(timestamp, newPrice, _accrue(latest, timestamp));
    }

    function currentPrice() external view returns (uint256) {
        return observations[observations.length - 1].price;
    }

    function observationCount() external view returns (uint256) {
        return observations.length;
    }

    function priceAt(uint256 timestamp) external view returns (uint256) {
        return observations[_observationIndexAt(timestamp)].price;
    }

    function nextUpdateAfter(uint256 timestamp) external view returns (uint256) {
        if (timestamp < observations[0].timestamp) return observations[0].timestamp;
        uint256 next = _observationIndexAt(timestamp) + 1;
        return next < observations.length ? observations[next].timestamp : 0;
    }

    /// @notice Returns the price-time integral from the first observation to `timestamp`.
    function cumulativePriceAt(uint256 timestamp) public view returns (uint256) {
        uint256 index = _observationIndexAt(timestamp);
        return _accrue(observations[index], SafeCast.toUint64(timestamp));
    }

    /// @notice Returns the time-weighted price over [start, end), rounded down to a USDC base unit.
    function averagePrice(uint256 start, uint256 end) external view returns (uint256) {
        if (start >= end) revert InvalidInterval(start, end);

        return (cumulativePriceAt(end) - cumulativePriceAt(start)) / (end - start);
    }

    function _observationIndexAt(uint256 timestamp) private view returns (uint256 low) {
        // Projection is limited to elapsed time on the same clock used for observations.
        // forge-lint: disable-next-line(block-timestamp)
        if (timestamp > block.timestamp) revert FutureTimestamp(timestamp);
        if (timestamp < observations[0].timestamp) revert TimestampBeforeFirstObservation(timestamp);

        uint256 high = observations.length;
        while (high - low > 1) {
            uint256 mid = low + (high - low) / 2;
            if (observations[mid].timestamp <= timestamp) {
                low = mid;
            } else {
                high = mid;
            }
        }
    }

    function _setReporter(address reporter, bool authorized) private {
        if (reporter == address(0)) revert InvalidReporter();

        // ReporterSet records the authorization change below.
        // forge-lint: disable-next-line(missing-events-access-control)
        isReporter[reporter] = authorized;
        emit ReporterSet(reporter, authorized);
    }

    function _setMaxChange(uint32 newMaxChangeBps) private {
        maxChangeBps = newMaxChangeBps;
        emit MaxChangeSet(newMaxChangeBps);
    }

    function _recordObservation(uint64 timestamp, uint192 price, uint256 cumulative) private {
        observations.push(Observation(timestamp, price, cumulative));
        emit PriceReported(timestamp, price, cumulative);
    }

    function _accrue(Observation storage observation, uint64 timestamp) private view returns (uint256) {
        // Every prior interval and this interval together span at most uint64 seconds at uint192 prices.
        return observation.cumulativePrice + uint256(observation.price) * (timestamp - observation.timestamp);
    }
}
