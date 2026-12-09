import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { ZeroAddress, getAddress } from "ethers";
import * as P from "./protocol.js";
import "./style.css";

const REPO_URL = "https://github.com/electronmoves/DSC-BNUSD";

// Final networks.blocknexa.in navigation (NO Governance tab; Protocol discloses remaining powers)
const ROUTES = [
  ["overview", "Overview"],
  ["mint", "Mint"],
  ["redeem", "Redeem"],
  ["transfer", "Transfer"],
  ["p2p", "P2P Escrow"],
  ["reserves", "Reserves"],
  ["protocol", "Protocol"],
  ["security", "Security"],
  ["developers", "Developers"],
  ["docs", "Docs"],
];

const currentRoute = () =>
  ROUTES.some(([r]) => "#" + r === location.hash) ? location.hash.slice(1) : "overview";
const equal = (a, b) => Boolean(a && b && a.toLowerCase() === b.toLowerCase());
const formatDate = (n) => (n ? new Date(Number(n) * 1000).toLocaleString() : "—");

function BrandCube() {
  return (
    <svg width="34" height="34" viewBox="0 0 40 40" fill="none" aria-hidden="true">
      <path
        d="M20 3 36 12v16l-16 9L4 28V12Z M4 12l16 9 16-9M20 21v16M20 3v18"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Card({ children, className = "" }) {
  return <section className={"card " + className}>{children}</section>;
}

function Metric({ label, value, sub }) {
  return (
    <Card className="metric">
      <span className="muted">{label}</span>
      <strong>{value}</strong>
      {sub && <small>{sub}</small>}
    </Card>
  );
}

function LinkAddress({ address }) {
  if (!address) return <span className="muted">Not configured</span>;
  if (P.IS_LOCAL) return <span className="mono">{P.shortAddress(address)}</span>;
  return (
    <a className="mono" href={`${P.EXPLORER}/address/${address}`} target="_blank" rel="noreferrer">
      {P.shortAddress(address)} ↗
    </a>
  );
}

function Notice({ children, kind = "info" }) {
  return (
    <div className={"notice " + kind} role="status">
      {children}
    </div>
  );
}

function PageTitle({ eyebrow, title, sub }) {
  return (
    <div className="page-title">
      <div className="eyebrow">{eyebrow}</div>
      <h1>{title}</h1>
      <p>{sub}</p>
    </div>
  );
}

function Field({ label, children }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}

function App() {
  const [route, setRoute] = useState(currentRoute);
  const [account, setAccount] = useState(null);
  const [chain, setChain] = useState(null);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [hash, setHash] = useState("");
  const [tick, setTick] = useState(0);

  const refresh = () => setTick((x) => x + 1);

  useEffect(() => {
    const fn = () => setRoute(currentRoute());
    window.addEventListener("hashchange", fn);
    return () => window.removeEventListener("hashchange", fn);
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function read() {
      try {
        const next = await P.snapshot(account);
        if (!cancelled) {
          setData(next);
          setError("");
        }
      } catch (e) {
        if (!cancelled) {
          setData(null);
          setError(P.displayError(e));
        }
      }
    }
    read();
    const timer = setInterval(read, 30000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [account, tick]);

  useEffect(() => {
    const e = window.ethereum;
    if (!e) return;
    let alive = true;
    e.request({ method: "eth_accounts" })
      .then((a) => {
        if (alive) setAccount(a[0] ? getAddress(a[0]) : null);
      })
      .catch(() => {});
    e.request({ method: "eth_chainId" })
      .then((c) => {
        if (alive) setChain(BigInt(c));
      })
      .catch(() => {});
    const onAccounts = (a) => {
      setAccount(a[0] ? getAddress(a[0]) : null);
      setHash("");
      setStatus("");
    };
    const onChain = (c) => {
      setChain(BigInt(c));
      setHash("");
      setStatus("");
    };
    e.on?.("accountsChanged", onAccounts);
    e.on?.("chainChanged", onChain);
    return () => {
      alive = false;
      e.removeListener?.("accountsChanged", onAccounts);
      e.removeListener?.("chainChanged", onChain);
    };
  }, []);

  async function connect() {
    try {
      setAccount(await P.connectWallet());
      setChain(BigInt(await P.injected().request({ method: "eth_chainId" })));
      setStatus("");
    } catch (e) {
      setStatus(P.displayError(e));
    }
  }

  async function switchChain() {
    try {
      await P.switchTargetChain();
      setChain(BigInt(await P.injected().request({ method: "eth_chainId" })));
    } catch (e) {
      setStatus(P.displayError(e));
    }
  }

  async function addToken() {
    try {
      await P.watchBnusdAsset(data?.symbol || "BNUSD");
      setStatus("Token watch request sent to your wallet.");
    } catch (e) {
      setStatus(P.displayError(e));
    }
  }

  async function run(task) {
    if (busy) return;
    setBusy(true);
    setHash("");
    try {
      if (!account) throw Error("Connect a wallet first.");
      if (!data) throw Error("Verified deployment data unavailable.");
      const tx = await task(setStatus);
      setHash(tx || "");
      setStatus(`Transaction confirmed on ${P.NETWORK_LABEL}.`);
      refresh();
    } catch (e) {
      setStatus(P.displayError(e));
    } finally {
      setBusy(false);
    }
  }

  const blocked = busy || !account || chain !== P.CHAIN_ID || !data;
  const ratio = data && data.supply > 0n ? P.pretty((data.value * 10000n) / data.supply, 2, 2) + "%" : "—";
  const sharedProps = { data, account, blocked, run, refresh, addToken };

  return (
    <div className="shell">
      <header className="header">
        <a href="#overview" className="brand">
          <BrandCube />
          <div>
            <b>
              BLOCKNEXA<span>.</span>
            </b>
            <small>NETWORKS · BNUSD</small>
          </div>
        </a>
        <div className="header-right">
          <span className="tag">
            <i /> {P.NETWORK_LABEL}
          </span>
          {P.configured && (
            <button className="button secondary" onClick={addToken}>
              + Add {data?.symbol || "BNUSD"}
            </button>
          )}
          <button className="button primary" onClick={connect}>
            {account ? P.shortAddress(account) : "Connect wallet"}
          </button>
        </div>
      </header>

      <div className="layout">
        <aside>
          <div className="sidebar-label">BLOCKNEXA NETWORKS</div>
          <nav>
            {ROUTES.map(([r, label], i) => (
              <a key={r} href={"#" + r} className={r === route ? "active" : ""}>
                <span className="nav-index">{String(i + 1).padStart(2, "0")}</span>
                {label}
              </a>
            ))}
          </nav>
          <div className="sidebar-foot">
            <b>Strictly Non-Custodial</b>
            <p>Zero login, zero platform custody, zero fiat rails or tax hooks. Verify every rule on-chain.</p>
            <a href={REPO_URL} target="_blank" rel="noreferrer">
              Open-source contracts ↗
            </a>
          </div>
        </aside>

        <main>
          <div className="topline">
            <span>NETWORKS / {route.toUpperCase()}</span>
            <button className="plain" onClick={refresh}>
              ↻ Refresh on-chain state
            </button>
          </div>

          <Notice kind="warn">
            <b>Testnet / Development Environment.</b> Never send mainnet assets or real UPI payments. All
            contract test mocks are hard-blocked on BSC Mainnet (Chain ID 56).
          </Notice>

          {account && chain !== P.CHAIN_ID && (
            <Notice kind="warn">
              Wallet is connected to chain {String(chain)}.{" "}
              <button className="inline-button" onClick={switchChain}>
                Switch to {P.NETWORK_LABEL}
              </button>
            </Notice>
          )}

          {error && (
            <Notice kind="warn">
              <b>On-chain data unavailable.</b> {error} No fabricated balances are displayed.
            </Notice>
          )}

          {status && (
            <Notice>
              {status}{" "}
              {hash && !P.IS_LOCAL && (
                <a href={`${P.EXPLORER}/tx/${hash}`} target="_blank" rel="noreferrer">
                  View transaction ↗
                </a>
              )}
              {hash && P.IS_LOCAL && <code className="mono">{hash}</code>}
            </Notice>
          )}

          {route === "overview" && <Overview data={data} account={account} ratio={ratio} addToken={addToken} />}
          {(route === "mint" || route === "redeem") && <Exchange key={route} mode={route} {...sharedProps} />}
          {route === "transfer" && <Transfer {...sharedProps} />}
          {route === "p2p" && <Escrow {...sharedProps} />}
          {route === "reserves" && <Reserves data={data} ratio={ratio} />}
          {route === "protocol" && <Protocol data={data} />}
          {route === "security" && <Security />}
          {route === "developers" && <Developers />}
          {route === "docs" && <Docs />}

          <footer>
            <span>BlockNexa Networks · Strictly Non-Custodial Open Reserve Interface</span>
            <span>
              {data ? `Block ${data.blockTag} · ${formatDate(data.timestamp)}` : "Awaiting verified RPC snapshot"}
            </span>
          </footer>
        </main>
      </div>
    </div>
  );
}

function Overview({ data, account, ratio, addToken }) {
  return (
    <>
      <div className="hero">
        <div>
          <div className="eyebrow">THE OPEN RESERVE PROTOCOL</div>
          <h1>
            Money with
            <br />
            visible rules<span>.</span>
          </h1>
          <p>
            Zero initial supply. Permanently bound mint/redeem engine. Publicly verifiable on-chain collateral
            reconciled against real token balances — straight from your own Web3 wallet.
          </p>
          <div className="actions">
            <a className="button primary" href="#mint">
              Mint {data?.symbol || "BNUSD"} ↗
            </a>
            <a className="button secondary" href="#reserves">
              Verify reserves
            </a>
            {P.configured && (
              <button className="button secondary" onClick={addToken}>
                + Add to MetaMask / Trust Wallet
              </button>
            )}
          </div>
        </div>
        <div className="hero-art" aria-hidden="true">
          <div className="orbit orbit-a" />
          <div className="orbit orbit-b" />
          <div className="orbit orbit-c" />
          <div className="coin">
            <BrandCube />
            <span>{data?.symbol || "BNUSD"}</span>
          </div>
        </div>
      </div>

      <div className="metrics">
        <Metric
          label="Token supply"
          value={P.pretty(data?.supply)}
          sub={data?.symbol ? `${data.symbol} · 0 initial supply` : "Awaiting deployment"}
        />
        <Metric
          label="Effective liquid reserves"
          value={data ? "$" + P.pretty(data.value) : "—"}
          sub="Reconciled min(accounted, actual)"
        />
        <Metric
          label="Liquid solvency ratio"
          value={ratio}
          sub={data?.supply === 0n ? "Zero supply issued" : data?.basket ? "Basket mode active" : "Healthy peg band"}
        />
        <Metric
          label="Your wallet balance"
          value={P.pretty(data?.balance)}
          sub={account ? P.shortAddress(account) : "Connect wallet"}
        />
      </div>

      <div className="two-col">
        <Card>
          <div className="eyebrow">01 / IMMUTABLE RESERVE ENGINE</div>
          <h2>Permanently bound core</h2>
          <p>
            <code>BNUSD.sol</code> and <code>ReserveVault.sol</code> permanently bind to{" "}
            <code>MintRedeem.sol</code> once at deploy. Zero engine-migration backdoor, zero admin withdrawal.
          </p>
          <a href="#protocol">Inspect protocol & remaining powers →</a>
        </Card>
        <Card>
          <div className="eyebrow">02 / NON-CUSTODIAL ESCROW</div>
          <h2>Zero-buyer-deposit P2P prototype</h2>
          <p>
            Test the 10-state non-MAD escrow lifecycle with short pre-payment windows, exponential cooldowns,
            UTR replay nullifiers, and order-pinned zkTLS verifiers.
          </p>
          <a href="#p2p">Open P2P escrow sandbox →</a>
        </Card>
      </div>
    </>
  );
}

function Exchange({ mode, data, account, blocked, run, addToken }) {
  const [selected, setSelected] = useState("");
  const [input, setInput] = useState("");
  const [basket, setBasket] = useState(false);
  const [usePermit, setUsePermit] = useState(true);
  const [accepted, setAccepted] = useState(false);
  const [cleanTo, setCleanTo] = useState("");

  const assets = data?.assets || [];
  const asset = assets.find((a) => a.address === selected) || assets[0];
  const redeem = mode === "redeem";
  const useBasket = redeem && (basket || data?.basket);
  const decimals = redeem ? 18 : asset?.decimals || 18;
  const frozenAssets = assets.filter((a) => a.userFrozenClaim > 0n);

  let n = null;
  let quote = null;
  try {
    n = P.amount(input, decimals);
    if (asset && data && !useBasket && asset.healthy) {
      quote = redeem ? P.quoteRedeem(n, asset, data.redeemFee) : P.quoteMint(n, asset, data.mintFee);
    }
  } catch {
    // Ignore partial numeric input
  }

  const unavailable =
    !data ||
    !asset ||
    !n ||
    !accepted ||
    (!redeem &&
      (data.paused || !asset.enabled || !asset.healthy || asset.depegged || asset.blacklisted || asset.frozenLatched)) ||
    (redeem && !useBasket && (!asset.enabled || !asset.healthy || asset.blacklisted || asset.frozenLatched));

  async function submit() {
    await run(async (setStatus) => {
      if (!n || !asset || !accepted) throw Error("Review and confirm the transaction details.");
      const fresh = await P.snapshot(account);
      if (!redeem && fresh.paused) throw Error("Minting is currently paused.");
      if (redeem && fresh.basket && !useBasket) throw Error("Basket mode is now active; review basket redemption.");

      if (redeem && usePermit) {
        const permit = await P.signBnusdPermit(account, P.CONFIG.engine, n, setStatus);
        const { c } = await P.signerContext(account);
        if (useBasket) {
          return P.sendChecked(
            c.engine,
            "redeemBasketWithPermit",
            [n, account, permit.deadline, permit.v, permit.r, permit.s],
            setStatus
          );
        }
        return P.sendChecked(
          c.engine,
          "redeemWithPermit",
          [asset.address, n, account, permit.deadline, permit.v, permit.r, permit.s],
          setStatus
        );
      }

      const source = redeem ? P.CONFIG.token : asset.address;
      await P.approveExact(account, source, P.CONFIG.engine, n, setStatus);
      const { c } = await P.signerContext(account);
      if (redeem) {
        return P.sendChecked(
          c.engine,
          useBasket ? "redeemBasket" : "redeem",
          useBasket ? [n, account] : [asset.address, n, account],
          setStatus
        );
      }
      return P.sendChecked(c.engine, "mint", [asset.address, n], setStatus);
    });
  }

  async function claimFrozen(tokenAddr) {
    await run(async (setStatus) => {
      const dest = cleanTo.trim() ? P.normalizeAddress(cleanTo) : account;
      const { c } = await P.signerContext(account);
      return P.sendChecked(c.engine, "claimFrozenCollateral", [tokenAddr, dest], setStatus);
    });
  }

  return (
    <>
      <PageTitle
        eyebrow={redeem ? "REDEMPTION" : "ISSUANCE"}
        title={redeem ? "Redeem BNUSD." : "Mint BNUSD."}
        sub={
          redeem
            ? "Burn BNUSD directly from your wallet to withdraw collateral 1:1 or pro-rata via Basket Mode."
            : "Deposit supported collateral directly into the permanently bound ReserveVault to mint BNUSD 1:1."
        }
      />

      <div className="two-col">
        <Card className="form-card">
          <h2>{redeem ? "Burn and redeem" : "Deposit and mint"}</h2>
          {redeem && (
            <>
              <label className="check">
                <input
                  type="checkbox"
                  checked={Boolean(useBasket)}
                  disabled={Boolean(data?.basket)}
                  onChange={(e) => {
                    setBasket(e.target.checked);
                    setAccepted(false);
                  }}
                />
                Pro-rata basket redemption {data?.basket && "(enforced by contract)"}
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  checked={usePermit}
                  onChange={(e) => setUsePermit(e.target.checked)}
                />
                1-Click EIP-2612 Permit (free signature — skips separate approve transaction)
              </label>
            </>
          )}

          {!useBasket && (
            <Field label={redeem ? "Receive collateral" : "Deposit collateral"}>
              <select
                value={asset?.address || ""}
                onChange={(e) => {
                  setSelected(e.target.value);
                  setAccepted(false);
                }}
              >
                {!assets.length && <option value="">No configured assets</option>}
                {assets.map((a) => (
                  <option key={a.address} value={a.address}>
                    {a.label} ({a.decimals} dec · wallet: {P.pretty(a.held, a.decimals)})
                  </option>
                ))}
              </select>
            </Field>
          )}

          <Field label={redeem ? "BNUSD to burn" : `${asset?.label || "Collateral"} amount`}>
            <input
              inputMode="decimal"
              placeholder="0.00"
              value={input}
              onChange={(e) => {
                setInput(e.target.value);
                setAccepted(false);
              }}
            />
          </Field>

          <div className="quote">
            <span>Estimated output (Floor rounded)</span>
            <strong>
              {useBasket
                ? "Pro-rata collateral basket"
                : quote == null
                  ? "—"
                  : `${P.pretty(quote, redeem ? asset.decimals : 18)} ${redeem ? asset.label : data?.symbol || "BNUSD"}`}
            </strong>
          </div>

          {useBasket &&
            n &&
            data?.supply > 0n &&
            assets.map((a) => {
              const gross = (a.effective * n) / data.supply;
              const net = gross - P.ceilFee(gross, data.redeemFee);
              return (
                <div className="kv" key={a.address}>
                  <span>{a.label} estimated net share</span>
                  <b>{P.pretty(net, a.decimals)}</b>
                </div>
              );
            })}

          <label className="check">
            <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />I
            reviewed the estimate, collateral condition, and destination wallet.
          </label>

          <button className="button primary full" disabled={blocked || unavailable} onClick={submit}>
            {redeem
              ? usePermit
                ? "Sign Permit & Redeem (1 tx)"
                : "Approve exact amount & redeem"
              : "Approve exact amount & mint"}
          </button>

          {!redeem && P.configured && (
            <button className="button secondary full" onClick={addToken}>
              + Add {data?.symbol || "BNUSD"} to MetaMask / Trust Wallet
            </button>
          )}
        </Card>

        <Card>
          <h2>Before confirming</h2>
          <div className="kv">
            <span>Network</span>
            <b>{P.NETWORK_LABEL}</b>
          </div>
          <div className="kv">
            <span>Recipient</span>
            <b>{P.shortAddress(account)}</b>
          </div>
          <div className="kv">
            <span>Protocol fee (Ceil rounded)</span>
            <b>{data ? P.pretty(redeem ? data.redeemFee : data.mintFee, 2, 2) + "%" : "—"}</b>
          </div>
          <div className="kv">
            <span>Permanently bound engine</span>
            <LinkAddress address={P.CONFIG.engine} />
          </div>
          <p>
            <code>BNUSD.sol</code> and <code>ReserveVault.sol</code> permanently bind to this engine at
            deploy. Redemptions can never be paused by <code>PauseGuardian</code>.
          </p>
          <Notice kind="warn">
            If an issuer blacklists a collateral inside <code>ReserveVault</code>, Basket Mode transfers all
            healthy assets immediately and earmarks the frozen share in <code>frozenClaims</code> for later
            recovery.
          </Notice>
        </Card>
      </div>

      {redeem && frozenAssets.length > 0 && (
        <Card className="form-card">
          <h2>Claim Earmarked Frozen Collateral</h2>
          <p>
            You have earmarked balances recorded from a prior issuer-blacklisted basket redemption. Once the
            restriction is lifted (or to redirect to a clean wallet), claim them below.
          </p>
          <Field label="Optional clean destination wallet (defaults to connected wallet)">
            <input placeholder="0x…" value={cleanTo} onChange={(e) => setCleanTo(e.target.value)} />
          </Field>
          {frozenAssets.map((a) => (
            <div className="kv" key={a.address}>
              <span>
                {a.label} earmarked claim: <b>{P.pretty(a.userFrozenClaim, a.decimals)}</b>
              </span>
              <button className="button primary" disabled={blocked} onClick={() => claimFrozen(a.address)}>
                Claim {a.label}
              </button>
            </div>
          ))}
        </Card>
      )}
    </>
  );
}

function Transfer({ account, data, blocked, run }) {
  const [to, setTo] = useState("");
  const [value, setValue] = useState("");
  const [accepted, setAccepted] = useState(false);

  return (
    <>
      <PageTitle
        eyebrow="SELF CUSTODY"
        title="Transfer BNUSD."
        sub="Send BNUSD peer-to-peer directly from your Web3 wallet. Zero platform custody or transfer freeze."
      />
      <Card className="form-card narrow">
        <Field label="Recipient wallet">
          <input
            placeholder="0x…"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
              setAccepted(false);
            }}
          />
        </Field>
        <Field label="Amount">
          <input
            inputMode="decimal"
            placeholder="0.00"
            value={value}
            onChange={(e) => {
              setValue(e.target.value);
              setAccepted(false);
            }}
          />
        </Field>
        <div className="kv">
          <span>Available {data?.symbol || "BNUSD"}</span>
          <b>{P.pretty(data?.balance)}</b>
        </div>
        <label className="check">
          <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />I
          verified the recipient address and active network.
        </label>
        <button
          className="button primary full"
          disabled={blocked || !accepted || !to || !value}
          onClick={() =>
            run(async (setStatus) => {
              const recipient = P.normalizeAddress(to);
              const n = P.amount(value);
              const { c } = await P.signerContext(account);
              return P.sendChecked(c.token, "transfer", [recipient, n], setStatus);
            })
          }
        >
          Confirm transfer
        </button>
      </Card>
    </>
  );
}

function Escrow({ account, data, blocked, run, refresh }) {
  const [amount, setAmount] = useState("");
  const [inr, setInr] = useState("");
  const [accept, setAccept] = useState(false);
  const [orders, setOrders] = useState([]);
  const [id, setId] = useState("");
  const [order, setOrder] = useState(null);
  const [detailError, setDetailError] = useState("");
  const [reference, setReference] = useState("");
  const [readBusy, setReadBusy] = useState(false);

  useEffect(() => {
    let live = true;
    if (!data) {
      setOrders([]);
      return;
    }
    P.recentOrders(data.nextOrder)
      .then((v) => {
        if (live) setOrders(v);
      })
      .catch((e) => {
        if (live) {
          setOrders([]);
          setDetailError(P.displayError(e));
        }
      });
    return () => {
      live = false;
    };
  }, [data]);

  useEffect(() => {
    let live = true;
    setOrder(null);
    setReference("");
    if (!id || !data) return;
    if (!/^[1-9]\d*$/.test(id)) {
      setDetailError("Enter a positive order ID.");
      return;
    }
    setReadBusy(true);
    P.readOrder(BigInt(id))
      .then((o) => {
        if (live) {
          setOrder(o);
          setDetailError("");
        }
      })
      .catch((e) => {
        if (live) setDetailError(P.displayError(e));
      })
      .finally(() => {
        if (live) setReadBusy(false);
      });
    return () => {
      live = false;
      setReadBusy(false);
    };
  }, [id, data]);

  const state = order ? Number(order.state) : -1;
  const isSeller = order && equal(order.seller, account);
  const isBuyer = order && equal(order.buyer, account);
  const now = data?.timestamp || 0;

  async function action(method, args = []) {
    await run(async (setStatus) => {
      const { c } = await P.signerContext(account);
      return P.sendChecked(c.escrow, method, [BigInt(id), ...args], setStatus);
    });
  }

  async function create() {
    await run(async (setStatus) => {
      if (!accept) throw Error("Confirm this is a simulated testnet trade.");
      const n = P.amount(amount);
      const paise = P.amount(inr, 2);
      if (n > data.maxOrder) throw Error("Amount exceeds the on-chain order cap.");
      await P.approveExact(account, P.CONFIG.token, P.CONFIG.escrow, n, setStatus);
      const { c } = await P.signerContext(account);
      return P.sendChecked(c.escrow, "createOrder", [n, paise, P.mockPayee()], setStatus);
    });
  }

  return (
    <>
      <PageTitle
        eyebrow="P2P ESCROW · TESTNET SANDBOX"
        title="Non-custodial P2P escrow."
        sub="10-state smart-contract escrow with zero buyer token deposit (non-MAD). Simulated INR references only."
      />
      <Notice kind="warn">
        <b>Testnet sandbox only — no real UPI payments.</b> Never enter a real UPI ID, bank account, or real
        UTR here. The testnet verifier is a mock hard-blocked on BSC Mainnet (56).
      </Notice>

      <div className="two-col">
        <Card className="form-card">
          <h2>Create sell offer</h2>
          <Field label="Test BNUSD to lock in escrow">
            <input
              inputMode="decimal"
              value={amount}
              placeholder="10.00"
              onChange={(e) => {
                setAmount(e.target.value);
                setAccept(false);
              }}
            />
          </Field>
          <Field label="Simulated INR total">
            <input
              inputMode="decimal"
              value={inr}
              placeholder="900.00"
              onChange={(e) => {
                setInr(e.target.value);
                setAccept(false);
              }}
            />
          </Field>
          <div className="kv">
            <span>On-chain max order cap</span>
            <b>{P.pretty(data?.maxOrder)} BNUSD</b>
          </div>
          <label className="check">
            <input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} />
            Simulated testnet offer only; no real bank transfer will be requested.
          </label>
          <button
            className="button primary full"
            disabled={blocked || !accept || !amount || !inr || data?.escrowPaused}
            onClick={create}
          >
            Approve & lock test BNUSD
          </button>
        </Card>

        <Card>
          <h2>Escrow protection rules</h2>
          <div className="steps">
            {[
              "Seller locks BNUSD; order pins IZkTlsVerifier immutably",
              "0-crypto Buyer reserves with 0 deposit (1 active order max)",
              "15m payment window + 5m grace buffer + exponential cooldowns",
              "Dual UTR nullifiers prevent replay; blind jury handles disputes",
            ].map((t, i) => (
              <div key={t}>
                <span>{i + 1}</span>
                {t}
              </div>
            ))}
          </div>
        </Card>
      </div>

      <Card>
        <div className="card-heading">
          <h2>Recent on-chain offers</h2>
          <button className="button secondary" onClick={refresh}>
            Refresh
          </button>
        </div>
        {orders.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Order</th>
                  <th>Seller</th>
                  <th>BNUSD</th>
                  <th>Simulated INR</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {orders.map((o) => (
                  <tr key={String(o.orderId)}>
                    <td>#{String(o.orderId)}</td>
                    <td>
                      <LinkAddress address={o.seller} />
                    </td>
                    <td>{P.pretty(o.amountBnusd)}</td>
                    <td>₹{P.pretty(o.amountInrPaise, 2, 2)}</td>
                    <td>
                      <span className="pill blue">{P.STATE_NAMES[Number(o.state)] || "Unknown"}</span>
                    </td>
                    <td>
                      <button className="button secondary" onClick={() => setId(String(o.orderId))}>
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>No recent orders found on-chain.</p>
        )}
      </Card>

      <Card className="form-card">
        <h2>Inspect & manage order</h2>
        <Field label="On-chain order ID">
          <input inputMode="numeric" value={id} onChange={(e) => setId(e.target.value)} placeholder="1" />
        </Field>
        {readBusy && <p>Reading order from RPC…</p>}
        {detailError && <Notice kind="warn">{detailError}</Notice>}
        {order && (
          <>
            <div className="kv">
              <span>State</span>
              <b>{P.STATE_NAMES[state] || "Unknown"}</b>
            </div>
            <div className="kv">
              <span>Trade</span>
              <b>
                {P.pretty(order.amountBnusd)} BNUSD / ₹{P.pretty(order.amountInrPaise, 2, 2)} (simulated)
              </b>
            </div>
            <div className="kv">
              <span>Seller</span>
              <LinkAddress address={order.seller} />
            </div>
            <div className="kv">
              <span>Buyer</span>
              {order.buyer === ZeroAddress ? "Unreserved" : <LinkAddress address={order.buyer} />}
            </div>
            <div className="kv">
              <span>Payment deadline</span>
              <b>{formatDate(order.paymentDeadline)}</b>
            </div>
            <div className="kv">
              <span>Seller reclaim time (after 5m grace)</span>
              <b>{formatDate(order.sellerReclaimAt)}</b>
            </div>
            <div className="actions">
              {state === 0 && !isSeller && (
                <button
                  className="button primary"
                  disabled={blocked || data?.escrowPaused}
                  onClick={() => action("lockOrder", [account])}
                >
                  Reserve (0 token deposit)
                </button>
              )}
              {state === 0 && isSeller && (
                <button className="button secondary" disabled={blocked} onClick={() => action("cancelOrder")}>
                  Cancel offer
                </button>
              )}
              {state === 1 && isBuyer && (
                <button
                  className="button secondary"
                  disabled={blocked || now >= Number(order.paymentDeadline)}
                  onClick={() => setReference(P.mockReference())}
                >
                  Generate synthetic UTR
                </button>
              )}
              {state === 1 && isBuyer && reference && (
                <>
                  <code>{reference} (test only)</code>
                  <button
                    className="button primary"
                    disabled={blocked || now >= Number(order.paymentDeadline)}
                    onClick={() => action("markPaid", [P.hashTestReference(reference)])}
                  >
                    Record simulated payment claim
                  </button>
                </>
              )}
              {[1, 2, 3].includes(state) && isSeller && (
                <button
                  className="button primary"
                  disabled={blocked}
                  onClick={() => {
                    if (window.confirm("Confirm simulated receipt and release test BNUSD to buyer?")) {
                      action("sellerRelease");
                    }
                  }}
                >
                  Confirm & release BNUSD
                </button>
              )}
              {state === 1 && now >= Number(order.sellerReclaimAt) && (
                <button
                  className="button secondary"
                  disabled={blocked}
                  onClick={() => action("reclaimExpired")}
                >
                  Reclaim expired reservation
                </button>
              )}
              {((state === 2 && now >= Number(order.confirmDeadline)) ||
                (state === 3 && now >= Number(order.bankHoldDeadline))) &&
                (isBuyer || isSeller) && (
                  <button
                    className="button secondary"
                    disabled={blocked}
                    onClick={() => action("escalateDispute", [P.hashTestReference("SYNTHETIC-DISPUTE:" + id)])}
                  >
                    Escalate to blind jury
                  </button>
                )}
              {state === 4 && (
                <button
                  className="button secondary"
                  disabled={blocked}
                  onClick={() => action("claimDisputePayout")}
                >
                  Claim finalized dispute payout
                </button>
              )}
            </div>
          </>
        )}
      </Card>
    </>
  );
}

function Reserves({ data, ratio }) {
  return (
    <>
      <PageTitle
        eyebrow="PROOF OF RESERVES"
        title="Verify the reserves."
        sub="Live read-only snapshot directly from BNUSD, ReserveVault, MintRedeem, and OracleRouter."
      />
      <div className="metrics">
        <Metric label="Total BNUSD supply" value={P.pretty(data?.supply)} sub="18-decimal BEP-20" />
        <Metric
          label="Effective liquid value"
          value={data ? "$" + P.pretty(data.value) : "—"}
          sub="Reconciled against actual balances"
        />
        <Metric label="Liquid ratio" value={ratio} sub="Undefined when supply = 0" />
        <Metric
          label="Redemption mode"
          value={data ? (data.basket ? "Basket Mode" : "Single / Basket") : "—"}
          sub="Always open (unpausable)"
        />
      </div>

      <Card>
        <h2>Collateral inventory & oracle lock status</h2>
        {data?.assets.length ? (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Asset</th>
                  <th>Actual balance</th>
                  <th>Accounted</th>
                  <th>Effective</th>
                  <th>Frozen claims</th>
                  <th>Oracle price</th>
                  <th>Oracle lock</th>
                  <th>Condition</th>
                </tr>
              </thead>
              <tbody>
                {data.assets.map((a) => (
                  <tr key={a.address}>
                    <td>
                      {a.label}
                      <br />
                      <LinkAddress address={a.address} />
                    </td>
                    <td>{P.pretty(a.actual, a.decimals)}</td>
                    <td>{P.pretty(a.accounted, a.decimals)}</td>
                    <td>{P.pretty(a.effective, a.decimals)}</td>
                    <td>{P.pretty(a.frozen, a.decimals)}</td>
                    <td>{a.healthy ? "$" + P.pretty(a.price, 18, 6) : "Unavailable"}</td>
                    <td>
                      <span className={a.permanentlyLocked ? "pill green" : "pill warn"}>
                        {a.permanentlyLocked ? "Permanently Locked" : "Unlocked (48h Timelock)"}
                      </span>
                    </td>
                    <td>
                      <span
                        className={
                          a.blacklisted || a.frozenLatched || !a.healthy
                            ? "pill danger"
                            : a.depegged
                              ? "pill warn"
                              : "pill green"
                        }
                      >
                        {a.blacklisted || a.frozenLatched
                          ? "Frozen"
                          : !a.healthy
                            ? "Oracle Unhealthy"
                            : a.depegged
                              ? "Depegged"
                              : "Healthy"}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>No verified collateral inventory available.</p>
        )}
      </Card>

      <Notice kind="warn">
        On-chain reserve balances verify smart-contract holdings, not off-chain fiat backing of third-party
        stablecoin issuers (USDT/USDC). <code>effectiveReserve()</code> reconciles accounted reserves against
        actual token balances conservatively.
      </Notice>
    </>
  );
}

function Protocol({ data }) {
  const powers = [
    ["Replace MintRedeem on BNUSD.sol", "Permanently Removed", "green"],
    ["Replace MintRedeem on ReserveVault.sol", "Permanently Removed", "green"],
    ["Mint unbacked BNUSD or sweep ReserveVault", "Permanently Impossible", "green"],
    ["Directly pause redeem() or redeemBasket()", "Permanently Impossible", "green"],
    ["Deploy test mocks on BSC Mainnet (Chain ID 56)", "Hard-Blocked in Bytecode", "green"],
    ["Approve new collateral (addCollateral)", "Exists (TimelockGovernance)", "warn"],
    ["Update unlocked oracle feeds (setFeedConfig)", "Exists until lockFeedPermanently()", "warn"],
    ["Modify protocol fees (hard-capped <= 1%)", "Exists (TimelockGovernance)", "warn"],
    ["Pause new minting / new escrow orders", "Exists (PauseGuardian)", "warn"],
  ];

  return (
    <>
      <PageTitle
        eyebrow="PROTOCOL DISCLOSURE"
        title="Inspect the protocol."
        sub="Public contract manifest and honest disclosure of immutable guarantees vs. remaining narrow powers — no Governance tab."
      />

      <Card>
        <h2>Verified deployment manifest</h2>
        {Object.entries(P.CONFIG).map(([k, v]) => (
          <div className="kv" key={k}>
            <span>{k}</span>
            <LinkAddress address={v} />
          </div>
        ))}
        <div className="kv">
          <span>On-chain wiring verification</span>
          <b>
            <span className={data ? "pill green" : "pill warn"}>
              {data ? "Passed at block " + data.blockTag : "Not verified"}
            </span>
          </b>
        </div>
        <div className="kv">
          <span>Active token symbol</span>
          <b>{data?.symbol || "BNUSD"}</b>
        </div>
      </Card>

      <Card>
        <h2>Public Administrative Power Disclosure</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Authority / Action</th>
                <th>On-Chain Status</th>
              </tr>
            </thead>
            <tbody>
              {powers.map(([label, st, tone]) => (
                <tr key={label}>
                  <td>{label}</td>
                  <td>
                    <span className={"pill " + tone}>{st}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="two-col">
        <Card>
          <h2>TimelockGovernance</h2>
          {data?.security?.timelock ? (
            <>
              <div className="kv">
                <span>Contract</span>
                <LinkAddress address={data.security.timelock.address} />
              </div>
              <div className="kv">
                <span>Minimum Delay</span>
                <b>{Number(data.security.timelock.minDelay) / 3600} hours</b>
              </div>
              <div className="kv">
                <span>ECDSA Multisig</span>
                <LinkAddress address={data.security.timelock.multisig} />
              </div>
              <div className="kv">
                <span>ECDSA Admins Frozen (QuantumFreeze)</span>
                <b>{data.security.timelock.frozen ? "YES — PQGuard Only" : "No (Normal)"}</b>
              </div>
            </>
          ) : (
            <p>
              Set <code>VITE_TIMELOCK_ADDRESS</code> in <code>.env.local</code> to display live timelock
              telemetry.
            </p>
          )}
        </Card>

        <Card>
          <h2>PQGuard (Keccak-256 WOTS+ Merkle)</h2>
          {data?.security?.pqGuard ? (
            <>
              <div className="kv">
                <span>Contract</span>
                <LinkAddress address={data.security.pqGuard.address} />
              </div>
              <div className="kv">
                <span>Root Epoch / PQ Nonce</span>
                <b>
                  Epoch {String(data.security.pqGuard.rootEpoch)} · Nonce {String(data.security.pqGuard.pqNonce)}
                </b>
              </div>
              <div className="kv">
                <span>Active Merkle Root</span>
                <code className="mono">{P.shortAddress(data.security.pqGuard.merkleRoot)}</code>
              </div>
            </>
          ) : (
            <p>
              Set <code>VITE_PQGUARD_ADDRESS</code> in <code>.env.local</code> to display live post-quantum
              guard telemetry.
            </p>
          )}
        </Card>
      </div>
    </>
  );
}

function Security() {
  return (
    <>
      <PageTitle
        eyebrow="RISK & SECURITY DISCLOSURE"
        title="Verify before you trust."
        sub="Strictly non-custodial protocol architecture with honest engineering boundaries — zero 'unbreakable' claims."
      />
      <Card>
        <h2>Verified On-Chain Guarantees</h2>
        <ul className="risk-list">
          <li>
            <b>Permanent Engine Binding:</b> <code>BNUSD.sol</code> and <code>ReserveVault.sol</code> contain
            zero engine-migration functions; <code>mintRedeem</code> is bound once at deployment.
          </li>
          <li>
            <b>Conservative Reserve Accounting:</b> <code>ReserveVault.effectiveReserve()</code> reconciles
            accounted reserves against actual on-chain balances and isolates unsolicited donations.
          </li>
          <li>
            <b>Blacklist & Depeg Resilience:</b> Automatic <code>redeemBasket()</code> circuit breaker +{" "}
            <code>releaseOrEarmark()</code> / <code>claimFrozenCollateral()</code> prevents vault bricking.
          </li>
          <li>
            <b>Post-Quantum Emergency Guard:</b> Hash-only <code>Keccak-256 WOTS+</code> (<code>h=10</code>{" "}
            Merkle, <code>uint256[4]</code> bitmap) can trigger <code>QuantumFreeze</code> and execute
            post-freeze Timelock recovery.
          </li>
        </ul>
      </Card>
      <Card>
        <h2>Honest Limitations & Residual Risks</h2>
        <ul className="risk-list">
          <li>Not yet independently audited for Mainnet production; treat as a testnet prototype.</li>
          <li>Third-party stablecoin issuers (USDT/USDC) retain off-chain blacklist control on their own token contracts.</li>
          <li>End-user EOAs remain classical secp256k1 until BSC L1 and wallets adopt native PQC accounts.</li>
          <li>
            Centralized VDA obligations (such as FIU-IND registration, PMLA KYC, or 1% TDS collection) are out
            of scope for this strictly non-custodial, decentralized protocol.
          </li>
        </ul>
      </Card>
    </>
  );
}

function Developers() {
  return (
    <>
      <PageTitle
        eyebrow="DEVELOPERS"
        title="Open by design."
        sub="Integrate directly with permissionless BEP-20, EIP-2612 Permit, and ERC-2771 meta-transaction interfaces."
      />
      <div className="two-col">
        <Card>
          <h2>Local Hardhat & BSC Testnet Setup</h2>
          <p>
            Configure <code>VITE_CHAIN_ID=31337</code> (local Hardhat) or <code>97</code> (BSC Chapel Testnet)
            in <code>network-web/.env.local</code> with deployed addresses from{" "}
            <code>scripts/deploy-testnet.ts</code>.
          </p>
          <a href={REPO_URL} target="_blank" rel="noreferrer">
            Browse Solidity source & tests on GitHub ↗
          </a>
        </Card>
        <Card>
          <h2>Core Interfaces</h2>
          <ul className="risk-list">
            <li>
              <code>MintRedeem.mint(collateral, amount)</code> & <code>mintTo(...)</code>
            </li>
            <li>
              <code>MintRedeem.redeemWithPermit(...)</code> & <code>redeemBasketWithPermit(...)</code>
            </li>
            <li>
              <code>ReserveVault.effectiveReserve(token)</code> & <code>isVaultBlacklisted(token)</code>
            </li>
            <li>
              <code>OracleRouter.lockFeedPermanently(collateral)</code>
            </li>
          </ul>
        </Card>
      </div>
    </>
  );
}

function Docs() {
  const docs = [
    ["README.md", "Protocol Overview, Contract Topology & Portal Architecture"],
    ["01_BNUSD_STABLECOIN_SPEC.md", "01 — BNUSD Multi-Collateral Stablecoin & ReserveVault Specification"],
    ["02_P2P_ESCROW_AND_ZKTLS_SPEC.md", "02 — 10-State Non-MAD P2P Escrow, Blind Jury & zkTLS Specification"],
    ["03_CRYPTOGRAPHY_AND_KEY_MANAGEMENT_SPEC.md", "03 — Post-Quantum Cryptography (NIST PQC + WOTS+ PQGuard) Specification"],
    ["04_THREAT_MODEL_19_VULN_AND_COMPLIANCE.md", "04 — 19-Vulnerability Threat Model, Non-Custodial Scope & Phase 1→2 Roadmap"],
    ["05_AUDIT_AND_VERIFICATION_RUBRIC.md", "05 — Independent Protocol Auditor & Adversarial Red-Team Rubric"],
  ];

  return (
    <>
      <PageTitle
        eyebrow="ENGINEERING SPECIFICATIONS"
        title="Protocol documentation."
        sub="Formal English engineering specifications paired with accessible Hinglish walkthroughs."
      />
      <Card>
        <h2>Specification Index (DSC-BNUSD)</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Document</th>
                <th>Scope</th>
                <th>Link</th>
              </tr>
            </thead>
            <tbody>
              {docs.map(([file, desc]) => (
                <tr key={file}>
                  <td className="mono">{file}</td>
                  <td>{desc}</td>
                  <td>
                    <a href={`${REPO_URL}/blob/main/${file}`} target="_blank" rel="noreferrer">
                      Read on GitHub ↗
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </>
  );
}

createRoot(document.getElementById("root")).render(<App />);
