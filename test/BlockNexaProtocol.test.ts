import { expect } from "chai";
import { ethers } from "hardhat";
import { time, mine } from "@nomicfoundation/hardhat-network-helpers";

// --- Real Keccak-256 WOTS+ (n=32, w=16, len=67) + h=10 Merkle Helper for PQGuard Tests ---
const WOTS_LEN = 67;
const MERKLE_HEIGHT = 10;

function hashChain(x: string, steps: number): string {
  let cur = x;
  for (let i = 0; i < steps; i++) {
    cur = ethers.solidityPackedKeccak256(["bytes32"], [cur]);
  }
  return cur;
}

function generateWotsKeypair(seedLabel: string) {
  const sk: string[] = [];
  const pk: string[] = [];
  for (let i = 0; i < WOTS_LEN; i++) {
    const s = ethers.keccak256(ethers.toUtf8Bytes(`${seedLabel}-sk-${i}`));
    sk.push(s);
    pk.push(hashChain(s, 15));
  }
  const leaf = ethers.solidityPackedKeccak256(
    Array(WOTS_LEN).fill("bytes32"),
    pk
  );
  return { sk, pk, leaf };
}

function signWots(sk: string[], digest: string): string[] {
  const bytes = ethers.getBytes(digest);
  const sig: string[] = new Array(WOTS_LEN);
  let checksum = 0;
  for (let i = 0; i < 32; i++) {
    const b = bytes[i];
    const hi = b >> 4;
    const lo = b & 0x0f;
    checksum += (15 - hi) + (15 - lo);
    sig[i * 2] = hashChain(sk[i * 2], hi);
    sig[i * 2 + 1] = hashChain(sk[i * 2 + 1], lo);
  }
  const c0 = (checksum >> 8) & 0x0f;
  const c1 = (checksum >> 4) & 0x0f;
  const c2 = checksum & 0x0f;
  sig[64] = hashChain(sk[64], c0);
  sig[65] = hashChain(sk[65], c1);
  sig[66] = hashChain(sk[66], c2);
  return sig;
}

function buildSparseMerkleTree(leavesMap: Map<number, string>) {
  const emptyLeaf = ethers.ZeroHash;
  const levelCache: Map<number, string>[] = [new Map(leavesMap)];
  const defaultHashes: string[] = [emptyLeaf];
  for (let h = 0; h < MERKLE_HEIGHT; h++) {
    defaultHashes.push(
      ethers.solidityPackedKeccak256(["bytes32", "bytes32"], [defaultHashes[h], defaultHashes[h]])
    );
  }

  for (let h = 0; h < MERKLE_HEIGHT; h++) {
    const cur = levelCache[h];
    const next = new Map<number, string>();
    const parentIndices = new Set<number>();
    for (const idx of cur.keys()) parentIndices.add(idx >> 1);
    for (const pIdx of parentIndices) {
      const left = cur.get(pIdx * 2) ?? defaultHashes[h];
      const right = cur.get(pIdx * 2 + 1) ?? defaultHashes[h];
      next.set(pIdx, ethers.solidityPackedKeccak256(["bytes32", "bytes32"], [left, right]));
    }
    levelCache.push(next);
  }

  const root = levelCache[MERKLE_HEIGHT].get(0) ?? defaultHashes[MERKLE_HEIGHT];
  function getProof(leafIndex: number): string[] {
    const proof: string[] = [];
    let idx = leafIndex;
    for (let h = 0; h < MERKLE_HEIGHT; h++) {
      const sibling = idx ^ 1;
      proof.push(levelCache[h].get(sibling) ?? defaultHashes[h]);
      idx >>= 1;
    }
    return proof;
  }
  return { root, getProof };
}

async function execViaTimelock(
  timelock: any,
  multisig: any,
  target: string,
  data: string,
  delay = 48 * 3600
) {
  const salt = ethers.keccak256(ethers.toUtf8Bytes(`salt-${Math.random()}-${Date.now()}`));
  await timelock.connect(multisig).schedule(target, 0, data, salt, delay);
  await time.increase(delay + 1);
  await timelock.connect(multisig).execute(target, 0, data, salt);
}

