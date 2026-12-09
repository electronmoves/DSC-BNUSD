import {
  BrowserProvider,
  Contract,
  JsonRpcProvider,
  Signature,
  ZeroAddress,
  formatUnits,
  getAddress,
  hexlify,
  isAddress,
  keccak256,
  parseUnits,
  randomBytes,
  toUtf8Bytes,
} from "ethers";

const env = typeof import.meta !== "undefined" && import.meta.env ? import.meta.env : {};

export const CHAIN_ID = BigInt(env.VITE_CHAIN_ID || "97");
export const IS_LOCAL = CHAIN_ID === 31337n;
export const NETWORK_LABEL = IS_LOCAL ? "LOCAL HARDHAT · 31337" : "BSC TESTNET · 97";
export const EXPLORER = env.VITE_EXPLORER_URL || "https://testnet.bscscan.com";
export const RPC =
  env.VITE_RPC_URL ||
  (IS_LOCAL ? "http://127.0.0.1:8545" : "https://data-seed-prebsc-1-s1.bnbchain.org:8545");

export const CONFIG = {
  token: env.VITE_TOKEN_ADDRESS || "",
  vault: env.VITE_VAULT_ADDRESS || "",
  engine: env.VITE_ENGINE_ADDRESS || "",
  oracle: env.VITE_ORACLE_ADDRESS || "",
  escrow: env.VITE_ESCROW_ADDRESS || "",
};

export const OPTIONAL_CONFIG = {
  timelock: env.VITE_TIMELOCK_ADDRESS || "",
  pqGuard: env.VITE_PQGUARD_ADDRESS || "",
  forwarder: env.VITE_FORWARDER_ADDRESS || "",
};

export const STATE_NAMES = [
  "Open",
  "Reserved",
  "Payment claimed",
  "Bank settlement hold",
  "Disputed",
  "Settled",
  "Refunded",
  "Cancelled",
  "Resolved to buyer",
  "Resolved to seller",
];

