import { ethers, network } from "hardhat";

async function main() {
  const [deployer] = await ethers.getSigners();
  const multisigAddr = process.env.MULTISIG_ADDRESS || deployer.address;
  const pauseGuardianAddr = process.env.PAUSE_GUARDIAN_ADDRESS || deployer.address;
  const feeTreasuryAddr = process.env.FEE_TREASURY_ADDRESS || deployer.address;

  console.log(`Deploying BlockNexa Phase 1 Protocol on ${network.name} (chainId=${network.config.chainId})`);
  console.log("Deployer          :", deployer.address);
  console.log("ECDSA Multisig    :", multisigAddr);
  console.log("PauseGuardian     :", pauseGuardianAddr);

  const timelock = await (await ethers.getContractFactory("TimelockGovernance")).deploy(multisigAddr);
  await timelock.waitForDeployment();

  // Replace with offline air-gapped WOTS+ h=10 ceremony root before Mainnet.
  const initialPqRoot =
    process.env.PQ_MERKLE_ROOT || ethers.keccak256(ethers.toUtf8Bytes("BNUSD-TESTNET-PQ-ROOT-V1"));
  const pqGuard = await (await ethers.getContractFactory("PQGuard")).deploy(
    await timelock.getAddress(),
    initialPqRoot
  );
  await pqGuard.waitForDeployment();
  if (multisigAddr.toLowerCase() === deployer.address.toLowerCase()) {
    await (await timelock.initializePQGuard(await pqGuard.getAddress())).wait();
  }

  const forwarder = await (await ethers.getContractFactory("RelayerForwarder")).deploy(
    await timelock.getAddress()
  );
  await forwarder.waitForDeployment();

  // Immutable BNUSD (0 initial supply) & Immutable ReserveVault (zero engine migration backdoor!)
  const bnusd = await (await ethers.getContractFactory("BNUSD")).deploy(await forwarder.getAddress());
  await bnusd.waitForDeployment();

  const vault = await (await ethers.getContractFactory("ReserveVault")).deploy();
  await vault.waitForDeployment();

  const oracleRouter = await (await ethers.getContractFactory("OracleRouter")).deploy(
    await timelock.getAddress()
  );
  await oracleRouter.waitForDeployment();

  const mintRedeem = await (await ethers.getContractFactory("MintRedeem")).deploy(
    await bnusd.getAddress(),
    await vault.getAddress(),
    await oracleRouter.getAddress(),
    await timelock.getAddress(),
    pauseGuardianAddr,
    feeTreasuryAddr,
    await forwarder.getAddress()
  );
  await mintRedeem.waitForDeployment();

  // ONE-TIME PERMANENT BINDING: After these two calls, mintRedeem can NEVER be replaced by anyone!
  await (await bnusd.initializeMintRedeem(await mintRedeem.getAddress())).wait();
  await (await vault.initializeMintRedeem(await mintRedeem.getAddress())).wait();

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
    pauseGuardianAddr,
    await mockZkTls.getAddress(),
    await arbRegistry.getAddress(),
    await forwarder.getAddress(),
    maxOrderValue
  );
  await p2pEscrow.waitForDeployment();

  // Deploy Testnet Collaterals & MockV3Aggregators (blocked on Mainnet Chain ID 56)
  const mockUsdt = await (await ethers.getContractFactory("MockERC20")).deploy("Testnet USDT", "USDT", 18);
  await mockUsdt.waitForDeployment();
  const mockUsdc = await (await ethers.getContractFactory("MockERC20")).deploy("Testnet USDC", "USDC", 6);
  await mockUsdc.waitForDeployment();

  const usdtFeed = await (await ethers.getContractFactory("MockV3Aggregator")).deploy(8, 100000000);
  await usdtFeed.waitForDeployment();
  const usdcFeed = await (await ethers.getContractFactory("MockV3Aggregator")).deploy(8, 100000000);
  await usdcFeed.waitForDeployment();

  // Queue initial Timelock operations (48h delay) for OracleRouter, MintRedeem, and ArbitratorRegistry
  const delay = 48 * 3600;
  const ops = [
    {
      label: "OracleRouter.setFeedConfig(USDT)",
      target: await oracleRouter.getAddress(),
      data: oracleRouter.interface.encodeFunctionData("setFeedConfig", [
        await mockUsdt.getAddress(),
        await usdtFeed.getAddress(),
        ethers.ZeroAddress,
        86700,
        0,
      ]),
    },
    {
      label: "OracleRouter.setFeedConfig(USDC)",
      target: await oracleRouter.getAddress(),
      data: oracleRouter.interface.encodeFunctionData("setFeedConfig", [
        await mockUsdc.getAddress(),
        await usdcFeed.getAddress(),
        ethers.ZeroAddress,
        1200,
        0,
      ]),
    },
    {
      label: "MintRedeem.addCollateral(USDT)",
      target: await mintRedeem.getAddress(),
      data: mintRedeem.interface.encodeFunctionData("addCollateral", [await mockUsdt.getAddress(), 10000]),
    },
    {
      label: "MintRedeem.addCollateral(USDC)",
      target: await mintRedeem.getAddress(),
      data: mintRedeem.interface.encodeFunctionData("addCollateral", [await mockUsdc.getAddress(), 10000]),
    },
    {
      label: "ArbitratorRegistry.setEscrow(P2PEscrow)",
      target: await arbRegistry.getAddress(),
      data: arbRegistry.interface.encodeFunctionData("setEscrow", [await p2pEscrow.getAddress()]),
    },
  ];

  if (multisigAddr.toLowerCase() === deployer.address.toLowerCase()) {
    const salts: string[] = [];
    for (const op of ops) {
      const salt = ethers.keccak256(ethers.toUtf8Bytes(`init-${op.label}`));
      salts.push(salt);
      await (await timelock.schedule(op.target, 0, op.data, salt, delay)).wait();
    }

    // On local Hardhat network, advance time 48h and execute all initialization ops end-to-end!
    if (network.name === "hardhat" || network.name === "localhost") {
      await ethers.provider.send("evm_increaseTime", [delay + 1]);
      await ethers.provider.send("evm_mine", []);
      await (await usdtFeed.updateAnswer(100000000)).wait();
      await (await usdcFeed.updateAnswer(100000000)).wait();
      for (let i = 0; i < ops.length; i++) {
        await (await timelock.execute(ops[i].target, 0, ops[i].data, salts[i])).wait();
      }
      console.log("\n[Local Bootstrap Complete] Oracles, USDT/USDC collaterals, and P2PEscrow wired via Timelock!");
      console.log("BNUSD.mintRedeem       :", await bnusd.mintRedeem());
      console.log("ReserveVault.mintRedeem:", await vault.mintRedeem());
      console.log("Collaterals registered :", (await mintRedeem.getCollateralCount()).toString());
    } else {
      console.log("\n[Testnet] 5 initialization operations scheduled in TimelockGovernance (executable in 48h).");
    }
  }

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
