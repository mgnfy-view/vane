// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { Ownable } from "@openzeppelin-contracts/access/Ownable.sol";
import { Ownable2Step } from "@openzeppelin-contracts/access/Ownable2Step.sol";
import { SafeCast } from "@openzeppelin-contracts/utils/math/SafeCast.sol";

import { IModelFeed } from "src/interfaces/IModelFeed.sol";

/// @title Model feed.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Records a model's price in USDC base units per million output tokens.
/// @dev Each price applies from its observation timestamp until the next observation.
contract ModelFeed is IModelFeed, Ownable2Step {
    // ==================== Constants ====================

    /// @notice Basis-point denominator.
    uint256 private constant BASIS_POINTS = 10_000;

    // ==================== Immutables ====================

    /// @notice Native Hedera USDC facade whose base units denominate the reported prices.
    address public immutable quoteToken;

    // ==================== State ====================

    /// @notice Authorization of each reporting account.
    mapping(address reporter => bool authorized) public isReporter;

    /// @notice Maximum relative movement allowed per price report.
    uint32 public maxChangeBps;

    /// @notice Time-ordered checkpoints including the starting price.
    Observation[] public observations;

    /// @notice Provider, API model ID, and public pricing reference fixed at deployment.
    Metadata public metadata;

    // ==================== Initialization ====================

    /// @notice Configure the feed and record its first observation.
    /// @dev The initial price must be positive and takes effect at deployment. Metadata is descriptive.
    /// @param _initialOwner Initial administrative owner.
    /// @param _initialReporter First authorized reporting account.
    /// @param _initialPrice Starting price in USDC base units per million output tokens.
    /// @param _initialMaxChangeBps Initial maximum relative report change, in basis points.
    /// @param _quoteToken Nonzero native USDC facade address for this network.
    /// @param _metadata Provider, API model ID, and public pricing reference. All three are required.
    constructor(
        address _initialOwner,
        address _initialReporter,
        uint192 _initialPrice,
        uint32 _initialMaxChangeBps,
        address _quoteToken,
        Metadata memory _metadata
    ) Ownable(_initialOwner) {
        if (_initialPrice == 0) revert ModelFeed__InvalidPrice();
        if (_quoteToken == address(0)) revert ModelFeed__InvalidQuoteToken();
        if (
            bytes(_metadata.provider).length == 0 || bytes(_metadata.modelId).length == 0
                || bytes(_metadata.pricingUrl).length == 0
        ) revert ModelFeed__InvalidMetadata();

        quoteToken = _quoteToken;
        metadata = _metadata;
        _setReporter(_initialReporter, true);
        _setMaxChange(_initialMaxChangeBps);
        _recordObservation(SafeCast.toUint64(block.timestamp), _initialPrice, 0);
    }

    // ==================== Configuration ====================

    /// @notice Grant or revoke reporting authority.
    /// @dev Only the owner can change reporter access.
    /// @param _reporter Account whose reporting authorization is recorded.
    /// @param _authorized Whether the account may publish reports.
    function setReporter(address _reporter, bool _authorized) external {
        _checkOwner();

        _setReporter(_reporter, _authorized);
    }

    /// @notice Set the largest relative price change per observation.
    /// @dev Only the owner can change this bound. A zero bound permits confirmations of the existing price.
    /// @param _newMaxChangeBps New maximum relative change, in basis points.
    function setMaxChangeBps(uint32 _newMaxChangeBps) external {
        _checkOwner();

        _setMaxChange(_newMaxChangeBps);
    }

    // ==================== User actions ====================

    /// @notice Record a nonzero price effective at the current block timestamp.
    /// @dev Only an authorized reporter can publish. Each distinct timestamp permits one bounded update.
    /// @param _newPrice Provider's USD price per million output tokens, expressed in USDC base units at 1 USDC per USD.
    function reportPrice(uint192 _newPrice) external {
        if (!isReporter[msg.sender]) revert ModelFeed__UnauthorizedReporter(msg.sender);
        if (_newPrice == 0) revert ModelFeed__InvalidPrice();

        Observation storage latest = observations[observations.length - 1];
        uint64 timestamp = SafeCast.toUint64(block.timestamp);
        if (timestamp <= latest.timestamp) revert ModelFeed__TimestampAlreadyReported(timestamp);

        uint256 previousPrice = latest.price;
        uint256 change = _newPrice > previousPrice ? _newPrice - previousPrice : previousPrice - _newPrice;
        uint32 limit = maxChangeBps;
        if (change * BASIS_POINTS > previousPrice * limit) {
            revert ModelFeed__PriceChangeExceedsLimit(latest.price, _newPrice, limit);
        }

        _recordObservation(timestamp, _newPrice, _accrue(latest, timestamp));
    }

    // ==================== Internal functions ====================

    /// @notice Find the observation effective at a timestamp by binary search.
    /// @param _timestamp Unix timestamp in seconds.
    /// @return Index of the most recent observation at or before the timestamp.
    function _observationIndexAt(uint256 _timestamp) private view returns (uint256) {
        uint256 low = 0;
        // Projection is limited to elapsed time on the same clock used for observations.
        // forge-lint: disable-next-line(block-timestamp)
        if (_timestamp > block.timestamp) revert ModelFeed__FutureTimestamp(_timestamp);
        if (_timestamp < observations[0].timestamp) revert ModelFeed__TimestampBeforeFirstObservation(_timestamp);

        uint256 high = observations.length;
        while (high - low > 1) {
            uint256 mid = low + (high - low) / 2;
            if (observations[mid].timestamp <= _timestamp) {
                low = mid;
            } else {
                high = mid;
            }
        }

        return low;
    }

    /// @notice Update the reporting authorization and emit the new status.
    /// @param _reporter Account whose reporting authorization is recorded.
    /// @param _authorized Whether the account may publish reports.
    function _setReporter(address _reporter, bool _authorized) private {
        if (_reporter == address(0)) revert ModelFeed__InvalidReporter();

        // ReporterSet records the authorization change below.
        // forge-lint: disable-next-line(missing-events-access-control)
        isReporter[_reporter] = _authorized;

        emit ReporterSet(_reporter, _authorized);
    }

    /// @notice Update the relative price-change bound and emit it.
    /// @param _newMaxChangeBps New maximum relative change, in basis points.
    function _setMaxChange(uint32 _newMaxChangeBps) private {
        maxChangeBps = _newMaxChangeBps;

        emit MaxChangeSet(_newMaxChangeBps);
    }

    /// @notice Append a checkpoint and emit its price-time integral.
    /// @param _timestamp Unix timestamp in seconds.
    /// @param _price Price in USDC base units per million output tokens.
    /// @param _cumulative Price-time integral through the checkpoint.
    function _recordObservation(uint64 _timestamp, uint192 _price, uint256 _cumulative) private {
        observations.push(Observation(_timestamp, _price, _cumulative));

        emit PriceReported(_timestamp, _price, _cumulative);
    }

    /// @notice Extend a checkpoint integral using its recorded price.
    /// @dev The total interval fits in uint64 seconds at uint192 prices.
    /// @param _observation Recorded price and integral at the start of the interval.
    /// @param _timestamp Unix timestamp in seconds.
    /// @return Integral up to the requested timestamp.
    function _accrue(Observation storage _observation, uint64 _timestamp) private view returns (uint256) {
        // Every prior interval and this interval together span at most uint64 seconds at uint192 prices.
        return _observation.cumulativePrice + uint256(_observation.price) * (_timestamp - _observation.timestamp);
    }

    // ==================== External views ====================

    /// @notice Read the latest reported price.
    /// @return Price in USDC base units per million output tokens.
    function currentPrice() external view returns (uint256) {
        return observations[observations.length - 1].price;
    }

    /// @notice Read the number of stored observations.
    /// @return Count, including the initial observation.
    function observationCount() external view returns (uint256) {
        return observations.length;
    }

    /// @notice Read the price effective at a historical timestamp.
    /// @dev The timestamp must be within recorded history and no later than the current block.
    /// @param _timestamp Unix timestamp in seconds.
    /// @return Price in USDC base units per million output tokens.
    function priceAt(uint256 _timestamp) external view returns (uint256) {
        return observations[_observationIndexAt(_timestamp)].price;
    }

    /// @notice Find the first observation strictly after a timestamp.
    /// @param _timestamp Unix timestamp in seconds.
    /// @return Observation timestamp, or zero if there is no later report.
    function nextUpdateAfter(uint256 _timestamp) external view returns (uint256) {
        if (_timestamp < observations[0].timestamp) return observations[0].timestamp;

        uint256 next = _observationIndexAt(_timestamp) + 1;

        return next < observations.length ? observations[next].timestamp : 0;
    }

    /// @notice Read the time-weighted price over the half-open interval.
    /// @dev Rounds down to a USDC base unit. Both endpoints must be usable historical timestamps.
    /// @param _start Inclusive interval start in Unix seconds.
    /// @param _end Exclusive interval end in Unix seconds.
    /// @return Time-weighted price per million output tokens.
    function averagePrice(uint256 _start, uint256 _end) external view returns (uint256) {
        if (_start >= _end) revert ModelFeed__InvalidInterval(_start, _end);

        return (cumulativePriceAt(_end) - cumulativePriceAt(_start)) / (_end - _start);
    }

    // ==================== Public views ====================

    /// @notice Read the price-time integral from the first observation to a timestamp.
    /// @dev The latest price carries forward through the current block.
    /// @param _timestamp Unix timestamp in seconds.
    /// @return Cumulative price multiplied by elapsed seconds.
    function cumulativePriceAt(uint256 _timestamp) public view returns (uint256) {
        uint256 index = _observationIndexAt(_timestamp);

        return _accrue(observations[index], SafeCast.toUint64(_timestamp));
    }
}
