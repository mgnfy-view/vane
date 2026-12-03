// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {Math} from "@openzeppelin-contracts/utils/math/Math.sol";
import {SafeCast} from "@openzeppelin-contracts/utils/math/SafeCast.sol";

import {IPriceIndex} from "./interfaces/IPriceIndex.sol";
import {ModelFeed} from "./ModelFeed.sol";

/// @notice Fixed-weight blend of model feeds with permissionless rollovers to declared successors.
contract BasketIndex is IPriceIndex {
    struct Link {
        ModelFeed feed;
        uint64 start;
        uint256 numerator;
        uint192 denominator;
        uint256 feedCumulativeAtStart;
        uint256 linkedCumulativeAtStart;
    }

    struct Component {
        uint16 weight;
        Link[] links;
    }

    error InvalidComponents();
    error InvalidInterval(uint256 start, uint256 end);
    error InvalidTimestamp(uint256 timestamp);
    error NoSuccessor();
    error RolloverAlreadyRecorded();
    error InvalidLinkPrice();

    event ComponentLinked(
        uint256 indexed component, address indexed feed, uint64 start, uint256 numerator, uint192 denominator
    );

    uint256 public constant MAX_COMPONENTS = 8;
    uint256 private constant BASIS_POINTS = 10_000;

    uint64 public immutable startTimestamp;
    Component[] private _components;

    constructor(ModelFeed[] memory feeds, uint16[] memory weights) {
        uint256 length = feeds.length;
        if (length == 0 || length > MAX_COMPONENTS || length != weights.length) revert InvalidComponents();

        uint64 start = SafeCast.toUint64(block.timestamp);
        startTimestamp = start;
        uint256 totalWeight = 0;
        for (uint256 i; i < length; ++i) {
            ModelFeed feed = feeds[i];
            if (weights[i] == 0 || address(feed).code.length == 0 || address(feed.successor()) != address(0)) {
                revert InvalidComponents();
            }
            for (uint256 j; j < i; ++j) {
                if (feeds[j] == feed) revert InvalidComponents();
            }

            totalWeight += weights[i];
            Component storage component = _components.push();
            component.weight = weights[i];
            _link(component, i, feed, start, 1, 1, 0);
        }
        if (totalWeight != BASIS_POINTS) revert InvalidComponents();
    }

    function componentCount() external view returns (uint256) {
        return _components.length;
    }

    function componentAt(uint256 index) external view returns (uint16 weight, ModelFeed feed, uint256 links) {
        Component storage component = _components[index];
        links = component.links.length;
        return (component.weight, component.links[links - 1].feed, links);
    }

    function linkAt(uint256 index, uint256 link) external view returns (Link memory) {
        return _components[index].links[link];
    }

    function isActive() external view returns (bool) {
        for (uint256 i; i < _components.length; ++i) {
            Component storage component = _components[i];
            if (!component.links[component.links.length - 1].feed.isActive()) return false;
        }
        return true;
    }

    /// @notice A retired component carries its final price up to the rollover timestamp.
    /// @dev The new leg starts at the old leg's normalized price and follows the successor's returns.
    function rollComponent(uint256 index) external {
        Component storage component = _components[index];
        Link storage latest = component.links[component.links.length - 1];
        ModelFeed next = latest.feed.successor();
        if (address(next) == address(0)) revert NoSuccessor();

        uint64 timestamp = SafeCast.toUint64(block.timestamp);
        if (timestamp <= latest.start) revert RolloverAlreadyRecorded();
        uint256 normalizedPrice = _priceAt(latest, timestamp);
        uint192 nextPrice = SafeCast.toUint192(next.currentPrice());
        if (normalizedPrice == 0 || nextPrice == 0) revert InvalidLinkPrice();
        _link(component, index, next, timestamp, normalizedPrice, nextPrice, _cumulativeAt(latest, timestamp));
    }

    function currentPrice() external view returns (uint256) {
        return priceAt(block.timestamp);
    }

    function priceAt(uint256 timestamp) public view returns (uint256 price) {
        _requireTimestamp(timestamp);
        uint256 remainder = 0;
        for (uint256 i; i < _components.length; ++i) {
            Component storage component = _components[i];
            uint256 value = _priceAt(component.links[_linkIndexAt(component, timestamp)], timestamp);
            price += Math.mulDiv(value, component.weight, BASIS_POINTS);
            remainder += mulmod(value, component.weight, BASIS_POINTS);
        }
        return price + remainder / BASIS_POINTS;
    }

    function nextUpdateAfter(uint256 timestamp) external view returns (uint256 next) {
        if (timestamp < startTimestamp) return startTimestamp;
        _requireTimestamp(timestamp);
        for (uint256 i; i < _components.length; ++i) {
            Component storage component = _components[i];
            uint256 linked = _linkIndexAt(component, timestamp);
            uint256 update = component.links[linked].feed.nextUpdateAfter(timestamp);
            if (linked + 1 < component.links.length) {
                uint256 rollover = component.links[linked + 1].start;
                if (update == 0 || rollover < update) update = rollover;
            }
            if (update != 0 && (next == 0 || update < next)) next = update;
        }
    }

    function averagePrice(uint256 start, uint256 end) external view returns (uint256 price) {
        // This uses the same chain clock as the underlying feeds.
        // forge-lint: disable-next-line(block-timestamp)
        if (start < startTimestamp || start >= end || end > block.timestamp) revert InvalidInterval(start, end);

        uint256 divisor = (end - start) * BASIS_POINTS;
        uint256 remainder = 0;
        for (uint256 i; i < _components.length; ++i) {
            Component storage component = _components[i];
            uint256 cumulative = _componentCumulativeAt(component, end) - _componentCumulativeAt(component, start);
            price += Math.mulDiv(cumulative, component.weight, divisor);
            remainder += mulmod(cumulative, component.weight, divisor);
        }
        return price + remainder / divisor;
    }

    function _link(
        Component storage component,
        uint256 index,
        ModelFeed feed,
        uint64 timestamp,
        uint256 numerator,
        uint192 denominator,
        uint256 cumulative
    ) private {
        component.links
            .push(Link(feed, timestamp, numerator, denominator, feed.cumulativePriceAt(timestamp), cumulative));
        emit ComponentLinked(index, address(feed), timestamp, numerator, denominator);
    }

    function _linkIndexAt(Component storage component, uint256 timestamp) private view returns (uint256 low) {
        uint256 high = component.links.length;
        while (high - low > 1) {
            uint256 mid = low + (high - low) / 2;
            if (component.links[mid].start <= timestamp) {
                low = mid;
            } else {
                high = mid;
            }
        }
    }

    function _componentCumulativeAt(Component storage component, uint256 timestamp) private view returns (uint256) {
        return _cumulativeAt(component.links[_linkIndexAt(component, timestamp)], timestamp);
    }

    function _cumulativeAt(Link storage link, uint256 timestamp) private view returns (uint256) {
        uint256 elapsed = link.feed.cumulativePriceAt(timestamp) - link.feedCumulativeAtStart;
        return link.linkedCumulativeAtStart + Math.mulDiv(elapsed, link.numerator, link.denominator);
    }

    function _priceAt(Link storage link, uint256 timestamp) private view returns (uint256) {
        return Math.mulDiv(link.feed.priceAt(timestamp), link.numerator, link.denominator);
    }

    function _requireTimestamp(uint256 timestamp) private view {
        // forge-lint: disable-next-line(block-timestamp)
        if (timestamp < startTimestamp || timestamp > block.timestamp) revert InvalidTimestamp(timestamp);
    }
}