export const ABI = {
  token: [
    "function totalSupply() view returns (uint256)",
    "function name() view returns (string)",
    "function symbol() view returns (string)",
    "function decimals() view returns (uint8)",
    "function balanceOf(address) view returns (uint256)",
    "function allowance(address,address) view returns (uint256)",
    "function nonces(address) view returns (uint256)",
    "function approve(address,uint256) returns (bool)",
    "function transfer(address,uint256) returns (bool)",
    "function mintRedeem() view returns (address)",
  ],
  vault: [
    "function mintRedeem() view returns (address)",
    "function accountingReserve(address) view returns (uint256)",
    "function effectiveReserve(address) view returns (uint256)",
    "function totalFrozenClaims(address) view returns (uint256)",
    "function frozenClaims(address,address) view returns (uint256)",
    "function isVaultBlacklisted(address) view returns (bool)",
    "function excessDonation(address) view returns (uint256)",
  ],
  engine: [
    "function bnusd() view returns (address)",
    "function vault() view returns (address)",
    "function oracleRouter() view returns (address)",
    "function getCollateralCount() view returns (uint256)",
    "function collateralList(uint256) view returns (address)",
    "function collaterals(address) view returns (bool enabled,uint8 decimals,uint16 capBps,bool frozenLatched)",
    "function totalLiquidCollateralValue18() view returns (uint256)",
    "function isBasketModeActive() view returns (bool)",
    "function solvencyRatioBps() view returns (uint256)",
    "function mintPaused() view returns (bool)",
    "function mintFeeBps() view returns (uint16)",
    "function redeemFeeBps() view returns (uint16)",
    "function mint(address,uint256) returns (uint256)",
    "function redeem(address,uint256,address) returns (uint256)",
    "function redeemWithPermit(address,uint256,address,uint256,uint8,bytes32,bytes32) returns (uint256)",
    "function redeemBasket(uint256,address)",
    "function redeemBasketWithPermit(uint256,address,uint256,uint8,bytes32,bytes32)",
    "function claimFrozenCollateral(address,address) returns (uint256)",
  ],
  oracle: [
    "function getSafePrice(address) view returns (uint256 price18,bool isHealthy,bool isDepegged)",
    "function feeds(address) view returns (address primaryFeed,address secondaryFeed,uint32 maxStalenessPrimary,uint32 maxStalenessSecondary,bool configured,bool permanentlyLocked)",
  ],
  escrow: [
    "function bnusd() view returns (address)",
    "function nextOrderId() view returns (uint256)",
    "function maxOrderValueBnusd() view returns (uint256)",
    "function newEscrowPaused() view returns (bool)",
    "function postOutageGraceEnd() view returns (uint64)",
    "function orders(uint256) view returns (uint256 orderId,uint64 shortOrderId,address seller,address buyer,address buyerRecipient,uint256 amountBnusd,uint256 amountInrPaise,bytes32 sellerVpaHash,address pinnedZkTlsVerifier,uint8 state,uint64 createdAt,uint64 lockedAt,uint64 paymentDeadline,uint64 sellerReclaimAt,uint64 paidMarkedAt,uint64 confirmDeadline,uint64 bankHoldDeadline,bytes32 utrHash,uint256 disputeId)",
    "function createOrder(uint256,uint256,bytes32) returns (uint256)",
    "function lockOrder(uint256,address)",
    "function markPaid(uint256,bytes32)",
    "function sellerRelease(uint256)",
    "function cancelOrder(uint256)",
    "function reclaimExpired(uint256)",
    "function escalateDispute(uint256,bytes32) returns (uint256)",
    "function claimDisputePayout(uint256)",
  ],
  timelock: [
    "function MIN_DELAY() view returns (uint256)",
    "function ecdsaMultisig() view returns (address)",
    "function pqGuard() view returns (address)",
    "function ecdsaAdminsFrozen() view returns (bool)",
  ],
  pqGuard: [
    "function merkleRoot() view returns (bytes32)",
    "function rootEpoch() view returns (uint32)",
    "function pqNonce() view returns (uint64)",
    "function activePQVerifier() view returns (address)",
  ],
};

const isValidNonZero = (x) => Boolean(x && isAddress(x) && getAddress(x) !== ZeroAddress);

export const configured = Object.values(CONFIG).every(isValidNonZero);
export const rpc = new JsonRpcProvider(RPC);
const same = (a, b) => getAddress(a) === getAddress(b);

export function contracts(runner) {
  if (!configured) {
    throw Error("Configure all five deployed contract addresses in network-web/.env.local first.");
  }
  return Object.fromEntries(
    Object.keys(CONFIG).map((key) => [key, new Contract(CONFIG[key], ABI[key], runner)])
  );
}

export async function verifyDeployment(runner = rpc) {
  if (!configured) {
    throw Error("No complete deployment manifest. Configure network-web/.env.local with deployed addresses.");
  }
  const net = await runner.getNetwork();
  if (net.chainId !== CHAIN_ID) {
    throw Error(`Wrong network: expected chainId ${CHAIN_ID} (${NETWORK_LABEL}).`);
  }
  const codes = await Promise.all(Object.values(CONFIG).map((a) => runner.getCode(a)));
  if (codes.some((c) => c === "0x")) {
    throw Error("One or more configured contract addresses have no deployed bytecode.");
  }
  const c = contracts(runner);
  const [tokenEngine, vaultEngine, token, vault, oracle, escrowToken, decimals] = await Promise.all([
    c.token.mintRedeem(),
    c.vault.mintRedeem(),
    c.engine.bnusd(),
    c.engine.vault(),
    c.engine.oracleRouter(),
    c.escrow.bnusd(),
    c.token.decimals(),
  ]);
  if (
    !same(tokenEngine, CONFIG.engine) ||
    !same(vaultEngine, CONFIG.engine) ||
    !same(token, CONFIG.token) ||
    !same(vault, CONFIG.vault) ||
    !same(oracle, CONFIG.oracle) ||
    !same(escrowToken, CONFIG.token) ||
    decimals !== 18n
  ) {
    throw Error("Contract wiring mismatch detected; writes are disabled for safety.");
  }
  return c;
}

