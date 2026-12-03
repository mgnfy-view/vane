// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import {IERC20} from "@openzeppelin-contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin-contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin-contracts/utils/ReentrancyGuard.sol";

import {CoverMarket} from "./CoverMarket.sol";
import {Hedera} from "./interfaces/IHedera.sol";

/// @notice A USDC wallet that grants an agent authority to buy cover within owner-defined limits.
contract PolicyWallet is ReentrancyGuard {
    using SafeERC20 for IERC20;

    struct Limits {
        uint128 epochPremiumBudget;
        uint128 declaredUsage;
        uint128 maxPremiumPerCall;
        uint128 approvalThreshold;
    }

    struct Usage {
        uint256 premium;
        uint256 units;
    }

    error Unauthorized();
    error InvalidInitialization();
    error EmptyBatch();
    error EpochMismatch();
    error BudgetExceeded();
    error UsageExceeded();
    error PurchaseLimitExceeded();
    error OwnerApprovalRequired();

    event WalletInitialized(address indexed owner, address indexed agent);
    event AgentSet(address indexed agent);
    event LimitsSet(Limits limits);
    event CoverBought(uint256 indexed epoch, uint256 premium, uint256 units);
    event Withdrawn(uint256 amount);

    CoverMarket public immutable market;
    IERC20 public immutable usdc;
    address public immutable factory;

    address public owner;
    address public agent;
    Limits public limits;
    mapping(uint256 epoch => Usage usage) public usageByEpoch;

    constructor(CoverMarket coverMarket) {
        market = coverMarket;
        usdc = coverMarket.usdc();
        factory = msg.sender;
        owner = address(1); // Lock the implementation. A new clone starts with empty storage.
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert Unauthorized();
        _;
    }

    function initialize(address walletOwner, address initialAgent, Limits calldata initialLimits) external {
        if (msg.sender != factory || owner != address(0) || walletOwner == address(0)) {
            revert InvalidInitialization();
        }

        owner = walletOwner;
        _setAgent(initialAgent);
        _setLimits(initialLimits);
        emit WalletInitialized(walletOwner, initialAgent);
        Hedera.associate(address(usdc));
    }

    /// @notice The zero address disables agent purchases.
    function setAgent(address newAgent) external onlyOwner {
        _setAgent(newAgent);
    }

    function setLimits(Limits calldata newLimits) external onlyOwner {
        _setLimits(newLimits);
    }

    function withdraw(uint256 amount) external nonReentrant onlyOwner {
        usdc.safeTransfer(owner, amount);
        emit Withdrawn(amount);
    }

    /// @notice The owner submits any purchase that exceeds the agent approval threshold.
    /// @dev Both callers are subject to the same epoch budget, usage cap and per-call premium limit.
    function buyCover(CoverMarket.Order[] calldata orders)
        external
        nonReentrant
        returns (uint256[] memory positionIds)
    {
        if (msg.sender != owner && msg.sender != agent) revert Unauthorized();
        if (orders.length == 0) revert EmptyBatch();

        uint256 epoch = orders[0].epoch;
        uint256 premium = 0;
        uint256 units = 0;
        for (uint256 i; i < orders.length; ++i) {
            CoverMarket.Order calldata order = orders[i];
            if (order.epoch != epoch) revert EpochMismatch();
            (uint256 price,) = market.quote(order);
            if (price > order.maxPremium) revert CoverMarket.PremiumLimitExceeded(price, order.maxPremium);

            premium += price;
            units += order.units;
        }

        Usage storage spent = usageByEpoch[epoch];
        if (spent.premium + premium > limits.epochPremiumBudget) revert BudgetExceeded();
        if (spent.units + units > uint256(limits.declaredUsage) * 120 / 100) revert UsageExceeded();
        if (premium > limits.maxPremiumPerCall) revert PurchaseLimitExceeded();
        if (msg.sender != owner && premium > limits.approvalThreshold) revert OwnerApprovalRequired();

        spent.premium += premium;
        spent.units += units;
        emit CoverBought(epoch, premium, units);

        usdc.forceApprove(address(market), premium);
        positionIds = market.buyCover(orders);
        usdc.forceApprove(address(market), 0);
    }

    function _setAgent(address newAgent) private {
        agent = newAgent;
        emit AgentSet(newAgent);
    }

    function _setLimits(Limits calldata newLimits) private {
        limits = newLimits;
        emit LimitsSet(newLimits);
    }
}
