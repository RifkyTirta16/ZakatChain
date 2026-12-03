const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-network-helpers");
const { anyValue } = require("@nomicfoundation/hardhat-chai-matchers/withArgs");

describe("ZakatVerify", function () {
  async function deployZakatVerifyFixture() {
    const [owner, registrarAccount, otherAccount, thirdAccount] = await ethers.getSigners();
    const ZakatVerify = await ethers.getContractFactory("ZakatVerify", owner);
    const zakatVerify = await ZakatVerify.deploy();
    await zakatVerify.waitForDeployment();

    // Matches backend/blockchain/controllers/transactionController.ts (`ethers.id(audit_hash)`)
    const sampleSha256Hex =
      "a3f5c91e72b804d1f6e29c4a8b7d3e1092a4c6e8f0123456789abcdef0123456";
    const secondSha256Hex =
      "b7d2e4109f8c6a3e12d4567890abcdef1234567890abcdef1234567890abcd99";
    const thirdSha256Hex =
      "c9e1f20384756abcde1234567890abcdef1234567890abcdef12345678901122";
    const sampleHash = ethers.id(sampleSha256Hex);
    const secondHash = ethers.id(secondSha256Hex);
    const thirdHash = ethers.id(thirdSha256Hex);

    return {
      zakatVerify,
      owner,
      registrarAccount,
      otherAccount,
      thirdAccount,
      sampleHash,
      secondHash,
      thirdHash,
    };
  }

  describe("Deployment & Initial State", function () {
    it("sets deployer as initial owner, clears pendingOwner & registrar, and emits OwnershipTransferred", async function () {
      const { zakatVerify, owner } = await loadFixture(deployZakatVerifyFixture);

      expect(await zakatVerify.owner()).to.equal(owner.address);
      expect(await zakatVerify.pendingOwner()).to.equal(ethers.ZeroAddress);
      expect(await zakatVerify.registrar()).to.equal(ethers.ZeroAddress);

      await expect(zakatVerify.deploymentTransaction())
        .to.emit(zakatVerify, "OwnershipTransferred")
        .withArgs(ethers.ZeroAddress, owner.address);
    });

    it("returns default empty state for unregistered hashes and ethers.ZeroHash", async function () {
      const { zakatVerify, sampleHash } = await loadFixture(deployZakatVerifyFixture);

      const [reportExists, timestamp, revoked] = await zakatVerify.verifyReport(sampleHash);
      expect(reportExists).to.equal(false);
      expect(timestamp).to.equal(0n);
      expect(revoked).to.equal(false);
      expect(await zakatVerify.exists(sampleHash)).to.equal(false);
      expect(await zakatVerify.getTimestamp(sampleHash)).to.equal(0n);
      expect(await zakatVerify.getRevoked(sampleHash)).to.equal(false);

      const [zeroExists, zeroTs, zeroRev] = await zakatVerify.verifyReport(ethers.ZeroHash);
      expect(zeroExists).to.equal(false);
      expect(zeroTs).to.equal(0n);
      expect(zeroRev).to.equal(false);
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

  describe("registerReport & Authorization Ordering", function () {
    it("allows owner to register a valid hash, updates getters, and emits ReportRegistered", async function () {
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

    it("stores multiple distinct hashes independently without overwriting prior records", async function () {
      const { zakatVerify, sampleHash, secondHash } = await loadFixture(deployZakatVerifyFixture);

      await zakatVerify.registerReport(sampleHash, 1);
      const [, firstTs] = await zakatVerify.verifyReport(sampleHash);

      await time.increase(120);
      await zakatVerify.registerReport(secondHash, 2);

      const [exists1, ts1, rev1] = await zakatVerify.verifyReport(sampleHash);
      const [exists2, ts2, rev2] = await zakatVerify.verifyReport(secondHash);

      expect(exists1).to.equal(true);
      expect(ts1).to.equal(firstTs);
      expect(rev1).to.equal(false);
      expect(exists2).to.equal(true);
      expect(ts2).to.be.greaterThan(firstTs);
      expect(rev2).to.equal(false);
    });

    it("rejects ethers.ZeroHash from owner", async function () {
      const { zakatVerify } = await loadFixture(deployZakatVerifyFixture);

      await expect(zakatVerify.registerReport(ethers.ZeroHash, 1)).to.be.revertedWith(
        "Report hash must not be zero"
      );
    });

    it("rejects reportId = 0 from owner", async function () {
      const { zakatVerify, sampleHash } = await loadFixture(deployZakatVerifyFixture);

      await expect(zakatVerify.registerReport(sampleHash, 0)).to.be.revertedWith(
        "Report ID must not be zero"
      );
    });

    it("rejects duplicate hash registration and preserves original timestamp", async function () {
      const { zakatVerify, sampleHash } = await loadFixture(deployZakatVerifyFixture);

      await zakatVerify.registerReport(sampleHash, 10);
      const [, originalTimestamp] = await zakatVerify.verifyReport(sampleHash);

      await time.increase(600);

      await expect(zakatVerify.registerReport(sampleHash, 11)).to.be.revertedWith(
        "Report already registered"
      );

      const [reportExists, timestampAfter, revoked] = await zakatVerify.verifyReport(sampleHash);
      expect(reportExists).to.equal(true);
      expect(timestampAfter).to.equal(originalTimestamp);
      expect(revoked).to.equal(false);
    });

    it("enforces authorization FIRST for unauthorized callers (even with ZeroHash, reportId=0, or duplicate hash)", async function () {
      const { zakatVerify, otherAccount, sampleHash, secondHash } = await loadFixture(
        deployZakatVerifyFixture
      );

      await zakatVerify.registerReport(sampleHash, 1);

      await expect(
        zakatVerify.connect(otherAccount).registerReport(secondHash, 2)
      ).to.be.revertedWith("Caller is not owner or registrar");

      await expect(
        zakatVerify.connect(otherAccount).registerReport(ethers.ZeroHash, 0)
      ).to.be.revertedWith("Caller is not owner or registrar");

      await expect(
        zakatVerify.connect(otherAccount).registerReport(sampleHash, 1)
      ).to.be.revertedWith("Caller is not owner or registrar");
    });
  });

  describe("Delegated Registrar Role (Hot-Signer Separation)", function () {
    it("allows owner to set and clear registrar while emitting RegistrarUpdated", async function () {
      const { zakatVerify, registrarAccount } = await loadFixture(deployZakatVerifyFixture);

      await expect(zakatVerify.setRegistrar(registrarAccount.address))
        .to.emit(zakatVerify, "RegistrarUpdated")
        .withArgs(ethers.ZeroAddress, registrarAccount.address);
      expect(await zakatVerify.registrar()).to.equal(registrarAccount.address);

      await expect(zakatVerify.setRegistrar(ethers.ZeroAddress))
        .to.emit(zakatVerify, "RegistrarUpdated")
        .withArgs(registrarAccount.address, ethers.ZeroAddress);
      expect(await zakatVerify.registrar()).to.equal(ethers.ZeroAddress);
    });

    it("rejects non-owner attempts to call setRegistrar", async function () {
      const { zakatVerify, otherAccount, thirdAccount } = await loadFixture(
        deployZakatVerifyFixture
      );

      await expect(
        zakatVerify.connect(otherAccount).setRegistrar(thirdAccount.address)
      ).to.be.revertedWith("Only owner can call this function");
    });

    it("allows delegated registrar to registerReport, and revokes access immediately when cleared", async function () {
      const { zakatVerify, registrarAccount, sampleHash, secondHash } = await loadFixture(
        deployZakatVerifyFixture
      );

      await zakatVerify.setRegistrar(registrarAccount.address);

      await expect(zakatVerify.connect(registrarAccount).registerReport(sampleHash, 100))
        .to.emit(zakatVerify, "ReportRegistered")
        .withArgs(sampleHash, 100, anyValue);
      expect(await zakatVerify.exists(sampleHash)).to.equal(true);

      await zakatVerify.setRegistrar(ethers.ZeroAddress);

      await expect(
        zakatVerify.connect(registrarAccount).registerReport(secondHash, 101)
      ).to.be.revertedWith("Caller is not owner or registrar");
    });

    it("prevents delegated registrar from calling owner-only governance or revoke functions", async function () {
      const { zakatVerify, registrarAccount, thirdAccount, sampleHash } = await loadFixture(
        deployZakatVerifyFixture
      );

      await zakatVerify.setRegistrar(registrarAccount.address);
      await zakatVerify.connect(registrarAccount).registerReport(sampleHash, 5);

      await expect(
        zakatVerify.connect(registrarAccount).revokeReport(sampleHash, "Registrar cannot revoke")
      ).to.be.revertedWith("Only owner can call this function");

      await expect(
        zakatVerify.connect(registrarAccount).setRegistrar(thirdAccount.address)
      ).to.be.revertedWith("Only owner can call this function");

      await expect(
        zakatVerify.connect(registrarAccount).transferOwnership(thirdAccount.address)
      ).to.be.revertedWith("Only owner can call this function");

      await expect(
        zakatVerify.connect(registrarAccount).cancelOwnershipTransfer()
      ).to.be.revertedWith("Only owner can call this function");
    });
  });

  describe("revokeReport (Sticky Revocation Invariants)", function () {
    it("allows owner to revoke an existing report while keeping exists=true and preserving original timestamp", async function () {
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

    it("rejects empty revocation reason", async function () {
      const { zakatVerify, sampleHash } = await loadFixture(deployZakatVerifyFixture);

      await zakatVerify.registerReport(sampleHash, 12);
      await expect(zakatVerify.revokeReport(sampleHash, "")).to.be.revertedWith(
        "Revocation reason required"
      );
      expect(await zakatVerify.getRevoked(sampleHash)).to.equal(false);
    });

    it("rejects revoking an unregistered hash or ethers.ZeroHash", async function () {
      const { zakatVerify, sampleHash } = await loadFixture(deployZakatVerifyFixture);

      await expect(zakatVerify.revokeReport(sampleHash, "Tidak ada")).to.be.revertedWith(
        "Report does not exist"
      );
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

  describe("Ownable2Step Governance (transferOwnership, acceptOwnership, cancelOwnershipTransfer)", function () {
    it("initiates 2-step transfer via pendingOwner without switching owner prematurely", async function () {
      const { zakatVerify, owner, otherAccount, sampleHash } = await loadFixture(
        deployZakatVerifyFixture
      );

      await expect(zakatVerify.transferOwnership(otherAccount.address))
        .to.emit(zakatVerify, "OwnershipTransferStarted")
        .withArgs(owner.address, otherAccount.address);

      expect(await zakatVerify.owner()).to.equal(owner.address);
      expect(await zakatVerify.pendingOwner()).to.equal(otherAccount.address);

      // Pending owner cannot act until accepting
      await expect(
        zakatVerify.connect(otherAccount).registerReport(sampleHash, 1)
      ).to.be.revertedWith("Caller is not owner or registrar");
    });

    it("completes ownership transfer when pendingOwner calls acceptOwnership", async function () {
      const { zakatVerify, owner, otherAccount, thirdAccount, sampleHash, secondHash } =
        await loadFixture(deployZakatVerifyFixture);

      await zakatVerify.registerReport(sampleHash, 1);
      await zakatVerify.transferOwnership(otherAccount.address);

      await expect(zakatVerify.connect(otherAccount).acceptOwnership())
        .to.emit(zakatVerify, "OwnershipTransferred")
        .withArgs(owner.address, otherAccount.address);

      expect(await zakatVerify.owner()).to.equal(otherAccount.address);
      expect(await zakatVerify.pendingOwner()).to.equal(ethers.ZeroAddress);

      // Old owner immediately loses all privileges
      await expect(
        zakatVerify.connect(owner).registerReport(secondHash, 2)
      ).to.be.revertedWith("Caller is not owner or registrar");
      await expect(
        zakatVerify.connect(owner).revokeReport(sampleHash, "Old owner")
      ).to.be.revertedWith("Only owner can call this function");
      await expect(
        zakatVerify.connect(owner).transferOwnership(thirdAccount.address)
      ).to.be.revertedWith("Only owner can call this function");

      // New owner has full authority
      await zakatVerify.connect(otherAccount).registerReport(secondHash, 2);
      await zakatVerify.connect(otherAccount).revokeReport(sampleHash, "Audited under multisig");
      expect(await zakatVerify.getRevoked(sampleHash)).to.equal(true);
    });

    it("rejects unauthorized callers from calling acceptOwnership", async function () {
      const { zakatVerify, owner, otherAccount, thirdAccount } = await loadFixture(
        deployZakatVerifyFixture
      );

      await zakatVerify.transferOwnership(otherAccount.address);

      await expect(zakatVerify.connect(thirdAccount).acceptOwnership()).to.be.revertedWith(
        "Only pending owner can accept"
      );
      await expect(zakatVerify.connect(owner).acceptOwnership()).to.be.revertedWith(
        "Only pending owner can accept"
      );
    });

    it("allows owner to cancel a pending ownership transfer and rejects cancelling when none pending", async function () {
      const { zakatVerify, otherAccount } = await loadFixture(deployZakatVerifyFixture);

      await expect(zakatVerify.cancelOwnershipTransfer()).to.be.revertedWith(
        "No pending ownership transfer"
      );

      await zakatVerify.transferOwnership(otherAccount.address);
      await expect(zakatVerify.cancelOwnershipTransfer())
        .to.emit(zakatVerify, "OwnershipTransferCancelled")
        .withArgs(otherAccount.address);

      expect(await zakatVerify.pendingOwner()).to.equal(ethers.ZeroAddress);
      await expect(zakatVerify.connect(otherAccount).acceptOwnership()).to.be.revertedWith(
        "Only pending owner can accept"
      );
    });

    it("rejects ZeroAddress, self-transfer, and non-owner transferOwnership calls", async function () {
      const { zakatVerify, owner, otherAccount, thirdAccount } = await loadFixture(
        deployZakatVerifyFixture
      );

      await expect(zakatVerify.transferOwnership(ethers.ZeroAddress)).to.be.revertedWith(
        "New owner must not be zero address"
      );
      await expect(zakatVerify.transferOwnership(owner.address)).to.be.revertedWith(
        "New owner is already the owner"
      );
      await expect(
        zakatVerify.connect(otherAccount).transferOwnership(thirdAccount.address)
      ).to.be.revertedWith("Only owner can call this function");
    });
  });

  describe("ABI & Backend Interoperability", function () {
    it("exposes all canonical and governance functions and events", async function () {
      const { zakatVerify } = await loadFixture(deployZakatVerifyFixture);
      const iface = zakatVerify.interface;

      const requiredFunctions = [
        "registerReport(bytes32,uint256)",
        "revokeReport(bytes32,string)",
        "verifyReport(bytes32)",
        "owner()",
        "pendingOwner()",
        "registrar()",
        "setRegistrar(address)",
        "transferOwnership(address)",
        "acceptOwnership()",
        "cancelOwnershipTransfer()",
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
        "OwnershipTransferStarted(address,address)",
        "OwnershipTransferCancelled(address)",
        "OwnershipTransferred(address,address)",
        "RegistrarUpdated(address,address)",
      ];
      for (const eventSig of requiredEvents) {
        expect(iface.getEvent(eventSig), `missing event ${eventSig}`).to.not.equal(null);
      }
    });

    it("preserves uint256 verifyReport tuple outputs (reportExists, timestamp, revoked)", async function () {
      const { zakatVerify, sampleHash } = await loadFixture(deployZakatVerifyFixture);
      const fragment = zakatVerify.interface.getFunction("verifyReport(bytes32)");

      expect(fragment.outputs.map((output) => output.name)).to.deep.equal([
        "reportExists",
        "timestamp",
        "revoked",
      ]);
      expect(fragment.outputs[1].type).to.equal("uint256");

      await zakatVerify.registerReport(sampleHash, 99);
      const result = await zakatVerify.verifyReport(sampleHash);
      expect(result.reportExists).to.equal(true);
      expect(result.timestamp).to.be.greaterThan(0n);
      expect(result.revoked).to.equal(false);
    });
  });
});
