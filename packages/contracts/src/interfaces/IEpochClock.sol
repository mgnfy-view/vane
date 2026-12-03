// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IEpochClock {
    enum Phase {
        Funding,
        Sale,
        Cover,
        Settlement
    }

    function activeEpoch() external view returns (uint256 epoch, Phase phase);
}
