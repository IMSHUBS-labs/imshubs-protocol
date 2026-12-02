// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @title Profile
/// @notice Minimal user-owned identity. Only a username and a pointer to off-chain
///         profile data (IPFS or Arweave) live on-chain.
contract Profile {
    struct ProfileData {
        string username;
        string profileURI;
        uint64 createdAt;
    }

    uint256 public constant MIN_USERNAME_LENGTH = 3;
    uint256 public constant MAX_USERNAME_LENGTH = 32;

    mapping(address => ProfileData) private _profiles;
    mapping(bytes32 => address) private _usernameOwner;

    event ProfileCreated(address indexed user, string username, string profileURI);
    event ProfileUpdated(address indexed user, string profileURI);

    error ProfileAlreadyExists();
    error ProfileNotFound();
    error InvalidUsername();
    error UsernameTaken();

    /// @notice Create the caller's profile. One profile per address, usernames are unique.
    function createProfile(string calldata username, string calldata profileURI) external {
        if (_profiles[msg.sender].createdAt != 0) revert ProfileAlreadyExists();

        uint256 length = bytes(username).length;
        if (length < MIN_USERNAME_LENGTH || length > MAX_USERNAME_LENGTH) revert InvalidUsername();

        bytes32 key = keccak256(bytes(username));
        if (_usernameOwner[key] != address(0)) revert UsernameTaken();

        _usernameOwner[key] = msg.sender;
        _profiles[msg.sender] = ProfileData({
            username: username,
            profileURI: profileURI,
            createdAt: uint64(block.timestamp)
        });

        emit ProfileCreated(msg.sender, username, profileURI);
    }

    /// @notice Point the caller's profile at new off-chain data.
    function updateProfile(string calldata newProfileURI) external {
        if (_profiles[msg.sender].createdAt == 0) revert ProfileNotFound();
        _profiles[msg.sender].profileURI = newProfileURI;
        emit ProfileUpdated(msg.sender, newProfileURI);
    }

    function getProfile(address user) external view returns (ProfileData memory) {
        if (_profiles[user].createdAt == 0) revert ProfileNotFound();
        return _profiles[user];
    }

    function hasProfile(address user) external view returns (bool) {
        return _profiles[user].createdAt != 0;
    }

    function ownerOfUsername(string calldata username) external view returns (address) {
        return _usernameOwner[keccak256(bytes(username))];
    }
}