describe("BlockNexa / BNUSD Strictly Non-Custodial Phase 1 Protocol", function () {
  async function deployFixture() {
    const signers = await ethers.getSigners();
    const [multisig, pauseGuardian, feeTreasury, alice, bob, relayer, cleanWallet, ...rest] = signers;
    const jurorSigners = rest.slice(0, 5);

    // Build WOTS+ Merkle Tree (leaves 0, 1, 2 for tests)
    const kp0 = generateWotsKeypair("leaf-0");
    const kp1 = generateWotsKeypair("leaf-1");
    const kp2 = generateWotsKeypair("leaf-2");
    const tree = buildSparseMerkleTree(
      new Map([
        [0, kp0.leaf],
        [1, kp1.leaf],
        [2, kp2.leaf],
      ])
    );

    const timelock = await (await ethers.getContractFactory("TimelockGovernance")).deploy(multisig.address);
    const pqGuard = await (await ethers.getContractFactory("PQGuard")).deploy(await timelock.getAddress(), tree.root);
    await timelock.connect(multisig).initializePQGuard(await pqGuard.getAddress());

    const forwarder = await (await ethers.getContractFactory("RelayerForwarder")).deploy(await timelock.getAddress());
    const bnusd = await (await ethers.getContractFactory("BNUSD")).deploy(await forwarder.getAddress());
    const vault = await (await ethers.getContractFactory("ReserveVault")).deploy();
    const oracleRouter = await (await ethers.getContractFactory("OracleRouter")).deploy(await timelock.getAddress());

    const mintRedeem = await (await ethers.getContractFactory("MintRedeem")).deploy(
      await bnusd.getAddress(),
      await vault.getAddress(),
      await oracleRouter.getAddress(),
      await timelock.getAddress(),
      pauseGuardian.address,
      feeTreasury.address,
      await forwarder.getAddress()
    );

    // One-time permanent binding of MintRedeem on BNUSD & ReserveVault (zero migration backdoor!)
    await bnusd.initializeMintRedeem(await mintRedeem.getAddress());
    await vault.initializeMintRedeem(await mintRedeem.getAddress());

    // Deploy 18-dec USDT, 6-dec USDC, and Chainlink MockV3Aggregators
    const usdt = await (await ethers.getContractFactory("MockERC20")).deploy("Tether USD", "USDT", 18);
    const usdc = await (await ethers.getContractFactory("MockERC20")).deploy("USD Coin", "USDC", 6);
    const usdtFeed = await (await ethers.getContractFactory("MockV3Aggregator")).deploy(8, 100000000);
    const usdcFeed = await (await ethers.getContractFactory("MockV3Aggregator")).deploy(8, 100000000);

    // Configure Oracles & Add Collaterals via Timelock (keep mock feeds fresh during timelock jumps)
    await usdtFeed.updateAnswer(100000000);
    await usdcFeed.updateAnswer(100000000);
    const setUsdtFeedData = oracleRouter.interface.encodeFunctionData("setFeedConfig", [
      await usdt.getAddress(),
      await usdtFeed.getAddress(),
      ethers.ZeroAddress,
      86700,
      0,
    ]);
    const setUsdcFeedData = oracleRouter.interface.encodeFunctionData("setFeedConfig", [
      await usdc.getAddress(),
      await usdcFeed.getAddress(),
      ethers.ZeroAddress,
      1200,
      0,
    ]);
    const addUsdtData = mintRedeem.interface.encodeFunctionData("addCollateral", [await usdt.getAddress(), 10000]);
    const addUsdcData = mintRedeem.interface.encodeFunctionData("addCollateral", [await usdc.getAddress(), 10000]);

    const salt1 = ethers.keccak256(ethers.toUtf8Bytes("init-1"));
    const salt2 = ethers.keccak256(ethers.toUtf8Bytes("init-2"));
    const salt3 = ethers.keccak256(ethers.toUtf8Bytes("init-3"));
    const salt4 = ethers.keccak256(ethers.toUtf8Bytes("init-4"));
    const d48 = 48 * 3600;
    await timelock.connect(multisig).schedule(await oracleRouter.getAddress(), 0, setUsdtFeedData, salt1, d48);
    await timelock.connect(multisig).schedule(await oracleRouter.getAddress(), 0, setUsdcFeedData, salt2, d48);
    await timelock.connect(multisig).schedule(await mintRedeem.getAddress(), 0, addUsdtData, salt3, d48);
    await timelock.connect(multisig).schedule(await mintRedeem.getAddress(), 0, addUsdcData, salt4, d48);
    await time.increase(d48 + 1);
    await usdtFeed.updateAnswer(100000000);
    await usdcFeed.updateAnswer(100000000);
    await timelock.connect(multisig).execute(await oracleRouter.getAddress(), 0, setUsdtFeedData, salt1);
    await timelock.connect(multisig).execute(await oracleRouter.getAddress(), 0, setUsdcFeedData, salt2);
    await timelock.connect(multisig).execute(await mintRedeem.getAddress(), 0, addUsdtData, salt3);
    await timelock.connect(multisig).execute(await mintRedeem.getAddress(), 0, addUsdcData, salt4);

    // Deploy Escrow, ArbitratorRegistry, and MockZkTlsVerifier
    const zkTls = await (await ethers.getContractFactory("MockZkTlsVerifier")).deploy();
    const arbRegistry = await (await ethers.getContractFactory("ArbitratorRegistry")).deploy(
      await bnusd.getAddress(),
      await timelock.getAddress(),
      ethers.parseUnits("1000", 18)
    );
    const escrow = await (await ethers.getContractFactory("P2PEscrow")).deploy(
      await bnusd.getAddress(),
      await timelock.getAddress(),
      pauseGuardian.address,
      await zkTls.getAddress(),
      await arbRegistry.getAddress(),
      await forwarder.getAddress(),
      ethers.parseUnits("500", 18)
    );
    await execViaTimelock(
      timelock,
      multisig,
      await arbRegistry.getAddress(),
      arbRegistry.interface.encodeFunctionData("setEscrow", [await escrow.getAddress()])
    );

    // Refresh oracle timestamps after timelock jumps
    await usdtFeed.updateAnswer(100000000);
    await usdcFeed.updateAnswer(100000000);

    return {
      multisig,
      pauseGuardian,
      feeTreasury,
      alice,
      bob,
      relayer,
      cleanWallet,
      jurorSigners,
      timelock,
      pqGuard,
      kp0,
      kp1,
      kp2,
      tree,
      forwarder,
      bnusd,
      vault,
      oracleRouter,
      mintRedeem,
      usdt,
      usdc,
      usdtFeed,
      usdcFeed,
      zkTls,
      arbRegistry,
      escrow,
    };
  }

  it("1. Enforces 0 initial supply, zero founder mint/withdraw, onlySelf on _safeTransferOut, and donation isolation", async function () {
    const { bnusd, vault, usdt, alice, multisig } = await deployFixture();

    expect(await bnusd.totalSupply()).to.equal(0n);

    // Founder / Multisig CANNOT mint unbacked BNUSD
    await expect(
      bnusd.connect(multisig).mint(multisig.address, ethers.parseUnits("100", 18))
    ).to.be.revertedWithCustomError(bnusd, "OnlyMintRedeem");

    // M1 Advisory #1: External caller cannot call ReserveVault._safeTransferOut()
    await expect(
      vault.connect(alice)._safeTransferOut(await usdt.getAddress(), alice.address, 1n)
    ).to.be.revertedWithCustomError(vault, "OnlySelf");

    // Unsolicited direct ERC-20 donation stays isolated in excessDonation()
    await usdt.mint(await vault.getAddress(), ethers.parseUnits("50", 18));
    expect(await vault.accountingReserve(await usdt.getAddress())).to.equal(0n);
    expect(await vault.excessDonation(await usdt.getAddress())).to.equal(ethers.parseUnits("50", 18));
  });

  it("2. Normalizes 18-dec USDT & 6-dec USDC, blocks fee-on-transfer, enforces replay-proof mintTo & solvency", async function () {
    const { bnusd, mintRedeem, usdt, usdc, alice, bob } = await deployFixture();

    await usdt.mint(alice.address, ethers.parseUnits("200", 18));
    await usdc.mint(alice.address, ethers.parseUnits("100", 6));
    await usdt.connect(alice).approve(await mintRedeem.getAddress(), ethers.MaxUint256);
    await usdc.connect(alice).approve(await mintRedeem.getAddress(), ethers.MaxUint256);

    // 18-dec USDT mint
    await mintRedeem.connect(alice).mint(await usdt.getAddress(), ethers.parseUnits("100", 18));
    // 6-dec USDC direct-to-wallet mintTo with replay-proof orderId
    const orderId = ethers.keccak256(ethers.toUtf8Bytes("ORDER-001"));
    await mintRedeem.connect(alice).mintTo(await usdc.getAddress(), ethers.parseUnits("50", 6), bob.address, orderId);

    expect(await bnusd.balanceOf(alice.address)).to.equal(ethers.parseUnits("100", 18));
    expect(await bnusd.balanceOf(bob.address)).to.equal(ethers.parseUnits("50", 18));
    expect(await mintRedeem.solvencyRatioBps()).to.equal(10000n);

    // Replay of same orderId reverts
    await expect(
      mintRedeem.connect(alice).mintTo(await usdc.getAddress(), ethers.parseUnits("10", 6), bob.address, orderId)
    ).to.be.revertedWithCustomError(mintRedeem, "OrderAlreadyProcessed");

    // Fee-on-transfer token is rejected by balAfter - balBefore guard
    await usdt.setFeeBps(100);
    await expect(
      mintRedeem.connect(alice).mint(await usdt.getAddress(), ethers.parseUnits("10", 18))
    ).to.be.revertedWithCustomError(mintRedeem, "FeeOnTransferNotSupported");
  });

  it("3. Handles Depeg Bank Run & Issuer Blacklist via redeemBasket(), releaseOrEarmark(), and claimFrozenCollateral()", async function () {
    const { bnusd, vault, mintRedeem, usdt, usdc, usdtFeed, pauseGuardian, alice, cleanWallet } = await deployFixture();

    await usdt.mint(alice.address, ethers.parseUnits("100", 18));
    await usdc.mint(alice.address, ethers.parseUnits("100", 6));
    await usdt.connect(alice).approve(await mintRedeem.getAddress(), ethers.MaxUint256);
    await usdc.connect(alice).approve(await mintRedeem.getAddress(), ethers.MaxUint256);

    await mintRedeem.connect(alice).mint(await usdt.getAddress(), ethers.parseUnits("100", 18));
    await mintRedeem.connect(alice).mint(await usdc.getAddress(), ethers.parseUnits("100", 6));

    // PauseGuardian pauses mint(), but NEVER blocks redeem()
    await mintRedeem.connect(pauseGuardian).pauseMint();
    await expect(
      mintRedeem.connect(alice).mint(await usdt.getAddress(), ethers.parseUnits("1", 18))
    ).to.be.revertedWithCustomError(mintRedeem, "MintIsPaused");

    // Simulate Tether blacklisting ReserveVault
    await usdt.setBlacklisted(await vault.getAddress(), true);
    expect(await vault.isVaultBlacklisted(await usdt.getAddress())).to.equal(true);
    expect(await mintRedeem.isBasketModeActive()).to.equal(true);

    // Single-asset redeem is blocked in Basket Mode to prevent draining healthy USDC
    await bnusd.connect(alice).approve(await mintRedeem.getAddress(), ethers.MaxUint256);
    await expect(
      mintRedeem.connect(alice).redeem(await usdc.getAddress(), ethers.parseUnits("100", 18), alice.address)
    ).to.be.revertedWithCustomError(mintRedeem, "BasketModeActive");

    // redeemBasket() transfers healthy 50 USDC immediately and earmarks 50 frozen USDT
    await mintRedeem.connect(alice).redeemBasket(ethers.parseUnits("100", 18), alice.address);
    expect(await usdc.balanceOf(alice.address)).to.equal(ethers.parseUnits("50", 6));
    expect(await vault.frozenClaims(alice.address, await usdt.getAddress())).to.equal(ethers.parseUnits("50", 18));

    // Once issuer lifts freeze, user claims earmarked USDT to a clean address
    await usdt.setBlacklisted(await vault.getAddress(), false);
    await mintRedeem.connect(alice).claimFrozenCollateral(await usdt.getAddress(), cleanWallet.address);
    expect(await usdt.balanceOf(cleanWallet.address)).to.equal(ethers.parseUnits("50", 18));

    // Also verify depeg triggers Basket Mode
    await usdtFeed.updateAnswer(95000000); // $0.95
    expect(await mintRedeem.isBasketModeActive()).to.equal(true);
  });

  it("4. P2PEscrow defeats Flaw 1 (Free-Wallet Ransom), Seller Walk-Away (zkTLS), UTR Replay, and Pending/Reversed UPI", async function () {
    const { bnusd, mintRedeem, usdt, escrow, alice, bob } = await deployFixture();

    // Seller (alice) mints 100 BNUSD; Buyer (bob) holds 0 BNUSD / 0 crypto deposit!
    await usdt.mint(alice.address, ethers.parseUnits("100", 18));
    await usdt.connect(alice).approve(await mintRedeem.getAddress(), ethers.MaxUint256);
    await mintRedeem.connect(alice).mint(await usdt.getAddress(), ethers.parseUnits("100", 18));
    await bnusd.connect(alice).approve(await escrow.getAddress(), ethers.MaxUint256);

    const vpaHash = ethers.keccak256(ethers.toUtf8Bytes("rahul@upi|salt1"));

    // --- Test A: Flaw 1 (Free-Wallet Ransom) ---
    await escrow.connect(alice).createOrder(ethers.parseUnits("10", 18), 100000, vpaHash);
    await escrow.connect(alice).createOrder(ethers.parseUnits("10", 18), 100000, vpaHash);
    await mine(1850, { interval: 1 }); // clear fixture's 48h timelock jump grace window at healthy 1s/block

    // 0-crypto Buyer locks order #1 with 0 deposit
    await escrow.connect(bob).lockOrder(1, bob.address);
    // Cannot lock a 2nd concurrent order
    await expect(escrow.connect(bob).lockOrder(2, bob.address)).to.be.revertedWithCustomError(
      escrow,
      "BuyerHasActiveOrder"
    );

    // Cannot reclaim before T_pay (15m) + T_reclaim_grace (5m) = 20m
    await mine(960, { interval: 1 }); // 16 mins at healthy 1s/block (dt/db = 1 <= 5)
    await expect(escrow.connect(alice).reclaimExpired(1)).to.be.revertedWithCustomError(
      escrow,
      "DeadlineNotReached"
    );

    // After 20m, Seller reclaims BNUSD and Buyer enters 1h cooldown
    await mine(300, { interval: 1 }); // +5 mins at healthy 1s/block
    await escrow.connect(alice).reclaimExpired(1);
    await expect(escrow.connect(bob).lockOrder(2, bob.address)).to.be.revertedWithCustomError(
      escrow,
      "BuyerInCooldown"
    );

    // --- Test B: Seller Walk-Away solved permissionlessly via zkTLS + UTR Replay blocked ---
    await mine(3605, { interval: 1 });
    await escrow.connect(bob).lockOrder(2, bob.address);
    const order2 = await escrow.orders(2);
    const utrHash = ethers.keccak256(ethers.toUtf8Bytes("432198765432"));
    await escrow.connect(bob).markPaid(2, utrHash);

    // Seller CANNOT reclaim after markPaid()
    await mine(1500, { interval: 1 });
    await expect(escrow.connect(alice).reclaimExpired(2)).to.be.revertedWithCustomError(escrow, "InvalidState");

    // Permissionless settleWithZkTls releases 10 BNUSD to bob WITHOUT Seller signature
    const coder = ethers.AbiCoder.defaultAbiCoder();
    const validProof = coder.encode(
      ["bool", "tuple(bytes32,bytes32,uint256,uint64,uint64,uint8)"],
      [true, [utrHash, vpaHash, 100000, order2.lockedAt + 60n, order2.shortOrderId, 1]] // 1 = SUCCESS_COMPLETED
    );
    await escrow.settleWithZkTls(2, validProof);
    expect(await bnusd.balanceOf(bob.address)).to.equal(ethers.parseUnits("10", 18));

    // UTR Replay on order #3 reverts
    await escrow.connect(alice).createOrder(ethers.parseUnits("10", 18), 100000, vpaHash);
    await escrow.connect(bob).lockOrder(3, bob.address);
    await expect(escrow.connect(bob).markPaid(3, utrHash)).to.be.revertedWithCustomError(escrow, "UtrAlreadyUsed");

    // --- Test C: PENDING -> HOLD_BANK_SETTLEMENT -> refundReversedUpi ---
    const utr2 = ethers.keccak256(ethers.toUtf8Bytes("998877665544"));
    const order3 = await escrow.orders(3);
    await escrow.connect(bob).markPaid(3, utr2);
    const pendingProof = coder.encode(
      ["bool", "tuple(bytes32,bytes32,uint256,uint64,uint64,uint8)"],
      [true, [utr2, vpaHash, 100000, order3.lockedAt + 30n, order3.shortOrderId, 2]] // 2 = PENDING_DEEMED
    );
    await escrow.reportBankPending(3, pendingProof);
    const revProof = coder.encode(
      ["bool", "tuple(bytes32,bytes32,uint256,uint64,uint64,uint8)"],
      [true, [utr2, vpaHash, 100000, order3.lockedAt + 30n, order3.shortOrderId, 3]] // 3 = FAILED_REVERSED
    );
    await escrow.refundReversedUpi(3, revProof);
    expect((await escrow.orders(3)).state).to.equal(6n); // EXPIRED_REFUNDED
  });

  it("5. RelayerForwarder executes 0-BNB gasless redeemWithPermit using sequential BNUSD nonces k / k+1 (M1 Advisory #2)", async function () {
    const { multisig, timelock, forwarder, bnusd, mintRedeem, usdt, usdtFeed, alice, relayer, feeTreasury } =
      await deployFixture();

    // Whitelist MintRedeem.redeemWithPermit on RelayerForwarder
    const selector = mintRedeem.interface.getFunction("redeemWithPermit")!.selector;
    await execViaTimelock(
      timelock,
      multisig,
      await forwarder.getAddress(),
      forwarder.interface.encodeFunctionData("setAllowedSelector", [await mintRedeem.getAddress(), selector, true])
    );
    await usdtFeed.updateAnswer(100000000);

    // Alice mints 50 BNUSD
    await usdt.mint(alice.address, ethers.parseUnits("50", 18));
    await usdt.connect(alice).approve(await mintRedeem.getAddress(), ethers.MaxUint256);
    await mintRedeem.connect(alice).mint(await usdt.getAddress(), ethers.parseUnits("50", 18));

    const chainId = (await ethers.provider.getNetwork()).chainId;
    const deadline = BigInt((await time.latest()) + 3600);
    const feeAmount = ethers.parseUnits("1", 18);
    const redeemAmount = ethers.parseUnits("49", 18);
    const nonceK = await bnusd.nonces(alice.address);

    const bnusdDomain = {
      name: "BlockNexa USD",
      version: "1",
      chainId,
      verifyingContract: await bnusd.getAddress(),
    };
    const permitTypes = {
      Permit: [
        { name: "owner", type: "address" },
        { name: "spender", type: "address" },
        { name: "value", type: "uint256" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    };

    // Permit nonce k -> spender = RelayerForwarder (for gas fee)
    const sigFee = ethers.Signature.from(
      await alice.signTypedData(bnusdDomain, permitTypes, {
        owner: alice.address,
        spender: await forwarder.getAddress(),
        value: feeAmount,
        nonce: nonceK,
        deadline,
      })
    );

    // Permit nonce k + 1 -> spender = MintRedeem (for redeemWithPermit)
    const sigRedeem = ethers.Signature.from(
      await alice.signTypedData(bnusdDomain, permitTypes, {
        owner: alice.address,
        spender: await mintRedeem.getAddress(),
        value: redeemAmount,
        nonce: nonceK + 1n,
        deadline,
      })
    );

    const callData = mintRedeem.interface.encodeFunctionData("redeemWithPermit", [
      await usdt.getAddress(),
      redeemAmount,
      alice.address,
      deadline,
      sigRedeem.v,
      sigRedeem.r,
      sigRedeem.s,
    ]);

    const req = {
      from: alice.address,
      to: await mintRedeem.getAddress(),
      value: 0n,
      gas: 500_000n,
      nonce: await forwarder.nonces(alice.address),
      deadline: Number(deadline),
      data: callData,
    };

    const fwdSig = await alice.signTypedData(
      {
        name: "BlockNexaRelayerForwarder",
        version: "1",
        chainId,
        verifyingContract: await forwarder.getAddress(),
      },
      {
        ForwardRequest: [
          { name: "from", type: "address" },
          { name: "to", type: "address" },
          { name: "value", type: "uint256" },
          { name: "gas", type: "uint256" },
          { name: "nonce", type: "uint256" },
          { name: "deadline", type: "uint48" },
          { name: "data", type: "bytes" },
        ],
      },
      req
    );

    // Relayer submits gasless transaction on Alice's behalf
    await forwarder.connect(relayer).executeWithFee(
      req,
      fwdSig,
      { gasToken: await bnusd.getAddress(), maxFee: feeAmount, deadline: Number(deadline) },
      { value: feeAmount, deadline, v: sigFee.v, r: sigFee.r, s: sigFee.s },
      feeAmount,
      feeTreasury.address
    );

    expect(await usdt.balanceOf(alice.address)).to.equal(redeemAmount);
    expect(await bnusd.balanceOf(feeTreasury.address)).to.equal(feeAmount);
  });

  it("6. ArbitratorRegistry enforces M2 Advisories #3 & #4 (bond > 2*val/quorum & deterministic appealBond refund)", async function () {
    const { bnusd, mintRedeem, usdt, arbRegistry, escrow, alice, bob, jurorSigners } = await deployFixture();

    // Mint BNUSD for Seller & 5 Jurors
    await usdt.mint(alice.address, ethers.parseUnits("10000", 18));
    await usdt.connect(alice).approve(await mintRedeem.getAddress(), ethers.MaxUint256);
    await mintRedeem.connect(alice).mint(await usdt.getAddress(), ethers.parseUnits("10000", 18));

    for (const j of jurorSigners) {
      await bnusd.connect(alice).transfer(j.address, ethers.parseUnits("1500", 18));
      await bnusd.connect(j).approve(await arbRegistry.getAddress(), ethers.MaxUint256);
      await arbRegistry.connect(j).stakeAsJuror(ethers.parseUnits("1500", 18));
    }

    await bnusd.connect(alice).approve(await escrow.getAddress(), ethers.MaxUint256);
    const vpaHash = ethers.keccak256(ethers.toUtf8Bytes("seller@upi|s2"));
    await escrow.connect(alice).createOrder(ethers.parseUnits("100", 18), 1000000, vpaHash);
    await escrow.connect(bob).lockOrder(1, bob.address);
    await escrow.connect(bob).markPaid(1, ethers.keccak256(ethers.toUtf8Bytes("555566667777")));

    await time.increase(31 * 60);
    await mine(200);
    await escrow.connect(bob).escalateDispute(1, ethers.keccak256(ethers.toUtf8Bytes("evidence-1")));

    // 3 jurors commit & reveal for Buyer; 2 jurors abstain (slashed)
    const assigned = await arbRegistry.getDisputeJurors(1);
    const salt = ethers.keccak256(ethers.toUtf8Bytes("vote-salt"));
    for (let i = 0; i < 3; i++) {
      const juror = jurorSigners.find((s) => s.address === assigned[i])!;
      const commit = ethers.keccak256(
        ethers.AbiCoder.defaultAbiCoder().encode(
          ["uint256", "address", "bool", "bytes32"],
          [1, juror.address, true, salt]
        )
      );
      await arbRegistry.connect(juror).commitVote(1, commit);
    }
    await time.increase(24 * 3600 + 1);
    for (let i = 0; i < 3; i++) {
      const juror = jurorSigners.find((s) => s.address === assigned[i])!;
      await arbRegistry.connect(juror).revealVote(1, true, salt);
    }
    await time.increase(24 * 3600 + 1);
    await arbRegistry.tallyInitialVote(1);

    // Appellant (alice) files appeal with 20 BNUSD bond, then redrawQuorumOrFallback refunds bond (M2 Advisory #3)
    const appealBond = ethers.parseUnits("20", 18);
    await bnusd.connect(alice).approve(await arbRegistry.getAddress(), appealBond);
    const balBefore = await bnusd.balanceOf(alice.address);
    await arbRegistry.connect(alice).fileAppeal(1, appealBond);
    await arbRegistry.redrawQuorumOrFallback(1);
    expect(await bnusd.balanceOf(alice.address)).to.equal(balBefore);
  });

  it("7. PQGuard verifies real Keccak-256 WOTS+ Merkle signature, triggers QuantumFreeze, blocks ECDSA, and executes PQ fallback (M3 Advisories #5 & #6)", async function () {
    const { multisig, timelock, pqGuard, kp0, kp1, kp2, tree, mintRedeem } = await deployFixture();

    // 1. Trigger QuantumFreeze using WOTS+ leaf #0
    const digest0 = await pqGuard.computeActionDigest(1, 0, 0, 0, ethers.keccak256(ethers.toUtf8Bytes("QUANTUM_FREEZE")));
    const sig0 = signWots(kp0.sk, digest0);
    await pqGuard.triggerQuantumFreeze(0, sig0, tree.getProof(0));

    expect(await timelock.ecdsaAdminsFrozen()).to.equal(true);
    expect(await pqGuard.isLeafUsed(1, 0)).to.equal(true);

    // Replaying leaf #0 reverts (LeafAlreadyUsed)
    await expect(pqGuard.triggerQuantumFreeze(0, sig0, tree.getProof(0))).to.be.revertedWithCustomError(
      pqGuard,
      "LeafAlreadyUsed"
    );

    // Compromised ECDSA multisig is now blocked from TimelockGovernance
    const setFeesData = mintRedeem.interface.encodeFunctionData("setFees", [10, 10]);
    const salt = ethers.keccak256(ethers.toUtf8Bytes("pq-recovery"));
    await expect(
      timelock.connect(multisig).schedule(await mintRedeem.getAddress(), 0, setFeesData, salt, 48 * 3600)
    ).to.be.revertedWithCustomError(timelock, "UnauthorizedProposerOrExecutor");

    // M3 Advisory #6: PQGuard schedules & executes recovery operation via WOTS+ leaves #1 & #2
    const target = await mintRedeem.getAddress();
    const delay = 48n * 3600n;
    const schedPayload = ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(
        ["address", "uint256", "bytes32", "bytes32", "uint256"],
        [target, 0, ethers.keccak256(setFeesData), salt, delay]
      )
    );
    const digest1 = await pqGuard.computeActionDigest(1, 1, 4, 1, schedPayload);
    await pqGuard.scheduleTimelockFallback(target, 0, setFeesData, salt, delay, 1, signWots(kp1.sk, digest1), tree.getProof(1));

    await time.increase(Number(delay) + 1);

    const execPayload = ethers.keccak256(
      ethers.AbiCoder.defaultAbiCoder().encode(
        ["address", "uint256", "bytes32", "bytes32"],
        [target, 0, ethers.keccak256(setFeesData), salt]
      )
    );
    const digest2 = await pqGuard.computeActionDigest(1, 2, 5, 2, execPayload);
    await pqGuard.executeTimelockFallback(target, 0, setFeesData, salt, 2, signWots(kp2.sk, digest2), tree.getProof(2));

    expect(await mintRedeem.mintFeeBps()).to.equal(10n);
    expect(await mintRedeem.redeemFeeBps()).to.equal(10n);
  });

  it("8. Proves permanent MintRedeem immutability (zero migration backdoor) & permanent OracleRouter feed lock", async function () {
    const { multisig, timelock, bnusd, vault, oracleRouter, usdt, usdtFeed, alice } = await deployFixture();

    // 1. Re-initializing MintRedeem on BNUSD or ReserveVault is permanently impossible
    await expect(bnusd.initializeMintRedeem(alice.address)).to.be.revertedWithCustomError(bnusd, "AlreadyInitialized");
    await expect(vault.initializeMintRedeem(alice.address)).to.be.revertedWithCustomError(vault, "AlreadyInitialized");

    // 2. OracleRouter rejects bogus/manipulated initial feed ($0.50) even via Timelock
    const bogusFeed = await (await ethers.getContractFactory("MockV3Aggregator")).deploy(8, 50000000);
    const badFeedData = oracleRouter.interface.encodeFunctionData("setFeedConfig", [
      await usdt.getAddress(),
      await bogusFeed.getAddress(),
      ethers.ZeroAddress,
      86700,
      0,
    ]);
    const saltBad = ethers.keccak256(ethers.toUtf8Bytes("bad-feed"));
    await timelock.connect(multisig).schedule(await oracleRouter.getAddress(), 0, badFeedData, saltBad, 48 * 3600);
    await time.increase(48 * 3600 + 1);
    await bogusFeed.updateAnswer(50000000);
    await expect(
      timelock.connect(multisig).execute(await oracleRouter.getAddress(), 0, badFeedData, saltBad)
    ).to.be.revertedWithCustomError(timelock, "ExecutionFailed");

    // 3. Locking a feed permanently prevents ANY future governance replacement
    await execViaTimelock(
      timelock,
      multisig,
      await oracleRouter.getAddress(),
      oracleRouter.interface.encodeFunctionData("lockFeedPermanently", [await usdt.getAddress()])
    );
    await usdtFeed.updateAnswer(100000000);
    const replaceData = oracleRouter.interface.encodeFunctionData("setFeedConfig", [
      await usdt.getAddress(),
      await usdtFeed.getAddress(),
      ethers.ZeroAddress,
      86700,
      0,
    ]);
    const saltReplace = ethers.keccak256(ethers.toUtf8Bytes("replace-locked"));
    await timelock.connect(multisig).schedule(await oracleRouter.getAddress(), 0, replaceData, saltReplace, 48 * 3600);
    await time.increase(48 * 3600 + 1);
    await usdtFeed.updateAnswer(100000000);
    await expect(
      timelock.connect(multisig).execute(await oracleRouter.getAddress(), 0, replaceData, saltReplace)
    ).to.be.revertedWithCustomError(timelock, "ExecutionFailed");
  });
});