async function readOptionalSecurity(at) {
  const result = { timelock: null, pqGuard: null };
  if (isValidNonZero(OPTIONAL_CONFIG.timelock)) {
    try {
      const tl = new Contract(OPTIONAL_CONFIG.timelock, ABI.timelock, rpc);
      const [minDelay, multisig, pqGuard, frozen] = await Promise.all([
        tl.MIN_DELAY(at),
        tl.ecdsaMultisig(at),
        tl.pqGuard(at),
        tl.ecdsaAdminsFrozen(at),
      ]);
      result.timelock = { address: OPTIONAL_CONFIG.timelock, minDelay, multisig, pqGuard, frozen };
    } catch {
      // Optional probe failure never blocks core reads
    }
  }
  if (isValidNonZero(OPTIONAL_CONFIG.pqGuard)) {
    try {
      const pq = new Contract(OPTIONAL_CONFIG.pqGuard, ABI.pqGuard, rpc);
      const [merkleRoot, rootEpoch, pqNonce, activePQVerifier] = await Promise.all([
        pq.merkleRoot(at),
        pq.rootEpoch(at),
        pq.pqNonce(at),
        pq.activePQVerifier(at),
      ]);
      result.pqGuard = { address: OPTIONAL_CONFIG.pqGuard, merkleRoot, rootEpoch, pqNonce, activePQVerifier };
    } catch {
      // Optional probe failure never blocks core reads
    }
  }
  return result;
}

export async function snapshot(account) {
  const c = await verifyDeployment();
  const blockTag = await rpc.getBlockNumber();
  const block = await rpc.getBlock(blockTag);
  const at = { blockTag };

  const [
    supply,
    value,
    basket,
    paused,
    mintFee,
    redeemFee,
    count,
    symbol,
    name,
    escrowPaused,
    maxOrder,
    nextOrder,
    security,
  ] = await Promise.all([
    c.token.totalSupply(at),
    c.engine.totalLiquidCollateralValue18(at),
    c.engine.isBasketModeActive(at),
    c.engine.mintPaused(at),
    c.engine.mintFeeBps(at),
    c.engine.redeemFeeBps(at),
    c.engine.getCollateralCount(at),
    c.token.symbol(at),
    c.token.name(at),
    c.escrow.newEscrowPaused(at),
    c.escrow.maxOrderValueBnusd(at),
    c.escrow.nextOrderId(at),
    readOptionalSecurity(at),
  ]);

  if (count > 64n) throw Error("Collateral list exceeds this frontend's safety limit.");

  const assets = await Promise.all(
    Array.from({ length: Number(count) }, async (_, i) => {
      const address = await c.engine.collateralList(i, at);
      const t = new Contract(address, ABI.token, rpc);
      const [
        cfg,
        label,
        actual,
        accounted,
        effective,
        frozen,
        userFrozenClaim,
        blacklisted,
        price,
        feedMeta,
        held,
      ] = await Promise.all([
        c.engine.collaterals(address, at),
        t.symbol(at),
        t.balanceOf(CONFIG.vault, at),
        c.vault.accountingReserve(address, at),
        c.vault.effectiveReserve(address, at),
        c.vault.totalFrozenClaims(address, at),
        account ? c.vault.frozenClaims(account, address, at) : 0n,
        c.vault.isVaultBlacklisted(address, at),
        c.oracle.getSafePrice(address, at),
        c.oracle.feeds(address, at),
        account ? t.balanceOf(account, at) : 0n,
      ]);
      return {
        address,
        label,
        enabled: cfg.enabled,
        decimals: Number(cfg.decimals),
        capBps: cfg.capBps,
        frozenLatched: cfg.frozenLatched,
        actual,
        accounted,
        effective,
        frozen,
        userFrozenClaim,
        blacklisted,
        price: price.price18,
        healthy: price.isHealthy,
        depegged: price.isDepegged,
        permanentlyLocked: Boolean(feedMeta.permanentlyLocked),
        held,
      };
    })
  );

  const balance = account ? await c.token.balanceOf(account, at) : null;
  const gas = account ? await rpc.getBalance(account, blockTag) : null;

  return {
    blockTag,
    timestamp: block.timestamp,
    supply,
    value,
    basket,
    paused,
    mintFee,
    redeemFee,
    symbol,
    name,
    assets,
    balance,
    gas,
    escrowPaused,
    maxOrder,
    nextOrder,
    security,
  };
}

