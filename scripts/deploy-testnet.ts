import { ethers } from "hardhat";

async function main() {
  const [deployer] = await ethers.getSigners();
  console.log("Deploying BlockNexa Phase 1 Protocol with:", deployer.address);

  // For testnet bootstrap, deployer acts as initial multisig/pauseGuardian/feeTreasury.
  // Before Mainnet, transfer TimelockGovernance to 3-of-5 Safe Multisig & PauseGuardian to 2-of-3 Safe.
  const timelock = await (await ethers.getContractFactory("TimelockGovernance")).deploy(deployer.address);
  await timelock.waitForDeployment();

  // Placeholder genesis Merkle root for testnet; replace with offline air-gapped WOTS+ ceremony root for Mainnet.
  const initialPqRoot = ethers.keccak256(ethers.toUtf8Bytes("BNUSD-TESTNET-PQ-ROOT-V1"));
  const pqGuard = await (await ethers.getContractFactory("PQGuard")).deploy(await timelock.getAddress(), initialPqRoot);
  await pqGuard.waitForDeployment();
  await (await timelock.initializePQGuard(await pqGuard.getAddress())).wait();

  const forwarder = await (await ethers.getContractFactory("RelayerForwarder")).deploy(await timelock.getAddress());
  await forwarder.waitForDeployment();

  const bnusd = await (await ethers.getContractFactory("BNUSD")).deploy(
    await timelock.getAddress(),
    await forwarder.getAddress()
  );
  await bnusd.waitForDeployment();

  const vault = await (await ethers.getContractFactory("ReserveVault")).deploy(await timelock.getAddress());
  await vault.waitForDeployment();

  const oracleRouter = await (await ethers.getContractFactory("OracleRouter")).deploy(await timelock.getAddress());
  await oracleRouter.waitForDeployment();

  const mintRedeem = await (await ethers.getContractFactory("MintRedeem")).deploy(
    await bnusd.getAddress(),
    await vault.getAddress(),
    await oracleRouter.getAddress(),
    await timelock.getAddress(),
    deployer.address, // pauseGuardian
    deployer.address, // feeTreasury
    await forwarder.getAddress()
  );
  await mintRedeem.waitForDeployment();

  const mockZkTls = await (await ethers.getContractFactory("MockZkTlsVerifier")).deploy();
  await mockZkTls.waitForDeployment();

  const minJurorStake = ethers.parseUnits("1000", 18);
  const arbRegistry = await (await ethers.getContractFactory("ArbitratorRegistry")).deploy(
    await bnusd.getAddress(),
    await timelock.getAddress(),
    minJurorStake
  );
  await arbRegistry.waitForDeployment();

  const maxOrderValue = ethers.parseUnits("500", 18);
  const p2pEscrow = await (await ethers.getContractFactory("P2PEscrow")).deploy(
    await bnusd.getAddress(),
    await timelock.getAddress(),
    deployer.address, // pauseGuardian
    await mockZkTls.getAddress(),
    await arbRegistry.getAddress(),
    await forwarder.getAddress(),
    maxOrderValue
  );
  await p2pEscrow.waitForDeployment();

  // Deploy Testnet Collaterals & MockV3Aggregators (BSC Chapel Testnet 97)
  const mockUsdt = await (await ethers.getContractFactory("MockERC20")).deploy("Testnet USDT", "USDT", 18);
  await mockUsdt.waitForDeployment();
  const mockUsdc = await (await ethers.getContractFactory("MockERC20")).deploy("Testnet USDC", "USDC", 6);
  await mockUsdc.waitForDeployment();

  const usdtFeed = await (await ethers.getContractFactory("MockV3Aggregator")).deploy(8, 100000000);
  await usdtFeed.waitForDeployment();
  const usdcFeed = await (await ethers.getContractFactory("MockV3Aggregator")).deploy(8, 100000000);
  await usdcFeed.waitForDeployment();

  console.log("\n=== BlockNexa Phase 1 Deployed Addresses ===");
  console.log("TimelockGovernance :", await timelock.getAddress());
  console.log("PQGuard            :", await pqGuard.getAddress());
  console.log("RelayerForwarder   :", await forwarder.getAddress());
  console.log("BNUSD              :", await bnusd.getAddress());
  console.log("ReserveVault       :", await vault.getAddress());
  console.log("OracleRouter       :", await oracleRouter.getAddress());
  console.log("MintRedeem         :", await mintRedeem.getAddress());
  console.log("MockZkTlsVerifier  :", await mockZkTls.getAddress());
  console.log("ArbitratorRegistry :", await arbRegistry.getAddress());
  console.log("P2PEscrow          :", await p2pEscrow.getAddress());
  console.log("MockUSDT (18 dec)  :", await mockUsdt.getAddress());
  console.log("MockUSDC (6 dec)   :", await mockUsdc.getAddress());
  console.log("USDT Feed (8 dec)  :", await usdtFeed.getAddress());
  console.log("USDC Feed (8 dec)  :", await usdcFeed.getAddress());
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
