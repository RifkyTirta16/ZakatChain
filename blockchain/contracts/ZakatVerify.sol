// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title ZakatVerify
/// @notice On-chain registry of zakat distribution report hashes.
/// @dev Preserves the canonical register/revoke/verify ABI for existing
///      backend and frontend consumers while hardening governance (Ownable2Step +
///      delegated registrar hot-signer) and packing Report into a single 32-byte slot.
contract ZakatVerify {
    address public owner;
    address public pendingOwner;
    address public registrar;

    struct Report {
        bool exists;
        bool revoked;
        uint64 timestamp;
    }

    mapping(bytes32 => Report) private reports;

    event ReportRegistered(bytes32 indexed reportHash, uint256 reportId, uint256 timestamp);
    event ReportRevoked(bytes32 indexed reportHash, string reason);
    event OwnershipTransferStarted(address indexed previousOwner, address indexed newOwner);
    event OwnershipTransferCancelled(address indexed cancelledOwner);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);
    event RegistrarUpdated(address indexed previousRegistrar, address indexed newRegistrar);

    constructor() {
        owner = msg.sender;
        emit OwnershipTransferred(address(0), msg.sender);
    }

    function setRegistrar(address newRegistrar) external {
        require(msg.sender == owner, "Only owner can call this function");
        address prev = registrar;
        registrar = newRegistrar;
        emit RegistrarUpdated(prev, newRegistrar);
    }

    function transferOwnership(address newOwner) external {
        require(msg.sender == owner, "Only owner can call this function");
        require(newOwner != address(0), "New owner must not be zero address");
        require(newOwner != owner, "New owner is already the owner");
        pendingOwner = newOwner;
        emit OwnershipTransferStarted(owner, newOwner);
    }

    function acceptOwnership() external {
        require(msg.sender == pendingOwner, "Only pending owner can accept");
        address prev = owner;
        owner = msg.sender;
        pendingOwner = address(0);
        emit OwnershipTransferred(prev, msg.sender);
    }

    function cancelOwnershipTransfer() external {
        require(msg.sender == owner, "Only owner can call this function");
        address cancelled = pendingOwner;
        require(cancelled != address(0), "No pending ownership transfer");
        pendingOwner = address(0);
        emit OwnershipTransferCancelled(cancelled);
    }

    function registerReport(bytes32 reportHash, uint256 reportId) external {
        require(
            msg.sender == owner || (registrar != address(0) && msg.sender == registrar),
            "Caller is not owner or registrar"
        );
        require(reportHash != bytes32(0), "Report hash must not be zero");
        require(reportId != 0, "Report ID must not be zero");
        require(!reports[reportHash].exists, "Report already registered");

        uint64 ts = uint64(block.timestamp);
        reports[reportHash] = Report({
            exists: true,
            revoked: false,
            timestamp: ts
        });
        emit ReportRegistered(reportHash, reportId, uint256(ts));
    }

    function revokeReport(bytes32 reportHash, string calldata reason) external {
        require(msg.sender == owner, "Only owner can call this function");
        require(bytes(reason).length > 0, "Revocation reason required");

        Report storage r = reports[reportHash];
        require(r.exists, "Report does not exist");
        require(!r.revoked, "Report already revoked");

        // Keep `exists` true and preserve the original timestamp: revocation
        // marks the record, it must not erase it or reopen re-registration.
        r.revoked = true;
        emit ReportRevoked(reportHash, reason);
    }

    function verifyReport(
        bytes32 reportHash
    ) external view returns (bool reportExists, uint256 timestamp, bool revoked) {
        Report memory r = reports[reportHash];
        return (r.exists, uint256(r.timestamp), r.revoked);
    }

    function exists(bytes32 reportHash) external view returns (bool) {
        return reports[reportHash].exists;
    }

    function getTimestamp(bytes32 reportHash) external view returns (uint256) {
        return uint256(reports[reportHash].timestamp);
    }

    function getRevoked(bytes32 reportHash) external view returns (bool) {
        return reports[reportHash].revoked;
    }
}