export function units(v, d = 18) {
  return v == null ? "—" : formatUnits(v, d);
}

export function pretty(v, d = 18, max = 4) {
  if (v == null) return "—";
  const s = units(v, d);
  const [whole, frac = ""] = s.split(".");
  const short = frac.slice(0, max).replace(/0+$/, "");
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (short ? "." + short : "");
}

export function amount(input, decimals = 18) {
  if (!/^\d+(\.\d+)?$/.test(input.trim())) throw Error("Enter a positive decimal amount.");
  const n = parseUnits(input.trim(), decimals);
  if (n <= 0n) throw Error("Amount must be positive.");
  return n;
}

export function ceilFee(n, bps) {
  return (n * BigInt(bps) + 9999n) / 10000n;
}

export function quoteMint(n, asset, bps) {
  const fee = ceilFee(n, bps);
  const price = asset.price < 10n ** 18n ? asset.price : 10n ** 18n;
  return ((n - fee) * 10n ** BigInt(18 - asset.decimals) * price) / 10n ** 18n;
}

export function quoteRedeem(n, asset, bps) {
  const price = asset.price > 10n ** 18n ? asset.price : 10n ** 18n;
  const gross = (n * 10n ** 18n) / price / 10n ** BigInt(18 - asset.decimals);
  return gross - ceilFee(gross, bps);
}

export function shortAddress(a) {
  return a ? a.slice(0, 6) + "…" + a.slice(-4) : "—";
}

export function hashTestReference(s) {
  return keccak256(toUtf8Bytes(s));
}

export function mockPayee() {
  return hashTestReference("TEST-ONLY:" + hexlify(randomBytes(32)));
}

export function mockReference() {
  return Array.from(randomBytes(12), (v) => String(v % 10)).join("");
}

export function normalizeAddress(v) {
  if (!isAddress(v) || getAddress(v) === ZeroAddress) {
    throw Error("Enter a valid nonzero wallet address.");
  }
  return getAddress(v);
}

export function injected() {
  if (!window.ethereum) {
    throw Error("Install or open a Web3 wallet such as MetaMask or Trust Wallet.");
  }
  return window.ethereum;
}

export async function connectWallet() {
  const e = injected();
  const accounts = await e.request({ method: "eth_requestAccounts" });
  if (!accounts.length) throw Error("No wallet account selected.");
  return getAddress(accounts[0]);
}

export async function switchTargetChain() {
  const e = injected();
  const hexChainId = "0x" + CHAIN_ID.toString(16);
  try {
    await e.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hexChainId }] });
  } catch (err) {
    if (Number(err.code) !== 4902) throw err;
    await e.request({
      method: "wallet_addEthereumChain",
      params: [
        IS_LOCAL
          ? {
              chainId: hexChainId,
              chainName: "Hardhat Local",
              nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 },
              rpcUrls: [RPC],
            }
          : {
              chainId: hexChainId,
              chainName: "BNB Smart Chain Testnet",
              nativeCurrency: { name: "Test BNB", symbol: "tBNB", decimals: 18 },
              rpcUrls: [RPC],
              blockExplorerUrls: [EXPLORER],
            },
      ],
    });
  }
}

