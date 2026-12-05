// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import { Vm } from "forge-std/Vm.sol";
import { Hsc } from "hedera-forking/contracts/Hsc.sol";
import { HTS_ADDRESS } from "hedera-forking/contracts/HtsSystemContract.sol";
import { HtsSystemContractJson } from "hedera-forking/contracts/HtsSystemContractJson.sol";
import { MirrorNode } from "hedera-forking/contracts/MirrorNode.sol";

/// @notice Install the local HTS emulator for Foundry tests and deployment scripts.
library HtsFork {
    /// @notice Set up HTS and adapt a relay's delegated token facade for local execution.
    /// @param _vm Foundry cheatcodes for this local execution.
    /// @param _token Native token facade used by the protocol.
    function setUp(Vm _vm, address _token) internal {
        // Load the provider from its artifact to keep its bytecode out of the deployment script.
        MirrorNode mirrorNode = MirrorNode(_vm.deployCode("MirrorNodeFFI.sol:MirrorNodeFFI"));
        Hsc.htsSetup(mirrorNode);

        // The emulator expects HIP-719 proxy calldata. Hashio may return an EIP-7702 designation instead.
        if (keccak256(_token.code) == keccak256(abi.encodePacked(hex"ef0100", HTS_ADDRESS))) {
            _vm.etch(HTS_ADDRESS, _vm.getDeployedCode("HtsFork.sol:ForkHts"));
            ForkHts(HTS_ADDRESS).installHip719Proxy(_token);
        }
    }
}

/// @notice Expose the emulator's proxy installer to Foundry.
contract ForkHts is HtsSystemContractJson {
    /// @notice Replace the token facade with the emulator's HIP-719 proxy on the local EVM.
    /// @param _token Native token facade to replace in the fork.
    function installHip719Proxy(address _token) external {
        deployHIP719Proxy(_token);
    }
}
