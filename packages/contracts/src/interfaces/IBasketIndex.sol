// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { IModelFeed } from "src/interfaces/IModelFeed.sol";
import { IPriceIndex } from "src/interfaces/IPriceIndex.sol";

/// @title Basket index interface.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Blends fixed-weight model feeds and links retired components to declared successors.
interface IBasketIndex is IPriceIndex {
    // ==================== Types ====================

    /// @notice One model feed and its normalization anchors for a basket component.
    struct Link {
        /// @notice Feed contributing to this link.
        IModelFeed feed;
        /// @notice Timestamp when the link becomes effective.
        uint64 start;
        /// @notice Normalized component price used to scale the successor.
        uint256 numerator;
        /// @notice Raw successor price at linking.
        uint192 denominator;
        /// @notice Raw feed integral at the start of this link.
        uint256 feedCumulativeAtStart;
        /// @notice Normalized component integral at the start of this link.
        uint256 linkedCumulativeAtStart;
    }

    // ==================== Events ====================

    /// @notice A component was initialized or linked to a successor.
    /// @param _component Basket component.
    /// @param _feed Underlying model feed.
    /// @param _start Inclusive interval or link start in Unix seconds.
    /// @param _numerator Scale numerator for the linked price.
    /// @param _denominator Scale denominator for the linked price.
    event ComponentLinked(
        uint256 indexed _component, address indexed _feed, uint64 _start, uint256 _numerator, uint192 _denominator
    );

    // ==================== Errors ====================

    /// @notice The basket's feeds or weights do not satisfy its composition rules.
    error BasketIndex__InvalidComponents();

    /// @notice The requested averaging interval is empty, reversed, or outside observable history.
    /// @param _start Inclusive interval or link start in Unix seconds.
    /// @param _end Exclusive interval end in Unix seconds.
    error BasketIndex__InvalidInterval(uint256 _start, uint256 _end);

    /// @notice The timestamp falls outside the basket's observable history.
    /// @param _timestamp Unix timestamp in seconds.
    error BasketIndex__InvalidTimestamp(uint256 _timestamp);

    /// @notice The component's current feed has no declared successor.
    error BasketIndex__NoSuccessor();

    /// @notice This timestamp cannot add a later link to the component.
    error BasketIndex__RolloverAlreadyRecorded();

    /// @notice The current component price or successor price cannot anchor a rollover.
    error BasketIndex__InvalidLinkPrice();

    // ==================== User actions ====================

    function rollComponent(uint256 _index) external;

    // ==================== Views ====================

    function componentCount() external view returns (uint256);
    function componentAt(uint256 _index) external view returns (uint16, IModelFeed, uint256);
    function linkAt(uint256 _index, uint256 _link) external view returns (Link memory);
    function MAX_COMPONENTS() external view returns (uint256);
    function startTimestamp() external view returns (uint64);
}
