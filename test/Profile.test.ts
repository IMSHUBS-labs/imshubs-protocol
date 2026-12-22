import { expect } from "chai";
import { ethers } from "hardhat";
import { loadFixture } from "@nomicfoundation/hardhat-toolbox/network-helpers";

describe("Profile", () => {
  async function deploy() {
    const [alice, bob] = await ethers.getSigners();
    const profile = await ethers.deployContract("Profile");
    return { profile, alice, bob };
  }

  it("creates a profile and reads it back", async () => {
    const { profile, alice } = await loadFixture(deploy);
    await expect(profile.connect(alice).createProfile("alice", "ipfs://alice"))
      .to.emit(profile, "ProfileCreated")
      .withArgs(alice.address, "alice", "ipfs://alice");

    const data = await profile.getProfile(alice.address);
    expect(data.username).to.equal("alice");
    expect(data.profileURI).to.equal("ipfs://alice");
    expect(await profile.hasProfile(alice.address)).to.equal(true);
    expect(await profile.ownerOfUsername("alice")).to.equal(alice.address);
  });

  it("allows only one profile per address", async () => {
    const { profile, alice } = await loadFixture(deploy);
    await profile.connect(alice).createProfile("alice", "ipfs://a");
    await expect(profile.connect(alice).createProfile("alice2", "ipfs://b")).to.be.revertedWithCustomError(
      profile,
      "ProfileAlreadyExists"
    );
  });

  it("rejects usernames that are too short or too long", async () => {
    const { profile, alice } = await loadFixture(deploy);
    await expect(profile.connect(alice).createProfile("ab", "x")).to.be.revertedWithCustomError(
      profile,
      "InvalidUsername"
    );
    await expect(profile.connect(alice).createProfile("a".repeat(33), "x")).to.be.revertedWithCustomError(
      profile,
      "InvalidUsername"
    );
  });

  it("accepts only names that work as an ENS label", async () => {
    const { profile, alice } = await loadFixture(deploy);
    for (const bad of ["Tunde", "tun de", "tund\u0435", "-tunde", "tunde-", "tun--de", "tunde.eth", "tun_de", "---"]) {
      expect(await profile.isValidUsername(bad), bad).to.equal(false);
      await expect(profile.connect(alice).createProfile(bad, "x")).to.be.revertedWithCustomError(profile, "InvalidUsername");
    }
    for (const good of ["tunde", "tunde-2", "3d-print", "a1b"]) expect(await profile.isValidUsername(good), good).to.equal(true);
  });

  it("keeps usernames unique", async () => {
    const { profile, alice, bob } = await loadFixture(deploy);
    await profile.connect(alice).createProfile("shared", "x");
    await expect(profile.connect(bob).createProfile("shared", "y")).to.be.revertedWithCustomError(
      profile,
      "UsernameTaken"
    );
  });

  it("updates the profile pointer for the owner only", async () => {
    const { profile, alice, bob } = await loadFixture(deploy);
    await profile.connect(alice).createProfile("alice", "ipfs://old");
    await expect(profile.connect(alice).updateProfile("ipfs://new"))
      .to.emit(profile, "ProfileUpdated")
      .withArgs(alice.address, "ipfs://new");
    expect((await profile.getProfile(alice.address)).profileURI).to.equal("ipfs://new");

    await expect(profile.connect(bob).updateProfile("ipfs://x")).to.be.revertedWithCustomError(
      profile,
      "ProfileNotFound"
    );
  });

  it("reverts when reading a profile that does not exist", async () => {
    const { profile, bob } = await loadFixture(deploy);
    await expect(profile.getProfile(bob.address)).to.be.revertedWithCustomError(profile, "ProfileNotFound");
    expect(await profile.hasProfile(bob.address)).to.equal(false);
  });
});
