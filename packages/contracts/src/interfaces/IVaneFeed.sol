// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title Model feed interface.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice Records a model's price in USDC base units per million output tokens.
interface IVaneFeed {
    // ==================== Types ====================

    /// @notice Identity and public pricing reference set when a feed is deployed.
    struct Metadata {
        /// @notice Provider publishing the API price.
        string provider;
        /// @notice Model identifier used by the provider's API.
        string modelId;
        /// @notice Public page or dataset used as the pricing reference.
        string pricingUrl;
    }

    /// @notice A price and cumulative integral anchored at its effective time.
    struct Observation {
        /// @notice Block timestamp from which the price applies.
        uint64 timestamp;
        /// @notice Price in USDC base units per million output tokens.
        uint192 price;
        /// @notice Price-time integral through this timestamp.
        uint256 cumulativePrice;
    }

    // ==================== Events ====================

    /// @notice A reporter's authorization was set.
    /// @param _reporter Account whose reporting authorization is recorded.
    /// @param _authorized Whether the account may publish reports.
    event ReporterSet(address indexed _reporter, bool _authorized);
    /// @notice The owner updated the relative report bound.
    /// @param _maxChangeBps Maximum relative movement, in basis points.
    event MaxChangeSet(uint32 _maxChangeBps);
    /// @notice A price checkpoint was recorded.
    /// @param _timestamp Unix timestamp in seconds.
    /// @param _price Price in USDC base units per million output tokens.
    /// @param _cumulativePrice Price-time integral through the checkpoint.
    event PriceReported(uint64 indexed _timestamp, uint192 _price, uint256 _cumulativePrice);

    // ==================== Errors ====================

    /// @notice The reporter address is zero.
    error VaneFeed__InvalidReporter();
    /// @notice The caller lacks reporting authority.
    /// @param _reporter Account whose reporting authorization is recorded.
    error VaneFeed__UnauthorizedReporter(address _reporter);
    /// @notice A report or initial checkpoint supplied a zero price.
    error VaneFeed__InvalidPrice();
    /// @notice The quote token address is zero.
    error VaneFeed__InvalidQuoteToken();
    /// @notice A required metadata field is empty.
    error VaneFeed__InvalidMetadata();
    /// @notice The next observation timestamp is not strictly later than the last one.
    /// @param _timestamp Unix timestamp in seconds.
    error VaneFeed__TimestampAlreadyReported(uint256 _timestamp);
    /// @notice The price change exceeds the configured relative bound.
    /// @param _previousPrice Price in the preceding observation.
    /// @param _newPrice Proposed new price.
    /// @param _maxChangeBps Maximum relative movement, in basis points.
    error VaneFeed__PriceChangeExceedsLimit(uint192 _previousPrice, uint192 _newPrice, uint32 _maxChangeBps);
    /// @notice The requested timestamp predates the feed's initial observation.
    /// @param _timestamp Unix timestamp in seconds.
    error VaneFeed__TimestampBeforeFirstObservation(uint256 _timestamp);
    /// @notice The requested timestamp is in the future.
    /// @param _timestamp Unix timestamp in seconds.
    error VaneFeed__FutureTimestamp(uint256 _timestamp);
    /// @notice The requested averaging interval is empty, reversed, or outside observable history.
    /// @param _start Inclusive interval start in Unix seconds.
    /// @param _end Exclusive interval end in Unix seconds.
    error VaneFeed__InvalidInterval(uint256 _start, uint256 _end);

    // ==================== Configuration ====================

    function setReporter(address _reporter, bool _authorized) external;
    function setMaxChangeBps(uint32 _newMaxChangeBps) external;

    // ==================== User actions ====================

    function reportPrice(uint192 _newPrice) external;

    // ==================== Views ====================

    function quoteToken() external view returns (address);
    function currentPrice() external view returns (uint256);
    function priceAt(uint256 _timestamp) external view returns (uint256);
    function nextUpdateAfter(uint256 _timestamp) external view returns (uint256);
    function averagePrice(uint256 _start, uint256 _end) external view returns (uint256);
    function metadata() external view returns (string memory, string memory, string memory);
    function observationCount() external view returns (uint256);
    function cumulativePriceAt(uint256 _timestamp) external view returns (uint256);
    function isReporter(address _reporter) external view returns (bool);
    function maxChangeBps() external view returns (uint32);
    function observations(uint256 _index) external view returns (uint64, uint192, uint256);
}
