// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @title Cover epoch clock interface.
/// @author Sahil Gujrati (@mgnfy-view).
/// @notice The shared market clock used by every vault and policy wallet.
interface IEpochClock {
    /// @notice Mutually exclusive phases for capital movement, sales and settlement.
    enum Phase {
        // Before the first sale, when vaults can seed their capital.
        Funding,
        // Offers can be published and purchased.
        Sale,
        // The index accrues over the covered interval.
        Cover,
        // Payouts are processed and vaults can move unreserved capital.
        Settlement
    }

    // ==================== Views ====================

    function activeEpoch() external view returns (uint256, Phase);
}