/**
 * 1-click MetaMask / Trust Wallet token import (EIP-747 wallet_watchAsset).
 */
export async function watchBnusdAsset(symbol = "BNUSD") {
  if (!isValidNonZero(CONFIG.token)) {
    throw Error("Configure VITE_TOKEN_ADDRESS before adding the token to your wallet.");
  }
  const e = injected();
  return e.request({
    method: "wallet_watchAsset",
    params: {
      type: "ERC20",
      options: {
        address: getAddress(CONFIG.token),
        symbol: symbol.slice(0, 11),
        decimals: 18,
      },
    },
  });
}

export async function signerContext(expected) {
  const e = injected();
  if (BigInt(await e.request({ method: "eth_chainId" })) !== CHAIN_ID) {
    throw Error(`Switch wallet to ${NETWORK_LABEL} first.`);
  }
  const accounts = await e.request({ method: "eth_accounts" });
  if (!accounts.length || !same(accounts[0], expected)) {
    throw Error("Wallet account changed. Reconnect before continuing.");
  }
  const provider = new BrowserProvider(e);
  const signer = await provider.getSigner(expected);
  const read = await verifyDeployment(provider);
  return { signer, c: contracts(signer), read };
}

export async function signBnusdPermit(expected, spender, value, onStatus) {
  const { signer, read } = await signerContext(expected);
  const [name, nonce] = await Promise.all([read.token.name(), read.token.nonces(expected)]);
  const deadline = BigInt(Math.floor(Date.now() / 1000) + 1800);
  onStatus("Sign the free EIP-2612 permit in your wallet (no approval gas needed).");
  const sigHex = await signer.signTypedData(
    {
      name,
      version: "1",
      chainId: CHAIN_ID,
      verifyingContract: getAddress(CONFIG.token),
    },
    {
      Permit: [
        { name: "owner", type: "address" },
        { name: "spender", type: "address" },
        { name: "value", type: "uint256" },
        { name: "nonce", type: "uint256" },
        { name: "deadline", type: "uint256" },
      ],
    },
    { owner: expected, spender: getAddress(spender), value, nonce, deadline }
  );
  const { v, r, s } = Signature.from(sigHex);
  return { deadline, v, r, s };
}

export async function sendChecked(contract, method, args, onStatus) {
  await contract[method].staticCall(...args);
  onStatus("Confirm the transaction in your wallet.");
  const tx = await contract[method](...args);
  onStatus("Submitted: " + tx.hash);
  const receipt = await tx.wait();
  if (!receipt || receipt.status !== 1) throw Error("Transaction did not succeed.");
  return tx.hash;
}

export async function approveExact(expected, token, spender, n, onStatus) {
  const { signer } = await signerContext(expected);
  const t = new Contract(token, ABI.token, signer);
  const current = await t.allowance(expected, spender);
  if (current === n) return;
  if (current !== 0n) {
    onStatus("Resetting existing allowance to zero.");
    await sendChecked(t, "approve", [spender, 0n], onStatus);
  }
  onStatus("Approve only the exact requested amount.");
  await sendChecked(t, "approve", [spender, n], onStatus);
}

export async function readOrder(id) {
  const c = await verifyDeployment();
  const next = await c.escrow.nextOrderId();
  if (id <= 0n || id >= next) throw Error("Order does not exist.");
  return c.escrow.orders(id);
}

export async function recentOrders(next) {
  const c = await verifyDeployment();
  const ids = [];
  for (let i = next - 1n; i > 0n && ids.length < 12; i--) ids.push(i);
  return Promise.all(ids.map((i) => c.escrow.orders(i)));
}

export function displayError(e) {
  return e?.shortMessage || e?.reason || e?.message || "Request failed.";
}
