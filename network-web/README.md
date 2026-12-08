# BlockNexa Network — DSC / BNUSD testnet frontend

Independent static Web3 application intended for **network.blocknexa.in**. The existing BlockNexa fiat application, repository, database, authentication and DNS are not part of this app. The current Solidity token is still named BNUSD, so the interface labels actual on-chain transactions BNUSD rather than pretending DSC has already been deployed.

## Run locally

Use Node.js 20+ (prefer a supported LTS version).

```sh
cd network-web
npm install
cp .env.example .env.local
npm run dev
```

On Windows PowerShell use `Copy-Item .env.example .env.local` instead of `cp`. Open the localhost URL printed by Vite. The shell works without addresses, but writes and live figures stay disabled until all five public testnet contract addresses are configured.

Configure the five values from your actual BSC Testnet deployment (chain ID 97): BNUSD, ReserveVault, MintRedeem, OracleRouter, P2PEscrow. Complete the one-time engine bindings and required timelocked collateral/escrow configuration before using the app. Verify all bytecode and addresses on the explorer independently. VITE variables are public; never put private keys or API secrets in them.

## What works in the source

- Public on-chain snapshots, actual/effective/accounted collateral balances, frozen claims, reported liquid reserve ratio, feed health and basket mode.
- Injected-wallet connection (MetaMask or a Trust Wallet browser/provider), account/chain change handling and chain switching.
- Exact-amount ERC-20 approvals, mint, single-asset and basket redemption, and direct token transfers.
- P2P testnet sell offers, recent order lookup, zero-token-deposit reservations, synthetic payment claims, cooperative seller release, cancellation, expiry refund and dispute initiation/payout.
- Explicit deployment wiring validation and a testnet-only transaction guard.

The UI does not submit forged proofs to MockZkTlsVerifier. P2P is a simulation; the synthetic reference only exercises the claim flow. Do not use real bank details, actual UTRs or real INR. A zero-token-deposit buyer still needs test BNB for transaction gas. No relayer service, WalletConnect project, real fiat verification, KYC/AML, manual admin review backend or production arbitration service is included. The frontend cannot enforce the underlying contract's liveness or prevent off-chain payment fraud. No Governance tab is included; remaining administrative authority is disclosed on the Protocol page.

## Build and isolate

```sh
npm run build
npm run preview
```

Set the independent static host project root to `network-web`, build command `npm install && npm run build`, output directory `dist`. Configure public environment values in that host. Use hash routes (no API or Express server required). Assign **network.blocknexa.in** as a separate custom domain. Add only its provider-specified DNS record; do not alter the existing apex or other records. Keep the original fiat site's cookies host-only; subdomains are distinct origins but same-site. Do not share authentication, service workers, deployment secrets or permissive CORS. For stronger cross-site isolation a separate registrable domain is necessary.

For production, use a restrictive CSP (allow only intended RPC connections), HTTPS, immutable/versioned assets, a reproducible lockfile, verified deployment manifests, independent smart-contract audits and frontend review. Real fiat integration requires an authenticated payment source, private evidence storage, independent verification/dispute policy, compliance review and an appropriately licensed/registered operator where applicable. Do not enable mainnet by simply changing a chain ID.

## Validation status

Source is a development prototype. No deployment addresses are bundled. Run the build, validate the exact ABI against compiled artifacts and exercise every transaction with local/testnet contracts and disposable test assets before deploying. No independent audit or successful end-to-end test is asserted here.
