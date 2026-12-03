// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface ITokenService {
    function associateToken(address account, address token) external returns (int64 responseCode);
}

interface IScheduleService {
    function hasScheduleCapacity(uint256 expirySecond, uint256 gasLimit) external view returns (bool);

    function scheduleCall(address target, uint256 expirySecond, uint256 gasLimit, uint64 value, bytes calldata data)
        external
        returns (int64 responseCode, address scheduleAddress);
}

library Hedera {
    error TokenAssociationFailed(int64 responseCode);

    address internal constant TOKEN_SERVICE = address(0x167);
    address internal constant SCHEDULE_SERVICE = address(0x16b);
    int64 internal constant SUCCESS = 22;
    int64 internal constant TOKEN_ALREADY_ASSOCIATED = 194;

    function associate(address token) internal {
        int64 code = ITokenService(TOKEN_SERVICE).associateToken(address(this), token);
        if (code != SUCCESS && code != TOKEN_ALREADY_ASSOCIATED) revert TokenAssociationFailed(code);
    }

    function schedule(address target, uint256 expirySecond, uint256 gasLimit, bytes memory data)
        internal
        returns (int64 code, address scheduleAddress)
    {
        (bool ok, bytes memory result) = SCHEDULE_SERVICE.call(
            abi.encodeCall(IScheduleService.scheduleCall, (target, expirySecond, gasLimit, 0, data))
        );
        if (!ok || result.length != 64) return (0, address(0));
        return abi.decode(result, (int64, address));
    }

    function hasScheduleCapacity(uint256 expirySecond, uint256 gasLimit) internal view returns (bool) {
        (bool ok, bytes memory result) =
            SCHEDULE_SERVICE.staticcall(abi.encodeCall(IScheduleService.hasScheduleCapacity, (expirySecond, gasLimit)));
        return ok && result.length == 32 && abi.decode(result, (bool));
    }
}
