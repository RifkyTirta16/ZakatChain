require("@nomicfoundation/hardhat-ethers");
require("@nomicfoundation/hardhat-chai-matchers");
require("@nomicfoundation/hardhat-verify");
require("@nomicfoundation/hardhat-ignition-ethers");
require("hardhat-gas-reporter");
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const dotenv = require("dotenv");
const {
  TASK_NODE_SERVER_READY,
} = require("hardhat/builtin-tasks/task-names");

dotenv.config();

// Automatically deploy ZakatVerify and replay previously confirmed hashes from
// backend SQLite whenever the local Hardhat JSON-RPC node starts/restarts.
subtask(TASK_NODE_SERVER_READY, async (args, hre, runSuper) => {
  await runSuper(args);

  const host = args.address === "0.0.0.0" || args.address === "::" ? "127.0.0.1" : args.address;
  const rpcUrl = `http://${host}:${args.port}`;
  const provider = new hre.ethers.JsonRpcProvider(rpcUrl);

  try {
    const signer = await provider.getSigner(0);
    const ZakatVerify = await hre.ethers.getContractFactory("ZakatVerify", signer);
    const contract = await ZakatVerify.deploy();
    await contract.waitForDeployment();
    const deployedAddress = await contract.getAddress();
    console.log(`[AUTO-DEPLOY] ZakatVerify aktif di ${deployedAddress} (${rpcUrl})`);

    const backendDir = path.resolve(__dirname, "..", "backend");
    const backendPkg = path.join(backendDir, "package.json");
    if (fs.existsSync(backendPkg)) {
      const syncProc = spawn("npm", ["run", "sync:local-chain"], {
        cwd: backendDir,
        stdio: "inherit",
        env: {
          ...process.env,
          BLOCKCHAIN_RPC_URL: rpcUrl,
          ZAKAT_CONTRACT_ADDRESS: deployedAddress,
        },
      });
      const exitStatus = await new Promise((resolve) => {
        syncProc.on("exit", (code, signal) => resolve({ code, signal, error: null }));
        syncProc.on("error", (err) => resolve({ code: null, signal: null, error: err }));
      });
      if (exitStatus.error || exitStatus.code !== 0) {
        const detail = exitStatus.error
          ? exitStatus.error.message
          : exitStatus.signal
            ? `signal ${exitStatus.signal}`
            : `exit code ${exitStatus.code}`;
        console.error(
          `[AUTO-DEPLOY REPLAY FAILED] sync:local-chain berakhir gagal (${detail}). Node Hardhat tetap aktif TANPA replay SQLite; untuk replay uji terisolasi jalankan dengan ALLOW_LOCAL_CHAIN_REPLAY=1 atau --confirm-local-replay.`
        );
      }
    }
  } catch (err) {
    console.error("[AUTO-DEPLOY WARNING]", err instanceof Error ? err.message : String(err));
  } finally {
    provider.destroy();
  }
});

const rawPrivateKey = (process.env.PRIVATE_KEY || "").trim();
const deployerAccounts = /^(0x)?[0-9a-fA-F]{64}$/.test(rawPrivateKey) ? [rawPrivateKey] : [];

module.exports = {
  solidity: {
    version: "0.8.24",
    settings: {
      optimizer: {
        enabled: true,
        runs: 200,
      },
    },
  },
  networks: {
    hardhat: {},
    sepolia: {
      chainId: 11155111,
      url: (process.env.SEPOLIA_RPC_URL || "").trim(),
      accounts: deployerAccounts,
    },
  },
  // Single string apiKey activates Etherscan API V2 in @nomicfoundation/hardhat-verify@2.1.3
  // (per-network object keys trigger deprecated V1 API warnings).
  etherscan: {
    apiKey: (process.env.ETHERSCAN_API_KEY || "").trim(),
  },
  sourcify: {
    enabled: true,
  },
  gasReporter: {
    enabled: process.env.REPORT_GAS === "true",
  },
};
