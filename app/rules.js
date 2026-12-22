// Rules shared by the app, the server and the scripts.
export const DAY = 86400;

// Same rule as Profile.isValidUsername: lowercase letters, digits and single hyphens inside.
export const USERNAME_HELP = "3 to 32 lowercase letters or digits, with single hyphens inside if you like";
export const isUsername = (name) => name.length >= 3 && name.length <= 32 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(name);

// ENS text record keys for a member name.
export const ENS_KEYS = {
  about: "agent-context",
  role: "imshubs.role",
  username: "imshubs.username",
  address: "imshubs.address",
  profile: "imshubs.profile-contract",
  reputation: "imshubs.reputation-contract",
  escrow: "imshubs.escrow-contract",
  chainId: "imshubs.chain-id",
};

export function memberRecords({ username, role, address, profile, reputation, escrow, chainId }) {
  return {
    [ENS_KEYS.about]: `${username}, an Imshubs ${role}. Deals settle through the Imshubs Escrow contract and earn portable reputation.`,
    [ENS_KEYS.role]: role,
    [ENS_KEYS.username]: username,
    [ENS_KEYS.address]: address,
    [ENS_KEYS.profile]: profile,
    [ENS_KEYS.reputation]: reputation,
    [ENS_KEYS.escrow]: escrow,
    [ENS_KEYS.chainId]: String(chainId),
  };
}
