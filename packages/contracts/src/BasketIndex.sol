// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { Math } from "@openzeppelin-contracts/utils/math/Math.sol";
import { SafeCast } from "@openzeppelin-contracts/utils/math/SafeCast.sol";

import { IBasketIndex } from "src/interfaces/IBasketIndex.sol";
import { IModelFeed } from "src/interfaces/IModelFeed.sol";

/// @title Basket index.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Blends fixed-weight model feeds and links retired components to declared successors.
/// @dev Historical averages integrate each linked component over the requested interval before applying weights.
contract BasketIndex is IBasketIndex {
    // ==================== Types ====================

    /// @notice Fixed weight and time-ordered links for one basket component.
    struct Component {
        /// @notice Contribution in basis points.
        uint16 weight;
        /// @notice Successive feeds and normalization anchors.
        Link[] links;
    }

    // ==================== Constants ====================

    /// @notice Maximum number of components evaluated in a basket.
    uint256 public constant MAX_COMPONENTS = 8;

    /// @notice Basis-point denominator.
    uint256 private constant BASIS_POINTS = 10_000;

    // ==================== Immutables ====================

    /// @notice First timestamp observable through this basket.
    uint64 public immutable startTimestamp;

    // ==================== State ====================

    /// @notice Components in constructor order.
    Component[] private _components;

    // ==================== Initialization ====================

    /// @notice Set the fixed weights and initial model feeds.
    /// @dev Feeds must be distinct and active, and positive weights must total 10,000 basis points.
    /// @param _feeds Initial feeds in component order.
    /// @param _weights Positive component weights in basis points.
    constructor(IModelFeed[] memory _feeds, uint16[] memory _weights) {
        uint256 length = _feeds.length;
        if (length == 0 || length > MAX_COMPONENTS || length != _weights.length) {
            revert BasketIndex__InvalidComponents();
        }

        uint64 start = SafeCast.toUint64(block.timestamp);
        startTimestamp = start;
        uint256 totalWeight = 0;
        for (uint256 i; i < length; ++i) {
            IModelFeed feed = _feeds[i];
            if (_weights[i] == 0 || address(feed).code.length == 0 || address(feed.successor()) != address(0)) {
                revert BasketIndex__InvalidComponents();
            }
            for (uint256 j; j < i; ++j) {
                if (_feeds[j] == feed) revert BasketIndex__InvalidComponents();
            }

            totalWeight += _weights[i];
            Component storage component = _components.push();
            component.weight = _weights[i];
            _recordLink(component, i, feed, start, 1, 1, 0);
        }
        if (totalWeight != BASIS_POINTS) revert BasketIndex__InvalidComponents();
    }

    // ==================== User actions ====================

    /// @notice Link a retired component to its declared successor.
    /// @dev Anyone may roll the component. The successor starts at the old normalized price and follows its own returns.
    /// @param _index Zero-based basket component index.
    function rollComponent(uint256 _index) external {
        Component storage component = _components[_index];
        Link storage latest = component.links[component.links.length - 1];
        IModelFeed next = latest.feed.successor();
        if (address(next) == address(0)) revert BasketIndex__NoSuccessor();

        uint64 timestamp = SafeCast.toUint64(block.timestamp);
        if (timestamp <= latest.start) revert BasketIndex__RolloverAlreadyRecorded();
        uint256 normalizedPrice = _priceAt(latest, timestamp);
        uint192 nextPrice = SafeCast.toUint192(next.currentPrice());
        if (normalizedPrice == 0 || nextPrice == 0) revert BasketIndex__InvalidLinkPrice();
        _recordLink(component, _index, next, timestamp, normalizedPrice, nextPrice, _cumulativeAt(latest, timestamp));
    }

    // ==================== Internal functions ====================

    /// @notice Record the normalized scale and starting integrals for a component.
    /// @param _component Basket component.
    /// @param _index Zero-based basket component index.
    /// @param _feed Underlying model feed.
    /// @param _timestamp Unix timestamp in seconds.
    /// @param _numerator Scale numerator for the linked price.
    /// @param _denominator Scale denominator for the linked price.
    /// @param _cumulative Price-time integral through the checkpoint.
    function _recordLink(
        Component storage _component,
        uint256 _index,
        IModelFeed _feed,
        uint64 _timestamp,
        uint256 _numerator,
        uint192 _denominator,
        uint256 _cumulative
    ) private {
        _component.links
            .push(Link(_feed, _timestamp, _numerator, _denominator, _feed.cumulativePriceAt(_timestamp), _cumulative));
        emit ComponentLinked(_index, address(_feed), _timestamp, _numerator, _denominator);
    }

    /// @notice Find the link effective at a timestamp by binary search.
    /// @param _component Basket component.
    /// @param _timestamp Unix timestamp in seconds.
    /// @return Index of the link at the timestamp.
    function _linkIndexAt(Component storage _component, uint256 _timestamp) private view returns (uint256) {
        uint256 low = 0;

        uint256 high = _component.links.length;
        while (high - low > 1) {
            uint256 mid = low + (high - low) / 2;
            if (_component.links[mid].start <= _timestamp) {
                low = mid;
            } else {
                high = mid;
            }
        }
        return low;
    }

    /// @notice Resolve and integrate the applicable component link.
    /// @param _component Basket component.
    /// @param _timestamp Unix timestamp in seconds.
    /// @return Normalized component integral through the timestamp.
    function _componentCumulativeAt(Component storage _component, uint256 _timestamp) private view returns (uint256) {
        return _cumulativeAt(_component.links[_linkIndexAt(_component, _timestamp)], _timestamp);
    }

    /// @notice Extend the linked cumulative integral from its rollover anchor.
    /// @param _link Historical component link.
    /// @param _timestamp Unix timestamp in seconds.
    /// @return Normalized cumulative price through the timestamp.
    function _cumulativeAt(Link storage _link, uint256 _timestamp) private view returns (uint256) {
        uint256 elapsed = _link.feed.cumulativePriceAt(_timestamp) - _link.feedCumulativeAtStart;
        return _link.linkedCumulativeAtStart + Math.mulDiv(elapsed, _link.numerator, _link.denominator);
    }

    /// @notice Scale the component's raw feed price by its link ratio.
    /// @param _link Historical component link.
    /// @param _timestamp Unix timestamp in seconds.
    /// @return Normalized component price, rounded down.
    function _priceAt(Link storage _link, uint256 _timestamp) private view returns (uint256) {
        return Math.mulDiv(_link.feed.priceAt(_timestamp), _link.numerator, _link.denominator);
    }

    /// @notice Reject timestamps outside the basket's observable history.
    /// @param _timestamp Unix timestamp in seconds.
    function _requireTimestamp(uint256 _timestamp) private view {
        // forge-lint: disable-next-line(block-timestamp)
        if (_timestamp < startTimestamp || _timestamp > block.timestamp) {
            revert BasketIndex__InvalidTimestamp(_timestamp);
        }
    }

    // ==================== External views ====================

    /// @notice Read the number of fixed-weight components.
    /// @return Number of components.
    function componentCount() external view returns (uint256) {
        return _components.length;
    }

    /// @notice Read a component's weight and current model feed.
    /// @param _index Zero-based basket component index.
    /// @return Component weight in basis points.
    /// @return Current model feed.
    /// @return Number of historical links for the component.
    function componentAt(uint256 _index) external view returns (uint16, IModelFeed, uint256) {
        Component storage component = _components[_index];
        uint256 links = component.links.length;
        return (component.weight, component.links[links - 1].feed, links);
    }

    /// @notice Read the recorded scale and boundaries of a historical link.
    /// @param _index Zero-based basket component index.
    /// @param _link Historical component link.
    /// @return Link and its integral anchors.
    function linkAt(uint256 _index, uint256 _link) external view returns (Link memory) {
        return _components[_index].links[_link];
    }

    /// @notice Check whether all current component feeds are active.
    /// @dev A retired component must be linked before the basket can back new sales.
    /// @return Whether the basket can back new sales.
    function isActive() external view returns (bool) {
        for (uint256 i; i < _components.length; ++i) {
            Component storage component = _components[i];
            if (!component.links[component.links.length - 1].feed.isActive()) return false;
        }
        return true;
    }

    /// @notice Read the basket price on the current block's clock.
    /// @return Weighted current price, rounded down.
    function currentPrice() external view returns (uint256) {
        return priceAt(block.timestamp);
    }

    /// @notice Find the earliest subsequent feed observation or rollover.
    /// @param _timestamp Unix timestamp in seconds.
    /// @return Update timestamp, or zero when there are no later updates.
    function nextUpdateAfter(uint256 _timestamp) external view returns (uint256) {
        uint256 next = 0;

        if (_timestamp < startTimestamp) return startTimestamp;
        _requireTimestamp(_timestamp);
        for (uint256 i; i < _components.length; ++i) {
            Component storage component = _components[i];
            uint256 linked = _linkIndexAt(component, _timestamp);
            uint256 update = component.links[linked].feed.nextUpdateAfter(_timestamp);
            if (linked + 1 < component.links.length) {
                uint256 rollover = component.links[linked + 1].start;
                if (update == 0 || rollover < update) update = rollover;
            }
            if (update != 0 && (next == 0 || update < next)) next = update;
        }
        return next;
    }

    /// @notice Read the time-weighted basket price over the half-open interval.
    /// @dev Leg integrals are weighted over the same interval before the result is rounded down.
    /// @param _start Inclusive interval or link start in Unix seconds.
    /// @param _end Exclusive interval end in Unix seconds.
    /// @return Time-weighted basket price per million output tokens.
    function averagePrice(uint256 _start, uint256 _end) external view returns (uint256) {
        uint256 price = 0;

        // This uses the same chain clock as the underlying feeds.
        // forge-lint: disable-next-line(block-timestamp)
        if (_start < startTimestamp || _start >= _end || _end > block.timestamp) {
            revert BasketIndex__InvalidInterval(_start, _end);
        }

        uint256 divisor = (_end - _start) * BASIS_POINTS;
        uint256 remainder = 0;
        for (uint256 i; i < _components.length; ++i) {
            Component storage component = _components[i];
            uint256 cumulative = _componentCumulativeAt(component, _end) - _componentCumulativeAt(component, _start);
            price += Math.mulDiv(cumulative, component.weight, divisor);
            remainder += mulmod(cumulative, component.weight, divisor);
        }
        return price + remainder / divisor;
    }

    // ==================== Public views ====================

    /// @notice Read the weighted basket price at a timestamp.
    /// @dev Accumulates the component remainders before rounding down.
    /// @param _timestamp Unix timestamp in seconds.
    /// @return Basket price in USDC base units per million output tokens.
    function priceAt(uint256 _timestamp) public view returns (uint256) {
        uint256 price = 0;

        _requireTimestamp(_timestamp);
        uint256 remainder = 0;
        for (uint256 i; i < _components.length; ++i) {
            Component storage component = _components[i];
            uint256 value = _priceAt(component.links[_linkIndexAt(component, _timestamp)], _timestamp);
            price += Math.mulDiv(value, component.weight, BASIS_POINTS);
            remainder += mulmod(value, component.weight, BASIS_POINTS);
        }
        return price + remainder / BASIS_POINTS;
    }
}
