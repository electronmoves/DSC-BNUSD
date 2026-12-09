import {
  BrowserProvider,
  Contract,
  Interface,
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
if (![97n,31337n].includes(CHAIN_ID)) throw Error("Only BSC Testnet (97) or local Hardhat (31337) are supported by this development build.");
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
    "function initializer() view returns (address)",
    "function mintRedeem() view returns (address)",
    "error BackingShortfall(address token,uint256 expected,uint256 actual)",
    "error InsufficientAccountingReserve(address token,uint256 requested,uint256 available)",
    "error UnregisteredCollateral(address token)",
    "error NoFrozenClaim(address user,address token)",
    "event MintRedeemPermanentlyBound(address indexed mintRedeem)",
    "event CollateralRegistered(address indexed token)",
    "event CollateralDeposited(address indexed token,uint256 amount,uint256 newAccountingReserve)",
    "event CollateralReleased(address indexed token,address indexed recipient,uint256 amount)",
    "event FrozenClaimRecorded(address indexed recipient,address indexed token,uint256 amount)",
    "event FrozenClaimReleased(address indexed user,address indexed cleanTo,address indexed token,uint256 amount)",
    "function accountingReserve(address) view returns (uint256)",
    "function effectiveReserve(address) view returns (uint256)",
    "function totalFrozenClaims(address) view returns (uint256)",
    "function frozenClaims(address,address) view returns (uint256)",
    "function isVaultBlacklisted(address) view returns (bool)",
    "function excessDonation(address) view returns (uint256)",
  ],
  engine: [
    "error MintIsPaused()",
    "error OracleUnhealthy(address token)",
    "error CollateralFrozen(address token)",
    "error CollateralDepeggedForMint(address token,uint256 price18)",
    "error BasketModeActive()",
    "error AmountBelowMinimum(uint256 amount,uint256 minimum)",
    "error SolvencyInvariantViolated(uint256 collateralVal18,uint256 supply)",
    "error ZeroOutput()",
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

const coreKeys = ["token","vault","engine","oracle"];
export const configured = coreKeys.every(k=>isValidNonZero(CONFIG[k]));
export const rpc = new JsonRpcProvider(RPC);
const same = (a, b) => getAddress(a) === getAddress(b);

export function contracts(runner) {
  if (!configured) {
    throw Error("Configure the four core contract addresses in network-web/.env.local first.");
  }
  return Object.fromEntries(
    Object.keys(CONFIG).filter(key=>isValidNonZero(CONFIG[key])).map((key) => [key, new Contract(CONFIG[key], ABI[key], runner)])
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
  const codes = await Promise.all(coreKeys.map(k => runner.getCode(CONFIG[k])));
  if (codes.some((c) => c === "0x")) {
    throw Error("One or more configured contract addresses have no deployed bytecode.");
  }
  const c = contracts(runner);
  const [tokenEngine, vaultEngine, token, vault, oracle, decimals] = await Promise.all([
    c.token.mintRedeem(),
    c.vault.mintRedeem(),
    c.engine.bnusd(),
    c.engine.vault(),
    c.engine.oracleRouter(),
    c.token.decimals(),
  ]);
  if (
    !same(tokenEngine, CONFIG.engine) ||
    !same(vaultEngine, CONFIG.engine) ||
    !same(token, CONFIG.token) ||
    !same(vault, CONFIG.vault) ||
    !same(oracle, CONFIG.oracle) ||
    decimals !== 18n
  ) {
    throw Error("Contract wiring mismatch detected; writes are disabled for safety.");
  }
  return c;
}

export async function verifyEscrow(c){if(!c.escrow||await (c.escrow.runner.provider || c.escrow.runner).getCode(CONFIG.escrow)==="0x"||!same(await c.escrow.bnusd(),CONFIG.token))throw Error("Escrow not configured or token mismatch.");return c.escrow;}
async function readEscrow(at,c){try{const e=await verifyEscrow(c);const [paused,max,next]=await Promise.all([e.newEscrowPaused(at),e.maxOrderValueBnusd(at),e.nextOrderId(at)]);return {paused,max,next};}catch{return {paused:true,max:0n,next:1n};}}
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
    escrowState,
    initializer,
    bound,
    tokenBound,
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
    readEscrow(at,c),
    c.vault.initializer(at),
    c.vault.mintRedeem(at),
    c.token.mintRedeem(at),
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
        donation,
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
        c.vault.excessDonation(address, at),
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
        donation,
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
    account, initializer, bound, tokenBound,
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
    escrowPaused: escrowState.paused,
    maxOrder: escrowState.max,
    nextOrder: escrowState.next,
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
  if(BigInt(await e.request({method:"eth_chainId"}))!==CHAIN_ID)throw Error("Switch to the configured development network before adding a token.");
  await verifyDeployment(new BrowserProvider(e));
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
  let { signer } = await signerContext(expected);
  let t = new Contract(token, ABI.token, signer);
  const current = await t.allowance(expected, spender);
  if (current === n) return;
  if (current !== 0n) {
    onStatus("Resetting existing allowance to zero.");
    await sendChecked(t, "approve", [spender, 0n], onStatus);
  }
  ({signer}=await signerContext(expected));
  t=new Contract(token,ABI.token,signer);
  onStatus("Approve only the exact requested amount.");
  await sendChecked(t, "approve", [spender, n], onStatus);
}

export async function readOrder(id) {
  const c = await verifyDeployment();
  await verifyEscrow(c);
  const next = await c.escrow.nextOrderId();
  if (id <= 0n || id >= next) throw Error("Order does not exist.");
  return c.escrow.orders(id);
}

export async function recentOrders(next) {
  const c = await verifyDeployment();
  await verifyEscrow(c);
  const ids = [];
  for (let i = next - 1n; i > 0n && ids.length < 12; i--) ids.push(i);
  return Promise.all(ids.map((i) => c.escrow.orders(i)));
}

export function displayError(e) {
  if(e?.code==='ACTION_REJECTED'||e?.code===4001)return 'Wallet request declined. Review any approvals from earlier steps before retrying.';
  const messages={BackingShortfall:'Actual vault holdings cannot cover recorded liabilities. Inspect reserves.',InsufficientAccountingReserve:'Requested collateral exceeds the effective reserve.',UnregisteredCollateral:'Asset is not registered in the vault.',NoFrozenClaim:'No current claim for this wallet and collateral.',MintIsPaused:'New issuance is paused.',OracleUnhealthy:'Price feed unavailable or stale.',CollateralFrozen:'Collateral is restricted.',CollateralDepeggedForMint:'Collateral is outside the minting price band.',BasketModeActive:'Review basket redemption instead.',AmountBelowMinimum:'Amount is below the contract minimum.',SolvencyInvariantViolated:'Engine solvency check failed.',ZeroOutput:'The transaction would produce no output.'};
  for(const raw of [e?.data,e?.error?.data,e?.info?.error?.data,e?.info?.error?.data?.data])if(typeof raw==='string')for(const abi of [ABI.vault,ABI.engine]){try{const n=new Interface(abi).parseError(raw)?.name;if(messages[n])return messages[n];}catch{}}
  if(messages[e?.revert?.name])return messages[e.revert.name];
  return String(e?.shortMessage||e?.reason||e?.message||'Request failed.').slice(0,500);
}

export const VAULT_EVENTS=['MintRedeemPermanentlyBound','CollateralRegistered','CollateralDeposited','CollateralReleased','FrozenClaimRecorded','FrozenClaimReleased'];
const vaultIface=new Interface(ABI.vault);
const rawStart=env.VITE_VAULT_DEPLOYMENT_BLOCK||'';
export const VAULT_START=/^\d+$/.test(rawStart)&&Number.isSafeInteger(Number(rawStart))?Number(rawStart):null;
export async function vaultEvents(end,kind='All'){await verifyDeployment();if(VAULT_START===null)throw Error('Set VITE_VAULT_DEPLOYMENT_BLOCK to enable the audit ledger.');const tip=await rpc.getBlockNumber(),to=Math.min(end??tip,tip),from=Math.max(VAULT_START,to-999);if(to<from)throw Error('No blocks in the configured range.');const names=kind==='All'?VAULT_EVENTS:[kind];if(names.some(n=>!VAULT_EVENTS.includes(n)))throw Error('Unknown event filter.');const logs=await rpc.getLogs({address:CONFIG.vault,fromBlock:from,toBlock:to,topics:[names.map(n=>vaultIface.getEvent(n).topicHash)]});const selected=logs.sort((a,b)=>b.blockNumber-a.blockNumber||b.index-a.index).slice(0,100),times=new Map();await Promise.all([...new Set(selected.map(l=>l.blockNumber))].map(async n=>{times.set(n,(await rpc.getBlock(n))?.timestamp)}));return {from,to,truncated:logs.length>selected.length,rows:selected.map(l=>{const p=vaultIface.parseLog(l);return {name:p.name,token:p.args.token||null,amount:p.args.amount??null,recipient:p.args.recipient||p.args.cleanTo||p.args.mintRedeem||null,hash:l.transactionHash,block:l.blockNumber,index:l.index,timestamp:times.get(l.blockNumber)};})};}
export async function bindingEvidence(){if(VAULT_START===null)throw Error('Set the vault deployment block to locate the binding event.');const c=await verifyDeployment(),bound=await c.vault.mintRedeem(),tip=await rpc.getBlockNumber();for(let from=VAULT_START;from<=Math.min(tip,VAULT_START+9999);from+=1000){const logs=await rpc.getLogs({address:CONFIG.vault,fromBlock:from,toBlock:Math.min(tip,VAULT_START+9999,from+999),topics:[vaultIface.getEvent('MintRedeemPermanentlyBound').topicHash]});const match=logs.find(l=>same(vaultIface.parseLog(l).args.mintRedeem,bound));if(match)return match.transactionHash;}throw Error('Binding event not found in the first 10,000 blocks. Verify the configured deployment block.');}
