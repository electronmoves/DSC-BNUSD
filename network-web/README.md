# BlockNexa Networks (`networks.blocknexa.in`)

Strictly non-custodial Web3 frontend for the **BlockNexa / BNUSD Open Reserve Protocol** on BNB Smart Chain Testnet (`97`) and Local Hardhat (`31337`).

## Key Capabilities
- **10-Route Navigation (No Governance Tab):** `Overview`, `Mint`, `Redeem`, `Transfer`, `P2P Escrow`, `Reserves`, `Protocol`, `Security`, `Developers`, `Docs`.
- **On-Chain Wiring Verification:** Every read/write verifies `BNUSD.mintRedeem()`, `ReserveVault.mintRedeem()`, `MintRedeem.bnusd()`, `MintRedeem.vault()`, `MintRedeem.oracleRouter()`, `P2PEscrow.bnusd()`, and `decimals == 18` before enabling wallet writes.
- **1-Click Wallet UX:** `wallet_watchAsset` (`+ Add BNUSD`) for MetaMask & Trust Wallet + **1-Click `EIP-2612` Permit** redemptions (`redeemWithPermit` / `redeemBasketWithPermit`) + `claimFrozenCollateral()` UI.
- **Live Transparency:** Displays `effectiveReserve()`, `accountingReserve()`, `totalFrozenClaims()`, live `OracleRouter.feeds(asset).permanentlyLocked` status, `TimelockGovernance`, `PQGuard`, and a complete public disclosure of removed vs. remaining administrative powers.

## Quick Start
```bash
cp .env.example .env.local
# Fill in deployed contract addresses from scripts/deploy-testnet.ts
npm install
npm test
npm run dev
npm run build
```
