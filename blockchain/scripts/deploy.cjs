const { ethers, network } = require("hardhat");

async function main() {
  const [deployer] = await ethers.getSigners();
  const deployerAddress = await deployer.getAddress();
  const networkInfo = await ethers.provider.getNetwork();

  console.log(`Deploying ZakatVerify to ${network.name} (chainId: ${networkInfo.chainId})...`);
  console.log(`Deployer / initial owner: ${deployerAddress}`);

  const ZakatVerify = await ethers.getContractFactory("ZakatVerify", deployer);
  const zakatVerify = await ZakatVerify.deploy();
  const deployTx = zakatVerify.deploymentTransaction();

  await zakatVerify.waitForDeployment();
  const deployedAddress = await zakatVerify.getAddress();
  const contractOwner = await zakatVerify.owner();

  console.log(`ZakatVerify deployed to: ${deployedAddress}`);
  if (deployTx) {
    console.log(`Deployment tx hash: ${deployTx.hash}`);
  }
  console.log(`Verified contract owner(): ${contractOwner}`);

  if (networkInfo.chainId !== 31337n && deployTx) {
    console.log("Waiting for 5 block confirmations before Etherscan verification...");
    await deployTx.wait(5);
    console.log("Next step — verify on Etherscan:");
    console.log(`npx hardhat verify --network ${network.name} ${deployedAddress}`);
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
