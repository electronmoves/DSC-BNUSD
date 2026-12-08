import { BrowserProvider, Contract, JsonRpcProvider, ZeroAddress, formatUnits, getAddress, isAddress, parseUnits, keccak256, toUtf8Bytes, hexlify, randomBytes } from "ethers";

export const CHAIN_ID = 97n;
export const EXPLORER = "https://testnet.bscscan.com";
export const RPC = import.meta.env.VITE_RPC_URL || "https://data-seed-prebsc-1-s1.bnbchain.org:8545";
export const CONFIG = {
  token: import.meta.env.VITE_TOKEN_ADDRESS,
  vault: import.meta.env.VITE_VAULT_ADDRESS,
  engine: import.meta.env.VITE_ENGINE_ADDRESS,
  oracle: import.meta.env.VITE_ORACLE_ADDRESS,
  escrow: import.meta.env.VITE_ESCROW_ADDRESS
};
export const STATE_NAMES = ["Open", "Reserved", "Payment claimed", "Bank settlement hold", "Disputed", "Settled", "Refunded", "Cancelled", "Resolved to buyer", "Resolved to seller"];
export const ABI = {
  token: [
    "function totalSupply() view returns (uint256)",
    "function name() view returns (string)",
    "function symbol() view returns (string)",
    "function balanceOf(address) view returns (uint256)",
    "function allowance(address,address) view returns (uint256)",
    "function approve(address,uint256) returns (bool)",
    "function transfer(address,uint256) returns (bool)",
    "function mintRedeem() view returns (address)",
    "function decimals() view returns (uint8)"
  ],
  vault: [
    "function mintRedeem() view returns (address)",
    "function accountingReserve(address) view returns (uint256)",
    "function effectiveReserve(address) view returns (uint256)",
    "function totalFrozenClaims(address) view returns (uint256)",
    "function isVaultBlacklisted(address) view returns (bool)"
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
    "function mintPaused() view returns (bool)",
    "function mintFeeBps() view returns (uint16)",
    "function redeemFeeBps() view returns (uint16)",
    "function mint(address,uint256) returns (uint256)",
    "function redeem(address,uint256,address) returns (uint256)",
    "function redeemBasket(uint256,address)",
    "function claimFrozenCollateral(address,address) returns (uint256)"
  ],
  oracle: [
    "function getSafePrice(address) view returns (uint256 price18,bool isHealthy,bool isDepegged)"
  ],
  escrow: [
    "function bnusd() view returns (address)",
    "function nextOrderId() view returns (uint256)",
    "function maxOrderValueBnusd() view returns (uint256)",
    "function newEscrowPaused() view returns (bool)",
    "function orders(uint256) view returns (uint256 orderId,uint64 shortOrderId,address seller,address buyer,address buyerRecipient,uint256 amountBnusd,uint256 amountInrPaise,bytes32 sellerVpaHash,address pinnedZkTlsVerifier,uint8 state,uint64 createdAt,uint64 lockedAt,uint64 paymentDeadline,uint64 sellerReclaimAt,uint64 paidMarkedAt,uint64 confirmDeadline,uint64 bankHoldDeadline,bytes32 utrHash,uint256 disputeId)",
    "function createOrder(uint256,uint256,bytes32) returns (uint256)",
    "function lockOrder(uint256,address)",
    "function markPaid(uint256,bytes32)",
    "function sellerRelease(uint256)",
    "function cancelOrder(uint256)",
    "function reclaimExpired(uint256)",
    "function escalateDispute(uint256,bytes32) returns (uint256)",
    "function claimDisputePayout(uint256)"
  ]
};

export const configured = Object.values(CONFIG).every(x => x && isAddress(x) && getAddress(x) !== ZeroAddress);
export const rpc = new JsonRpcProvider(RPC);
const same = (a,b) => getAddress(a) === getAddress(b);

