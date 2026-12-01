const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");
const { anyValue } = require("@nomicfoundation/hardhat-chai-matchers/withArgs");

describe("ZakatVerify", function () {
  async function deployZakatVerifyFixture() {
    const [owner, otherAccount, thirdAccount] = await ethers.getSigners();
    const ZakatVerify = await ethers.getContractFactory("ZakatVerify", owner);
    const zakatVerify = await ZakatVerify.deploy();
    await zakatVerify.waitForDeployment();

    // Matches backend/blockchain/controllers/transactionController.ts (`ethers.id(audit_hash)`)
    const sampleSha256Hex =
      "a3f5c91e72b804d1f6e29c4a8b7d3e1092a4c6e8f0123456789abcdef0123456";
    const secondSha256Hex =
      "b7d2e4109f8c6a3e12d4567890abcdef1234567890abcdef1234567890abcd99";
    const sampleHash = ethers.id(sampleSha256Hex);
    const secondHash = ethers.id(secondSha256Hex);

    return {
      zakatVerify,
      owner,
      otherAccount,
      thirdAccount,
      sampleSha256Hex,
      sampleHash,
      secondHash,
    };
  }

  describe("Deployment & Initial State", function () {
    it("sets the deployer as initial owner()", async function () {
      const { zakatVerify, owner } = await loadFixture(deployZakatVerifyFixture);
      expect(await zakatVerify.owner()).to.equal(owner.address);
    });

    it("returns default values for an unregistered report hash", async function () {
      const { zakatVerify, sampleHash } = await loadFixture(deployZakatVerifyFixture);
      const [reportExists, timestamp, revoked] = await zakatVerify.verifyReport(sampleHash);

      expect(reportExists).to.equal(false);
      expect(timestamp).to.equal(0n);
      expect(revoked).to.equal(false);
      expect(await zakatVerify.exists(sampleHash)).to.equal(false);
      expect(await zakatVerify.getTimestamp(sampleHash)).to.equal(0n);
      expect(await zakatVerify.getRevoked(sampleHash)).to.equal(false);
    });

    it("returns empty default state for ethers.ZeroHash", async function () {
      const { zakatVerify } = await loadFixture(deployZakatVerifyFixture);
      const [reportExists, timestamp, revoked] = await zakatVerify.verifyReport(ethers.ZeroHash);

      expect(reportExists).to.equal(false);
      expect(timestamp).to.equal(0n);
      expect(revoked).to.equal(false);
    });

    it("rejects direct ETH transfers (non-payable hash registry)", async function () {
      const { zakatVerify, owner } = await loadFixture(deployZakatVerifyFixture);
      await expect(
        owner.sendTransaction({
          to: await zakatVerify.getAddress(),
          value: ethers.parseEther("0.01"),
        })
      ).to.be.reverted;
    });
  });

  describe("registerReport", function () {
    it("registers a valid hash, updates getters, and emits ReportRegistered with block timestamp", async function () {
      const { zakatVerify, sampleHash } = await loadFixture(deployZakatVerifyFixture);
      const reportId = 42n;

      const tx = await zakatVerify.registerReport(sampleHash, reportId);
      const receipt = await tx.wait();
      const block = await ethers.provider.getBlock(receipt.blockNumber);

      await expect(tx)
        .to.emit(zakatVerify, "ReportRegistered")
        .withArgs(sampleHash, reportId, block.timestamp);

      const [reportExists, timestamp, revoked] = await zakatVerify.verifyReport(sampleHash);
      expect(reportExists).to.equal(true);
      expect(timestamp).to.equal(BigInt(block.timestamp));
      expect(revoked).to.equal(false);

      expect(await zakatVerify.exists(sampleHash)).to.equal(true);
      expect(await zakatVerify.getTimestamp(sampleHash)).to.equal(BigInt(block.timestamp));
      expect(await zakatVerify.getRevoked(sampleHash)).to.equal(false);
    });

    it("stores multiple distinct hashes independently without overwriting earlier records", async function () {
      const { zakatVerify, sampleHash, secondHash } = await loadFixture(deployZakatVerifyFixture);

      await expect(zakatVerify.registerReport(sampleHash, 1))
        .to.emit(zakatVerify, "ReportRegistered")
        .withArgs(sampleHash, 1, anyValue);
      const [, firstTs] = await zakatVerify.verifyReport(sampleHash);

      await time.increase(120);

      await expect(zakatVerify.registerReport(secondHash, 2))
        .to.emit(zakatVerify, "ReportRegistered")
        .withArgs(secondHash, 2, anyValue);

      const [exists1, ts1, rev1] = await zakatVerify.verifyReport(sampleHash);
      const [exists2, ts2, rev2] = await zakatVerify.verifyReport(secondHash);

      expect(exists1).to.equal(true);
      expect(ts1).to.equal(firstTs);
      expect(rev1).to.equal(false);
      expect(exists2).to.equal(true);
      expect(ts2).to.be.greaterThan(firstTs);
      expect(rev2).to.equal(false);
    });

    it("accepts reportId = 0 (documents current validation boundary)", async function () {
      const { zakatVerify, sampleHash } = await loadFixture(deployZakatVerifyFixture);

      await expect(zakatVerify.registerReport(sampleHash, 0))
        .to.emit(zakatVerify, "ReportRegistered")
        .withArgs(sampleHash, 0, anyValue);
      expect(await zakatVerify.exists(sampleHash)).to.equal(true);
    });

    it("rejects ethers.ZeroHash from owner", async function () {
      const { zakatVerify } = await loadFixture(deployZakatVerifyFixture);

      await expect(zakatVerify.registerReport(ethers.ZeroHash, 1)).to.be.revertedWith(
        "Report hash must not be zero"
      );
    });

    it("rejects ethers.ZeroHash from non-owner (require order checks zero hash first)", async function () {
      const { zakatVerify, otherAccount } = await loadFixture(deployZakatVerifyFixture);

      await expect(
        zakatVerify.connect(otherAccount).registerReport(ethers.ZeroHash, 1)
      ).to.be.revertedWith("Report hash must not be zero");
    });

    it("rejects duplicate hash registration and preserves original timestamp", async function () {
      const { zakatVerify, sampleHash } = await loadFixture(deployZakatVerifyFixture);

      await zakatVerify.registerReport(sampleHash, 10);
      const [, originalTimestamp] = await zakatVerify.verifyReport(sampleHash);

      await time.increase(600);

      await expect(zakatVerify.registerReport(sampleHash, 10)).to.be.revertedWith(
        "Report already registered"
      );

      const [reportExists, timestampAfter, revoked] = await zakatVerify.verifyReport(sampleHash);
      expect(reportExists).to.equal(true);
      expect(timestampAfter).to.equal(originalTimestamp);
      expect(revoked).to.equal(false);
    });

    it("rejects unauthorized non-owner caller for a fresh valid hash", async function () {
      const { zakatVerify, otherAccount, sampleHash } = await loadFixture(
        deployZakatVerifyFixture
      );

      await expect(
        zakatVerify.connect(otherAccount).registerReport(sampleHash, 1)
      ).to.be.revertedWith("Only owner can call this function");
      expect(await zakatVerify.exists(sampleHash)).to.equal(false);
    });

    it("documents check-order nuance: non-owner re-registering existing hash reverts duplicate before owner check", async function () {
      const { zakatVerify, otherAccount, sampleHash } = await loadFixture(
        deployZakatVerifyFixture
      );

      await zakatVerify.registerReport(sampleHash, 1);
      await expect(
        zakatVerify.connect(otherAccount).registerReport(sampleHash, 1)
      ).to.be.revertedWith("Report already registered");
    });
  });

  describe("revokeReport (Sticky Revocation Invariants)", function () {
    it("allows owner to revoke an existing report while keeping exists=true and preserving timestamp", async function () {
      const { zakatVerify, sampleHash } = await loadFixture(deployZakatVerifyFixture);

      await zakatVerify.registerReport(sampleHash, 7);
      const [, registeredTimestamp] = await zakatVerify.verifyReport(sampleHash);

      await time.increase(3600);

      const reason = "Bukti penyaluran ditolak oleh Auditor";
      await expect(zakatVerify.revokeReport(sampleHash, reason))
        .to.emit(zakatVerify, "ReportRevoked")
        .withArgs(sampleHash, reason);

      const [reportExists, timestampAfterRevoke, revoked] =
        await zakatVerify.verifyReport(sampleHash);
      expect(reportExists).to.equal(true);
      expect(timestampAfterRevoke).to.equal(registeredTimestamp);
      expect(revoked).to.equal(true);
      expect(await zakatVerify.exists(sampleHash)).to.equal(true);
      expect(await zakatVerify.getTimestamp(sampleHash)).to.equal(registeredTimestamp);
      expect(await zakatVerify.getRevoked(sampleHash)).to.equal(true);
    });

    it("enforces sticky revocation: revoked hash cannot be re-registered", async function () {
      const { zakatVerify, sampleHash } = await loadFixture(deployZakatVerifyFixture);

      await zakatVerify.registerReport(sampleHash, 7);
      await zakatVerify.revokeReport(sampleHash, "Laporan duplikat");

      await expect(zakatVerify.registerReport(sampleHash, 7)).to.be.revertedWith(
        "Report already registered"
      );
      const [reportExists, , revoked] = await zakatVerify.verifyReport(sampleHash);
      expect(reportExists).to.equal(true);
      expect(revoked).to.equal(true);
    });

    it("rejects revoking an unregistered report hash", async function () {
      const { zakatVerify, sampleHash } = await loadFixture(deployZakatVerifyFixture);

      await expect(zakatVerify.revokeReport(sampleHash, "Tidak ada")).to.be.revertedWith(
        "Report does not exist"
      );
    });

    it("rejects revoking ethers.ZeroHash", async function () {
      const { zakatVerify } = await loadFixture(deployZakatVerifyFixture);

      await expect(zakatVerify.revokeReport(ethers.ZeroHash, "Zero hash")).to.be.revertedWith(
        "Report does not exist"
      );
    });

    it("rejects double revocation on an already revoked report", async function () {
      const { zakatVerify, sampleHash } = await loadFixture(deployZakatVerifyFixture);

      await zakatVerify.registerReport(sampleHash, 9);
      await zakatVerify.revokeReport(sampleHash, "Alasan pertama");

      await expect(zakatVerify.revokeReport(sampleHash, "Alasan kedua")).to.be.revertedWith(
        "Report already revoked"
      );
    });

    it("rejects non-owner revocation for both existing and unregistered hashes", async function () {
      const { zakatVerify, otherAccount, sampleHash, secondHash } = await loadFixture(
        deployZakatVerifyFixture
      );

      await zakatVerify.registerReport(sampleHash, 11);

      await expect(
        zakatVerify.connect(otherAccount).revokeReport(sampleHash, "Unauthorized")
      ).to.be.revertedWith("Only owner can call this function");
      await expect(
        zakatVerify.connect(otherAccount).revokeReport(secondHash, "Unauthorized")
      ).to.be.revertedWith("Only owner can call this function");

      expect(await zakatVerify.getRevoked(sampleHash)).to.equal(false);
    });

    it("documents edge case: empty string revocation reason is accepted on-chain", async function () {
      const { zakatVerify, sampleHash } = await loadFixture(deployZakatVerifyFixture);

      await zakatVerify.registerReport(sampleHash, 12);
      await expect(zakatVerify.revokeReport(sampleHash, ""))
        .to.emit(zakatVerify, "ReportRevoked")
        .withArgs(sampleHash, "");
      expect(await zakatVerify.getRevoked(sampleHash)).to.equal(true);
    });

    it("isolates revocation so other registered reports stay valid", async function () {
      const { zakatVerify, sampleHash, secondHash } = await loadFixture(deployZakatVerifyFixture);

      await zakatVerify.registerReport(sampleHash, 1);
      await zakatVerify.registerReport(secondHash, 2);
      await zakatVerify.revokeReport(sampleHash, "Revoke pertama saja");

      const [exists1, , revoked1] = await zakatVerify.verifyReport(sampleHash);
      const [exists2, , revoked2] = await zakatVerify.verifyReport(secondHash);

      expect(exists1).to.equal(true);
      expect(revoked1).to.equal(true);
      expect(exists2).to.equal(true);
      expect(revoked2).to.equal(false);
    });
  });

  describe("transferOwnership", function () {
    it("transfers ownership to a new address and emits OwnershipTransferred", async function () {
      const { zakatVerify, owner, otherAccount } = await loadFixture(deployZakatVerifyFixture);

      await expect(zakatVerify.transferOwnership(otherAccount.address))
        .to.emit(zakatVerify, "OwnershipTransferred")
        .withArgs(owner.address, otherAccount.address);

      expect(await zakatVerify.owner()).to.equal(otherAccount.address);
    });

    it("rejects ethers.ZeroAddress as new owner", async function () {
      const { zakatVerify, owner } = await loadFixture(deployZakatVerifyFixture);

      await expect(zakatVerify.transferOwnership(ethers.ZeroAddress)).to.be.revertedWith(
        "New owner must not be zero address"
      );
      expect(await zakatVerify.owner()).to.equal(owner.address);
    });

    it("rejects non-owner calls to transferOwnership", async function () {
      const { zakatVerify, owner, otherAccount, thirdAccount } = await loadFixture(
        deployZakatVerifyFixture
      );

      await expect(
        zakatVerify.connect(otherAccount).transferOwnership(thirdAccount.address)
      ).to.be.revertedWith("Only owner can call this function");
      expect(await zakatVerify.owner()).to.equal(owner.address);
    });

    it("revokes old owner privileges immediately after ownership transfer", async function () {
      const { zakatVerify, owner, otherAccount, thirdAccount, sampleHash, secondHash } =
        await loadFixture(deployZakatVerifyFixture);

      await zakatVerify.registerReport(sampleHash, 1);
      await zakatVerify.transferOwnership(otherAccount.address);

      await expect(
        zakatVerify.connect(owner).registerReport(secondHash, 2)
      ).to.be.revertedWith("Only owner can call this function");
      await expect(
        zakatVerify.connect(owner).revokeReport(sampleHash, "Old owner attempt")
      ).to.be.revertedWith("Only owner can call this function");
      await expect(
        zakatVerify.connect(owner).transferOwnership(thirdAccount.address)
      ).to.be.revertedWith("Only owner can call this function");
    });

    it("grants new owner full control including revoking prior reports and onward transfer", async function () {
      const { zakatVerify, otherAccount, thirdAccount, sampleHash, secondHash } =
        await loadFixture(deployZakatVerifyFixture);

      await zakatVerify.registerReport(sampleHash, 1);
      await zakatVerify.transferOwnership(otherAccount.address);

      // New owner registers fresh report
      await expect(zakatVerify.connect(otherAccount).registerReport(secondHash, 2))
        .to.emit(zakatVerify, "ReportRegistered")
        .withArgs(secondHash, 2, anyValue);

      // New owner revokes report registered by previous owner
      await expect(
        zakatVerify.connect(otherAccount).revokeReport(sampleHash, "Audit pasca transfer multisig")
      )
        .to.emit(zakatVerify, "ReportRevoked")
        .withArgs(sampleHash, "Audit pasca transfer multisig");

      // New owner transfers ownership onward
      await expect(zakatVerify.connect(otherAccount).transferOwnership(thirdAccount.address))
        .to.emit(zakatVerify, "OwnershipTransferred")
        .withArgs(otherAccount.address, thirdAccount.address);
      expect(await zakatVerify.owner()).to.equal(thirdAccount.address);
    });

    it("documents edge case: self-transfer to current owner emits OwnershipTransferred", async function () {
      const { zakatVerify, owner } = await loadFixture(deployZakatVerifyFixture);

      await expect(zakatVerify.transferOwnership(owner.address))
        .to.emit(zakatVerify, "OwnershipTransferred")
        .withArgs(owner.address, owner.address);
      expect(await zakatVerify.owner()).to.equal(owner.address);
    });
  });

  describe("ABI & Backend Interoperability", function () {
    it("exposes all canonical functions and events expected by backend/frontend", async function () {
      const { zakatVerify } = await loadFixture(deployZakatVerifyFixture);
      const iface = zakatVerify.interface;

      const requiredFunctions = [
        "registerReport(bytes32,uint256)",
        "revokeReport(bytes32,string)",
        "verifyReport(bytes32)",
        "owner()",
        "transferOwnership(address)",
        "exists(bytes32)",
        "getTimestamp(bytes32)",
        "getRevoked(bytes32)",
      ];
      for (const signature of requiredFunctions) {
        expect(iface.getFunction(signature), `missing function ${signature}`).to.not.equal(null);
      }

      const requiredEvents = [
        "ReportRegistered(bytes32,uint256,uint256)",
        "ReportRevoked(bytes32,string)",
        "OwnershipTransferred(address,address)",
      ];
      for (const eventSig of requiredEvents) {
        expect(iface.getEvent(eventSig), `missing event ${eventSig}`).to.not.equal(null);
      }
    });

    it("preserves named verifyReport tuple outputs (reportExists, timestamp, revoked)", async function () {
      const { zakatVerify, sampleHash } = await loadFixture(deployZakatVerifyFixture);
      const fragment = zakatVerify.interface.getFunction("verifyReport(bytes32)");

      expect(fragment.outputs.map((output) => output.name)).to.deep.equal([
        "reportExists",
        "timestamp",
        "revoked",
      ]);

      await zakatVerify.registerReport(sampleHash, 99);
      const result = await zakatVerify.verifyReport(sampleHash);
      expect(result.reportExists).to.equal(true);
      expect(result.timestamp).to.be.greaterThan(0n);
      expect(result.revoked).to.equal(false);
    });
  });
});