export function contracts(runner) {
  if (!configured) throw Error("Configure all five deployed testnet addresses in .env.local first.");
  return Object.fromEntries(Object.keys(CONFIG).map(key => [key,new Contract(CONFIG[key],ABI[key],runner)]));
}
export async function verifyDeployment(runner=rpc) {
  if (!configured) throw Error("No complete deployment manifest. Configure .env.local with your BSC Testnet addresses.");
  const net = await runner.getNetwork();
  if (net.chainId !== CHAIN_ID) throw Error("Wrong network: only BSC Testnet (97) is supported.");
  const codes = await Promise.all(Object.values(CONFIG).map(a => runner.getCode(a)));
  if (codes.some(c => c === "0x")) throw Error("A configured contract address has no deployed code.");
  const c = contracts(runner);
  const [tokenEngine,vaultEngine,token,vault,oracle,escrowToken,decimals] = await Promise.all([
    c.token.mintRedeem(),c.vault.mintRedeem(),c.engine.bnusd(),c.engine.vault(),c.engine.oracleRouter(),c.escrow.bnusd(),c.token.decimals()
  ]);
  if (!same(tokenEngine,CONFIG.engine) || !same(vaultEngine,CONFIG.engine) || !same(token,CONFIG.token) || !same(vault,CONFIG.vault) || !same(oracle,CONFIG.oracle) || !same(escrowToken,CONFIG.token) || decimals !== 18n) throw Error("Contract wiring mismatch; writes disabled.");
  return c;
}

export async function snapshot(account) {
  const c=await verifyDeployment();
  const blockTag=await rpc.getBlockNumber();
  const block=await rpc.getBlock(blockTag);
  const at={blockTag};
  const [supply,value,basket,paused,mintFee,redeemFee,count,symbol,name,escrowPaused,maxOrder,nextOrder] = await Promise.all([
    c.token.totalSupply(at),c.engine.totalLiquidCollateralValue18(at),c.engine.isBasketModeActive(at),c.engine.mintPaused(at),
    c.engine.mintFeeBps(at),c.engine.redeemFeeBps(at),c.engine.getCollateralCount(at),c.token.symbol(at),c.token.name(at),
    c.escrow.newEscrowPaused(at),c.escrow.maxOrderValueBnusd(at),c.escrow.nextOrderId(at)
  ]);
  if(count>64n) throw Error("Collateral list exceeds this frontend's safety limit.");
  const assets=await Promise.all(Array.from({length:Number(count)},async(_,i)=>{
    const address=await c.engine.collateralList(i,at);
    const t=new Contract(address,ABI.token,rpc);
    const [cfg,label,actual,accounted,effective,frozen,blacklisted,price,held]=await Promise.all([
      c.engine.collaterals(address,at),t.symbol(at),t.balanceOf(CONFIG.vault,at),
      c.vault.accountingReserve(address,at),c.vault.effectiveReserve(address,at),c.vault.totalFrozenClaims(address,at),
      c.vault.isVaultBlacklisted(address,at),c.oracle.getSafePrice(address,at),account?t.balanceOf(account,at):0n
    ]);
    return {address,label,enabled:cfg.enabled,decimals:Number(cfg.decimals),capBps:cfg.capBps,frozenLatched:cfg.frozenLatched,actual,accounted,effective,frozen,blacklisted,price:price.price18,healthy:price.isHealthy,depegged:price.isDepegged,held};
  }));
  const balance=account?await c.token.balanceOf(account,at):null;
  const gas=account?await rpc.getBalance(account,blockTag):null;
  return {blockTag,timestamp:block.timestamp,supply,value,basket,paused,mintFee,redeemFee,symbol,name,assets,balance,gas,escrowPaused,maxOrder,nextOrder};
}
export function units(v,d=18){ return v==null?"—":formatUnits(v,d); }
export function pretty(v,d=18,max=4){ if(v==null)return "—"; const s=units(v,d);const [whole,frac=""]=s.split(".");const short=frac.slice(0,max).replace(/0+$/,"");return whole.replace(/\B(?=(\d{3})+(?!\d))/g,",")+(short?"."+short:""); }
export function amount(input,decimals=18){ if(!/^\d+(\.\d+)?$/.test(input.trim()))throw Error("Enter a positive decimal amount.");const n=parseUnits(input.trim(),decimals);if(n<=0n)throw Error("Amount must be positive.");return n; }
export function ceilFee(n,bps){return (n*bps+9999n)/10000n;}
export function quoteMint(n,asset,bps){const fee=ceilFee(n,bps);const price=asset.price<10n**18n?asset.price:10n**18n;return (n-fee)*10n**BigInt(18-asset.decimals)*price/(10n**18n);}
export function quoteRedeem(n,asset,bps){const price=asset.price>10n**18n?asset.price:10n**18n;const gross=n*10n**18n/price/10n**BigInt(18-asset.decimals);return gross-ceilFee(gross,bps);}
export function shortAddress(a){return a?a.slice(0,6)+"…"+a.slice(-4):"—";}
export function hashTestReference(s){return keccak256(toUtf8Bytes(s));}
export function mockPayee(){return hashTestReference("TEST-ONLY:"+hexlify(randomBytes(32)));}
export function mockReference(){return Array.from(randomBytes(12),v=>String(v%10)).join("");}
export function normalizeAddress(v){if(!isAddress(v)||getAddress(v)===ZeroAddress)throw Error("Enter a valid nonzero wallet address.");return getAddress(v);}
export function injected(){if(!window.ethereum)throw Error("Install or open an injected wallet such as MetaMask or Trust Wallet.");return window.ethereum;}
export async function connectWallet(){
  const e=injected();
  const accounts=await e.request({method:"eth_requestAccounts"});
  if(!accounts.length)throw Error("No wallet account selected.");
  return getAddress(accounts[0]);
}
export async function switchTestnet(){
  const e=injected();
  try{await e.request({method:"wallet_switchEthereumChain",params:[{chainId:"0x61"}]});}
  catch(err){if(Number(err.code)!==4902)throw err;await e.request({method:"wallet_addEthereumChain",params:[{chainId:"0x61",chainName:"BNB Smart Chain Testnet",nativeCurrency:{name:"Test BNB",symbol:"tBNB",decimals:18},rpcUrls:[RPC],blockExplorerUrls:[EXPLORER]}]});}
}
export async function signerContext(expected){
  const e=injected();
  if(BigInt(await e.request({method:"eth_chainId"}))!==CHAIN_ID)throw Error("Switch wallet to BSC Testnet first.");
  const accounts=await e.request({method:"eth_accounts"});
  if(!accounts.length||!same(accounts[0],expected))throw Error("Wallet account changed. Reconnect before continuing.");
  const provider=new BrowserProvider(e);
  const signer=await provider.getSigner(expected);
  const c=await verifyDeployment(provider);
  return {signer,c:contracts(signer),read:c};
}
export async function sendChecked(contract,method,args,onStatus){
  await contract[method].staticCall(...args);
  onStatus("Confirm the transaction in your wallet.");
  const tx=await contract[method](...args);
  onStatus("Submitted: "+tx.hash);
  const receipt=await tx.wait();
  if(!receipt||receipt.status!==1)throw Error("Transaction did not succeed.");
  return tx.hash;
}
export async function approveExact(expected,token,spender,n,onStatus){
  const {signer}=await signerContext(expected);
  const t=new Contract(token,ABI.token,signer);
  const current=await t.allowance(expected,spender);
  if(current===n)return;
  if(current!==0n){onStatus("Resetting existing allowance to zero.");await sendChecked(t,"approve",[spender,0n],onStatus);}
  onStatus("Approve only the requested amount.");
  await sendChecked(t,"approve",[spender,n],onStatus);
}
export async function readOrder(id){
  const c=await verifyDeployment();
  const next=await c.escrow.nextOrderId();
  if(id<=0n||id>=next)throw Error("Order does not exist.");
  return c.escrow.orders(id);
}
export async function recentOrders(next){
  const c=await verifyDeployment();
  const ids=[];for(let i=next-1n;i>0n&&ids.length<12;i--)ids.push(i);
  return Promise.all(ids.map(i=>c.escrow.orders(i)));
}
export function displayError(e){return e?.shortMessage||e?.reason||e?.message||"Request failed.";}
