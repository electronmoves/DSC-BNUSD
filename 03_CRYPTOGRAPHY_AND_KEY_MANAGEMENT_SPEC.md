# 03 — Cryptography & Key-Management Specification (`BlockNexa / BNUSD Protocol`)

> **Document ID:** `BNUSD-SPEC-03`  
> **Scope:** Requirements **R3** (Post-Quantum & Defense-in-Depth Cryptography), **R5** (Key-Management Tiers & Governance Boundaries), **`blocknexa.in` 9-Control Security Baseline Integration**, and **R6** (Bilingual Formal English + Roman-Script Hinglish Accessibility)  
> **Canonical Alignment:** 100% aligned with `PROJECT.md` Interface Contracts (`BNUSD.sol`, `ReserveVault.sol`, `MintRedeem.sol`, `OracleRouter.sol`, `P2PEscrow.sol`, `ArbitratorRegistry.sol`, `RelayerForwarder.sol`, `TimelockGovernance.sol`, `PQGuard.sol`, `IPQVerifier.sol`) and Core System Invariants #1–#5.  
> **Document Type:** Production Engineering Specification ONLY (no `.sol`, `.ts`, or `.py` source files; Solidity interfaces and cryptographic pseudocode are normative design specs).

---

## Non-Negotiable Engineering Disclaimer & Core Cryptographic Invariant

1. **Zero Homemade Primitives:** BlockNexa / BNUSD **forbids** all custom block ciphers, custom stream ciphers, custom hash functions, custom elliptic curves, or unreviewed cryptographic combiners. Every primitive in this specification is a finalized NIST standard (`FIPS 202`, `FIPS 203`, `FIPS 204`, `FIPS 205`, `SP 800-38D`, `SP 800-56Cr2`), an IETF/IRTF RFC or working specification (`RFC 5869`, `RFC 8439`, `RFC 10024`, `draft-irtf-cfrg-xchacha`, `draft-connolly-cfrg-xwing-kem`), or the peer-reviewed `BLAKE3` specification.
2. **Zero "Unbreakable" Claims:** No cryptographic system is "unbreakable," "quantum-proof forever," or "100% immune to compromise." All security properties in this document are explicitly scoped to stated mathematical assumptions (Module-LWE/Module-SIS, hash preimage/second-preimage resistance, AES/ChaCha20 PRP/PRF security, ECDLP), operational key-custody boundaries, and hardware/endpoint realities.
3. **Core System Invariant #5 — Dual-Defense PQC Invariant (`PROJECT.md`):**
   > *No single cryptographic primitive failure (classical ECDLP/ECDSA, lattice ML-KEM/ML-DSA, or single AEAD/hash) collapses off-chain confidentiality, integrity, or high-privilege governance safety.*
4. **Core System Invariant #2 — Zero-Privilege Custody Invariant (`PROJECT.md`):**
   > *No address outside `MintRedeem.sol` can mint/burn `BNUSD` or release protected collateral from `ReserveVault.sol`. Neither `PQGuard.sol`, `TimelockGovernance.sol`, `PauseGuardian`, nor `blocknexa.in` HSM keys possess any admin `mint()` or `ReserveVault.withdraw()`/`sweep()` capability.*

---

## Section 1: Standards-Based Post-Quantum Primitives & Hybrid Combiners

### 1.1 Master Cryptographic Primitive & Parameter Registry

All off-chain services (`blocknexa.in` API, KYC vault, payout engine, relayer workers, oracle/zkTLS attestation signers, and key-ceremony tooling) and transport links use the exact parameter sets below.

| Primitive | Standard / Reference | Parameter Set / Group | Security Level | Exact Key / Payload Sizes (Bytes) | Protocol Role |
|---|---|---|---|---|---|
| **`ML-KEM-1024`** | NIST FIPS 203 | `ML-KEM-1024` | NIST Category 5 ($\approx$ AES-256) | `ek`: **1,568 B**<br>`dk`: **3,168 B**<br>`ct`: **1,568 B**<br>`ss`: **32 B** | Post-quantum KEM component for KMS envelope encryption, service-mesh key establishment, encrypted escrow VPA handoff, and Harvest Now, Decrypt Later (HNDL) defense. |
| **TLS 1.3 Hybrid (Edge)** | IETF RFC 10024 | `X25519MLKEM768` (`0x11EC`) | NIST Level 3 PQ + 128-bit classical | Wire group `0x11EC` (`X25519` 32 B + `ML-KEM-768` `ek` 1,184 B / `ct` 1,088 B) | Public edge TLS 1.3 on `blocknexa.in` and `blocknexa.network` gateways for broad modern browser compatibility (Chrome, Firefox, Edge, Safari/Cloudflare edge). |
| **TLS 1.3 Hybrid (Internal mTLS)** | IETF RFC 10024 | `SecP384r1MLKEM1024` (`0x11ED`) | NIST Level 5 PQ + 192-bit classical | Wire group `0x11ED` (`P-384` uncompressed 97 B + `ML-KEM-1024` `ek` 1,568 B / `ct` 1,568 B) | Mutual TLS (mTLS) between `blocknexa.in` API, ledger DB, HSM/KMS enclave, `RelayerForwarder` workers, and oracle/zkTLS verifiers. |
| **Application Hybrid KEM** | NIST SP 800-56Cr2 + X-Wing-style combiner | `X25519 + ML-KEM-1024` | NIST Level 5 PQ + 128-bit classical | Combined `pk`: **1,600 B** (1,568 + 32)<br>Combined `ct`: **1,600 B** (1,568 + 32)<br>Combiner digest: **64 B** (`SHA3-512`) | Encrypting KYC PII, UTR proofs, key backups, and `P2PEscrow.sol` encrypted seller UPI VPA handoffs against HNDL. |
| **`ML-DSA-87`** | NIST FIPS 204 | `ML-DSA-87` | NIST Category 5 | `pk`: **2,592 B**<br>`sk`: **4,896 B**<br>`sig`: **4,627 B**<br>`ctx`: **$\le$ 255 B** | Operational PQC digital signatures for `blocknexa.in` API/quote attestations, oracle price/status attestations, zkTLS verifier receipts, payout leases, and ledger checkpoints. |
| **`SLH-DSA`** | NIST FIPS 205 | `SLH-DSA-SHA2-256s` / `SLH-DSA-SHAKE-256s` (`256s`) and `256f` | NIST Category 5 | `pk`: **64 B** (`sk`: 128 B)<br>`sig` (`256s`): **29,792 B**<br>`sig` (`256f`): **49,856 B** | Stateless hash-based cold root-of-trust, release/binary signing, long-lived governance & recovery bundles (immune to lattice cryptanalysis). |
| **`AES-256-GCM`** | NIST SP 800-38D | 256-bit key | 256-bit confidentiality / 128-bit auth tag | Key: **32 B**<br>Nonce (`N1`): **12 B** (96-bit)<br>Tag (`T1`): **16 B** (128-bit) | Inner AEAD layer in Dual-Cipher Cascade (AES-NI hardware accelerated, FIPS 140-3 compliant). |
| **`XChaCha20-Poly1305`** | `draft-irtf-cfrg-xchacha` + RFC 8439 | 256-bit key | 256-bit confidentiality / 128-bit auth tag | Key: **32 B**<br>Nonce (`N2`): **24 B** (192-bit)<br>Tag (`T2`): **16 B** (128-bit) | Outer AEAD layer in Dual-Cipher Cascade (ARX stream cipher, 192-bit nonce eliminates random collision hazard). |
| **`SHA3-512`** | NIST FIPS 202 | Keccak sponge (`c = 1024`) | 256-bit collision / 512-bit preimage (128-bit PQ collision) | Digest: **64 B** | Hybrid KEM combiner, HKDF-HMAC-SHA3-512, dual-hash ledger chaining, domain-separated commitments. |
| **`BLAKE3`** | BLAKE3 Specification | 7-round ChaCha-like ARX Merkle (`1 KiB` chunks) | 256-bit classical / 128-bit PQ collision (512-bit XOF available) | Key: **32 B**<br>Digest: **32 B** (or **64 B** XOF) | High-throughput parallel Merkle integrity, `derive_key` context KDF, idempotency digests, dual-hash ledger chaining. |

---

### 1.2 TLS 1.3 Hybrid Transport (`IETF RFC 10024`)

To defeat passive network traffic recording ("Harvest Now, Decrypt Later" — HNDL) while preserving real-world client compatibility:

1. **Public Edge Endpoints (`blocknexa.in`, `blocknexa.network` API mirrors):**
   - Terminate TLS 1.3 (minimum TLS 1.3; TLS 1.2 and earlier **disabled** on authenticated/API routes) with key-share preference order:
     1. `X25519MLKEM768` (`0x11EC`, IETF RFC 10024) — primary for all modern Chromium, Gecko, and edge CDN clients.
     2. `SecP384r1MLKEM1024` (`0x11ED`, IETF RFC 10024) — accepted when offered by security-hardened clients/SDKs.
     3. Classical `X25519` (`0x001D`) / `secp256r1` (`0x0017`) — **permitted ONLY** for static unauthenticated public asset fetches on `blocknexa.network` (where all data is public BSC blockchain state); **rejected** for authenticated `blocknexa.in` PII/KYC/payout uploads if client policy requires PQC (or flagged in audit telemetry for legacy mobile WebViews during Phase 1 grace).
2. **Internal East-West Service Mesh (`blocknexa.in` ↔ HSM/KMS ↔ Relayer Workers ↔ Oracle/zkTLS Attesters):**
   - Enforce **strict mTLS 1.3** requiring `SecP384r1MLKEM1024` (`0x11ED`) with **no fallback to classical-only key exchange**.
   - Service certificates carry dual authentication: classical `ECDSA P-384` (for standard TLS 1.3 peer verification where required by runtime) paired with application-layer `ML-DSA-87` session-binding tokens inside the mTLS request envelope until full PQ X.509 certificate chains (`ML-DSA-87`) are supported uniformly across all Envoy/Go/Rust runtimes.

---

### 1.3 Application-Layer Hybrid KEM (`NIST SP 800-56Cr2` + X-Wing-Style `X25519 + ML-KEM-1024`)

Transport TLS only protects data *in transit*. Sensitive records stored at rest (KYC PAN/Aadhaar documents, bank/AA/zkTLS UTR proofs, encrypted key backups, and ephemeral Seller UPI VPA handoffs) remain vulnerable to future quantum decryption of database snapshots or on-chain/IPFS ciphertexts unless protected at the application layer.

#### 1.3.1 Encapsulation & Combiner Specification

BlockNexa adapts the `draft-connolly-cfrg-xwing-kem` construction (`NIST SP 800-56Cr2` dual-secret concatenation with full ciphertext & public-key transcript binding) upgraded to **`ML-KEM-1024` + `X25519`**:

- **Recipient Long-Term / Ephemeral Hybrid Public Key (`pk_hybrid`, 1,600 B):**
  $$\text{pk}_{\text{hybrid}} = \text{ek}_{\text{ML-KEM-1024}} \ (1{,}568\text{ B}) \;\|\; \text{pk}_{\text{X25519}} \ (32\text{ B})$$
- **Encapsulation (`Encaps(pk_hybrid)`):**
  1. Validate `len(ek_MLKEM) == 1568` and `len(pk_X25519) == 32`; validate `ek_MLKEM` via FIPS 203 Encapsulation Key Check (modulus reduction check on polynomial coefficients); reject all-zero `X25519` public key or low-order points (`ss_X25519 == 0x00^32`).
  2. Run `(ct_MLKEM, ss_MLKEM) = ML-KEM-1024.Encaps(ek_MLKEM)` using OS CSPRNG (`32 B` `ss_MLKEM`, `1,568 B` `ct_MLKEM`).
  3. Generate ephemeral `(sk_e, ct_X25519) = X25519.KeyGen()`; compute `ss_X25519 = X25519(sk_e, pk_X25519)` (`32 B` each). Abort if `ss_X25519` is all-zero (`0x00^32`). Zeroize `sk_e` immediately after ECDH.
  4. Compute domain-separated, transcript-bound master key `IKM` (`64 B` / 512 bits):
     $$\text{IKM} = \text{SHA3-512}\big(\text{ss}_{\text{MLKEM}} \;\|\; \text{ss}_{\text{X25519}} \;\|\; \text{ct}_{\text{MLKEM}} \;\|\; \text{pk}_{\text{MLKEM}} \;\|\; \text{ct}_{\text{X25519}} \;\|\; \text{pk}_{\text{X25519}} \;\|\; \text{"BNUSD-HYBRID-KEM-v1"}\big)$$
  5. Output `(ct_hybrid, IKM)` where `ct_hybrid = ct_MLKEM || ct_X25519` (**1,600 B**).

- **Decapsulation (`Decaps(dk_hybrid, ct_hybrid)`):**
  1. Validate `len(ct_hybrid) == 1600`.
  2. Run `ss_MLKEM = ML-KEM-1024.Decaps(dk_MLKEM, ct_MLKEM)`. Note: Per NIST FIPS 203, `ML-KEM-1024.Decaps` uses **implicit rejection** — if `ct_MLKEM` was tampered with, it returns a pseudorandom secret derived from `dk`'s secret rejection seed `z` and `ct_MLKEM`, preventing CCA padding/decryption-failure oracles.
  3. Compute `ss_X25519 = X25519(sk_X25519, ct_X25519)`. Check `constant_time_is_zero(ss_X25519)`; if zero, reject and abort.
  4. Recompute `IKM` via the identical `SHA3-512(...)` transcript formula. Downstream AEAD tag verification (`T2`, `T1`) authenticates the entire envelope and catches any tampered `ct_MLKEM` via opaque `DECRYPTION_FAILED`.

#### 1.3.2 Exact Protocol Uses of Application Hybrid KEM

| Data Class | Encryption Key Holder | HNDL Threat Mitigated | Storage / Transit Surface |
|---|---|---|---|
| **PMLA KYC PII** (PAN, Aadhaar masked ref, bank account/IFSC, selfie hash) | HSM-resident `HybridKey_KYC` (`key_epoch` rotated quarterly) | Subpoenaed/leaked backups decrypted 10 years later by a CRQC (5-year PMLA retention window falls squarely inside CRQC timeline). | Encrypted DB column + encrypted cold PMLA archive |
| **UPI UTR & Bank/AA/zkTLS Proofs** | `HybridKey_Forensic` + Order-specific HKDF | Prevents historical trade graph & Indian bank VPA correlation by passive scrapers or future quantum adversaries. | `blocknexa.in` Forensic Evidence Vault + IPFS/object store |
| **Seller UPI VPA Handoff in `P2PEscrow.sol`** | Buyer's per-order ephemeral `pk_hybrid_buyer` (1,600 B) or `blocknexa.network` session key | Raw UPI VPA (`alice@okaxis`) is **NEVER** written in plaintext on BSC; only `vpaHash = keccak256(abi.encode(vpa, salt))` is stored on-chain while `(vpa, salt, orderMemo)` is encapsulated to Buyer upon `LOCKED`. | P2P Relayer / Encrypted event / IPFS pointer |
| **Disaster Recovery & Root Key Backups** | M-of-N Shamir shares encrypted per Custodian `pk_hybrid` | Prevents offline backup interception from yielding classical or lattice-only decryption. | Air-gapped hardware media / off-site vaults |

---

### 1.4 Post-Quantum Digital Signatures (`ML-DSA-87` & `SLH-DSA`)

BlockNexa employs a **two-tier PQC signature portfolio** separating high-frequency operational signing (`ML-DSA-87`) from ultra-conservative cold root/recovery signing (`SLH-DSA`):

1. **`ML-DSA-87` (NIST FIPS 204 — Operational Attestations):**
   - **Sizes:** `pk = 2,592 B`, `sk = 4,896 B`, `sig = 4,627 B`.
   - **Context Binding (`ctx`, max 255 bytes):** Every signing call MUST supply a non-empty domain context string so signatures from one subsystem cannot be replayed in another:
     - `"BNUSD-API-SESSION-v1"` — `blocknexa.in` authenticated session assertions
     - `"BNUSD-QUOTE-v1"` — server-validated amount/TDS/liquidity quotes
     - `"BNUSD-ORACLE-ATTEST-v1"` — off-chain oracle/fallback health attestations
     - `"BNUSD-ZKTLS-RECEIPT-v1"` — zkTLS / RBI AA verifier committee receipts
     - `"BNUSD-PAYOUT-LEASE-v1"` — worker payout lock leases
     - `"BNUSD-LEDGER-CKPT-v1"` — periodic dual-hash ledger Merkle checkpoints
   - **Signing Mode:** Use **Hedged `ML-DSA-87`** (`rnd` drawn from HSM CSPRNG) inside `blocknexa.in` HSMs to protect against differential power/fault-injection side channels, and **Deterministic `ML-DSA-87`** (`rnd = 0^32`) only in reproducible build/checkpoint pipelines where deterministic output is explicitly audited.
   - **Fail-Closed Verification:** Reject if `len(sig) != 4627`, `len(pk) != 2592`, `len(ctx) > 255`, or `ML-DSA-87.Verify(pk, M, sig, ctx) != true`.

2. **`SLH-DSA` (NIST FIPS 205 — Stateless Hash-Based Root of Trust):**
   - **Parameter Sets:**
     - `SLH-DSA-SHA2-256s` (or `SHAKE-256s`): `pk = 64 B`, `sk = 128 B`, `sig = 29,792 B` — used for **cold root-of-trust certificates, `PQGuard` Merkle root endorsement manifests, and emergency recovery bundles** (smaller signature, slower signing acceptable for cold ops).
     - `SLH-DSA-SHA2-256f` (or `SHAKE-256f`): `pk = 64 B`, `sk = 128 B`, `sig = 49,856 B` — used for **software release/binary/deployment-artifact signing** where fast CI/air-gapped signing is desired.
   - **Why Both `ML-DSA-87` and `SLH-DSA`?** `ML-DSA-87` relies on Module-LWE / Module-SIS structured lattices (fast, 4.6 KB sigs), whereas `SLH-DSA` relies **exclusively on hash function security** (SHA-256 or SHAKE256). Even if a future cryptanalytic breakthrough weakens structured lattices, `SLH-DSA` cold root keys and release artifacts remain unbroken under hash assumptions alone.

---

### Asaan Samajh / Hinglish Walkthrough (Section 1)

- **Kya Problem Hai?**
  Aaj ke standard internet locks (`ECDSA`, `X25519`, `RSA`) classical computers ke liye strong hain, par ek future **Cryptographically Relevant Quantum Computer (CRQC)** Shor's algorithm use karke inhe tod sakta hai. Iska sabse bada immediate khatra **"Harvest Now, Decrypt Later" (HNDL)** hai: attackers aaj hi `blocknexa.in` ka encrypted traffic, KYC PAN/Aadhaar archives, ya `P2PEscrow.sol` ka Seller UPI VPA metadata record karke store kar sakte hain, aur 5–10 saal baad quantum computer aane par decrypt kar sakte hain.
- **Protocol Kaise Bachata Hai?**
  Hum koi bhi homemade crypto nahi banate — sirf **NIST aur IETF ke peer-reviewed standards** use karte hain, woh bhi **hybrid defense-in-depth** mein:
  - Browser aur backend connections (`blocknexa.in` / `blocknexa.network`) par **TLS 1.3 Hybrid (`RFC 10024`)** lagta hai: edge par `X25519MLKEM768` (`0x11EC`) aur internal HSM/relayer servers ke beech `SecP384r1MLKEM1024` (`0x11ED`).
  - Stored KYC PII, UTR proofs, aur `P2PEscrow` Seller VPA handoff ke liye **`X25519 + ML-KEM-1024`** hybrid KEM (`SHA3-512` transcript combiner ke saath) use hota hai — matlab attacker ko data padhne ke liye classical aur lattice **dono** todne padenge.
  - API quotes, oracle/zkTLS receipts, aur ledger checkpoints par **`ML-DSA-87`** (`4,627 B` sig) sign hota hai, jabki cold root keys aur emergency recovery bundles par hash-only **`SLH-DSA`** lagta hai taaki agar kal ko lattice math weak bhi ho jaaye, root-of-trust surakshit rahe.
- **Impossibility / Sach Kya Hai?**
  Hum "unbreakable" ka claim nahi karte. Yeh layer endpoint malware (agar user ke phone/laptop mein hi virus hai) ya operational key leakage ko nahi rok sakti; yeh sirf network sniffing, HNDL storage theft, aur single-assumption cryptographic breaks se bachati hai.

### Quick Verification Check (Section 1)
- Verify every off-chain KEM/signature/TLS configuration rejects non-hybrid classical fallback on internal mTLS (`SecP384r1MLKEM1024`), validates exact FIPS 203/204/205 byte lengths (`ML-KEM-1024`: `ek=1568, ct=1568, ss=32`; `ML-DSA-87`: `pk=2592, sig=4627`; `SLH-DSA-256s`: `pk=64, sig=29792`), and never writes raw Seller UPI VPA strings to BSC calldata or storage.

---

## Section 2: Dual-Cipher AEAD Cascade & Dual-Hash Ledger Chaining

### 2.1 HKDF (`HMAC-SHA3-512`, RFC 5869) Subkey Separation & Strict Nonce Governance

Every off-chain encrypted artifact (KYC PII record, UTR proof blob, encrypted VPA handoff, key backup) MUST be encrypted with a **two-cipher Encrypt-then-Encrypt AEAD cascade** (`AES-256-GCM` inner + `XChaCha20-Poly1305` outer) using cryptographically independent subkeys.

1. **Key Derivation (`RFC 5869` over `HMAC-SHA3-512`):**
   Given `IKM` (`64 B` from `X25519 + ML-KEM-1024` combiner, or HSM master wrapping key) and a per-record CSPRNG `salt` (`32 B`):
   $$\text{PRK} = \text{HKDF-Extract}_{\text{HMAC-SHA3-512}}(\text{salt},\; \text{IKM}) \quad [64\text{ B}]$$
   $$K_{\text{aes}} = \text{HKDF-Expand}_{\text{HMAC-SHA3-512}}(\text{PRK},\; \text{"BNUSD-v1|AEAD-INNER|AES-256-GCM|"} \,\|\, \text{key\_epoch},\; 32) \quad [32\text{ B}]$$
   $$K_{\text{xchacha}} = \text{HKDF-Expand}_{\text{HMAC-SHA3-512}}(\text{PRK},\; \text{"BNUSD-v1|AEAD-OUTER|XChaCha20-Poly1305|"} \,\|\, \text{key\_epoch},\; 32) \quad [32\text{ B}]$$
   *(High-throughput streaming alternative when HSM-offloaded: `BLAKE3.derive_key` with distinct context strings `"BNUSD-v1 AEAD-INNER AES-256-GCM <key_epoch>"` and `"BNUSD-v1 AEAD-OUTER XChaCha20-Poly1305 <key_epoch>"`. Either way, $K_{\text{aes}}$ and $K_{\text{xchacha}}$ share zero key material: compromise of one yields zero bits of the other.)*

2. **Strict Nonce Safety Rules:**
   - **Inner `AES-256-GCM` (`N1`, 12 B / 96 bits):** In `AES-GCM`, **any nonce repeat under the same $K_{\text{aes}}$ is catastrophic** — it leaks the XOR of plaintexts and allows recovery of the GHASH authentication key $H$. Under random 96-bit nonces, the NIST SP 800-38D birthday collision hazard triggers near $2^{32}$ messages. Therefore, BlockNexa mandates one of two strict modes:
     - **Mode A (Preferred for Data-at-Rest / Ephemeral KEM Records):** Per-record unique `salt` (`32 B` CSPRNG) derives a unique single-use $K_{\text{aes}}$ per record, with `N1 = 0x000000000000000000000001` (exactly 1 encryption per $K_{\text{aes}}$).
     - **Mode B (HSM Streaming / High-Rate Envelope Key):** Construct `N1 = node_id (32 bits) || monotonic_counter (64 bits)` stored in atomic HSM/non-volatile counter memory, and **forcibly rotate `key_epoch` strictly before $2^{30}$ (`1,073,741,824`) messages** (leaving a $4\times$ safety margin below $2^{32}$).
   - **Outer `XChaCha20-Poly1305` (`N2`, 24 B / 192 bits):** Generated fresh per encryption via OS CSPRNG (`getrandom`). Because `N2` is 192 bits, the birthday bound is $2^{96}$ messages — immune to random nonce collisions and resilient even under accidental VM snapshot rollback of an application node.

---

### 2.2 `Encrypt-then-Encrypt` Cascade, Bound `AAD`, Envelope Format & Fail-Closed Decryption

1. **Immutable Associated Data (`AAD`):**
   Every record binds its contextual metadata into both AEAD authentication tags so ciphertexts cannot be transplanted across users, tables, epochs, or timestamps:
   $$\text{AAD} = \text{"BNUSD-AEAD-v1"} \;\|\; \text{proto\_ver}_{[2\text{B}]} \;\|\; \text{key\_epoch}_{[4\text{B}]} \;\|\; \text{record\_id}_{[32\text{B}]} \;\|\; \text{tenant\_id}_{[16\text{B}]} \;\|\; \text{timestamp\_utc}_{[8\text{B}]}$$

2. **Encryption Pipeline (`Seal`):**
   - **Step 1 (Inner Layer — NIST SP 800-38D):**
     $$(C_1,\; T_1) = \text{AES-256-GCM.Seal}(K_{\text{aes}},\; N_1,\; \text{Plaintext},\; \text{AAD})$$
     where $|T_1| = 16\text{ B}$ and $|C_1| = |\text{Plaintext}|$.
   - **Step 2 (Outer Layer — `draft-irtf-cfrg-xchacha` / RFC 8439):**
     $$(C_2,\; T_2) = \text{XChaCha20-Poly1305.Seal}(K_{\text{xchacha}},\; N_2,\; (N_1 \;\|\; C_1 \;\|\; T_1),\; \text{AAD})$$
     where $|T_2| = 16\text{ B}$ and $|C_2| = 12 + |C_1| + 16\text{ B}$.
   - **Step 3 (Zeroize):** Zeroize $K_{\text{aes}}, K_{\text{xchacha}}, \text{PRK}, \text{IKM}, C_1, T_1, \text{Plaintext}$ from ephemeral memory buffers.

3. **Canonical Storage / Wire Envelope:**
   ```text
   +------------+-------------+-----------+----------+-------------------+----------+
   | version    | key_epoch   | salt      | N2       | C2                | T2       |
   | (2 bytes)  | (4 bytes)   | (32 bytes)| (24 bytes)| (28 + |M| bytes) | (16 bytes)|
   +------------+-------------+-----------+----------+-------------------+----------+
   ```
   - `version`: `0x0001` (2-byte big-endian uint16).
   - `key_epoch`: 4-byte big-endian uint32 identifying the active KMS/KEM epoch.
   - `salt`: 32-byte CSPRNG HKDF salt.
   - `N2`: 24-byte outer `XChaCha20-Poly1305` nonce.
   - `C2`: Encrypted inner envelope (`N1 || C1 || T1`).
   - `T2`: 16-byte outer Poly1305 authentication tag.
   *(When paired with `X25519 + ML-KEM-1024`, `ct_hybrid` (1,600 B) precedes or wraps `salt` inside the KEM envelope header.)*

4. **Fail-Closed Constant-Time Decryption (`Open`):**
   1. Parse `version`, `key_epoch`, `salt`, `N2`, `C2`, `T2`; verify minimum byte length (`>= 2 + 4 + 32 + 24 + 28 + 16 = 106 B`).
   2. Derive $K_{\text{aes}}$ and $K_{\text{xchacha}}$ for `key_epoch` and `salt`.
   3. **Outer Verification FIRST:** Execute `XChaCha20-Poly1305.Open(K_xchacha, N2, C2, T2, AAD)` using constant-time Poly1305 tag comparison. If invalid, **abort immediately**, zeroize keys, and return opaque `DECRYPTION_FAILED`. Never inspect or expose `C2` bytes on tag failure.
   4. Unwrap `N1 (12 B) || C1 || T1 (16 B)` from verified plaintext of outer layer.
   5. **Inner Verification SECOND:** Execute `AES-256-GCM.Open(K_aes, N1, C1, T1, AAD)` using constant-time GHASH tag comparison. If invalid, **abort immediately**, zeroize buffers, and return the **exact same opaque `DECRYPTION_FAILED`** error (preventing padding/oracle differentiation between outer and inner failures).
   6. Return `Plaintext` only after both `T2` and `T1` verify.

---

### 2.3 Dual-Hash Ledger & Commitment Chaining (`SHA3-512` + `BLAKE3`)

To eliminate single-hash collision or extension vulnerabilities across financial audit logs (`blocknexa.in` chained financial ledger, TDS records, and PoR snapshots), every ledger entry $i \ge 0$ maintains **two parallel, cross-linked cryptographic chains**:

1. **Canonical Row Serialization:**
   Before hashing row $i$, serialize its fields deterministically as `canonical_row_bytes_i` (length-prefixed big-endian binary tuple or RFC 8785 JSON Canonicalization Scheme `JCS`):
   `canonical_row_bytes_i = seq_i || timestamp_utc || event_type || order_id || user_id_hash || asset || delta_amount || balance_after || utr_hash || bsc_tx_hash || prev_seq`

2. **Genesis Anchor ($i = 0$):**
   $$\text{prev\_blake3}_0 = \text{BLAKE3}(\text{"BNUSD-LEDGER-GENESIS-v1"})$$
   $$\text{prev\_sha3}_0 = \text{SHA3-512}(\text{"BNUSD-LEDGER-GENESIS-v1"})$$

3. **Row Chaining Equations ($i \ge 1$, and applied to row $0$ using genesis constants):**
   $$\text{entry\_blake3}_i = \text{BLAKE3}_{\text{derive\_key}}\big(\text{"BNUSD-LEDGER-v1"},\; \text{prev\_blake3}_i \;\|\; \text{prev\_sha3}_i \;\|\; \text{canonical\_row\_bytes}_i\big) \quad [32\text{ B or } 64\text{ B XOF}]$$
   $$\text{entry\_sha3}_i = \text{SHA3-512}\big(\text{"BNUSD-LEDGER-v1"} \;\|\; \text{prev\_sha3}_i \;\|\; \text{entry\_blake3}_i \;\|\; \text{canonical\_row\_bytes}_i\big) \quad [64\text{ B}]$$
   *(where $\text{prev\_blake3}_i = \text{entry\_blake3}_{i-1}$ and $\text{prev\_sha3}_i = \text{entry\_sha3}_{i-1}$).*

4. **Verification & Tamper Invariant:**
   - Notice the cross-binding: `entry_blake3_i` depends on both `prev_blake3` and `prev_sha3`, while `entry_sha3_i` depends on `prev_sha3` AND `entry_blake3_i`.
   - Forging or altering any historical row $k < i$ without detection requires finding a simultaneous collision/second-preimage across **both** `BLAKE3` (ChaCha-derived ARX Merkle construction) and `SHA3-512` (Keccak sponge construction).
   - Periodic ledger checkpoints `(seq_i, entry_blake3_i, entry_sha3_i, merkle_root_blake3)` are signed with **`ML-DSA-87`** (operational hourly) and anchored in cold **`SLH-DSA`** manifests (daily) + optional BSC calldata/event anchor hash.

---

### Asaan Samajh / Hinglish Walkthrough (Section 2)

- **Kya Problem Hai?**
  Agar poora KYC aur UTR data sirf ek hi encryption cipher (jaise sirf `AES-256-GCM`) se lock ho, aur kal ko us ek algorithm mein bug ya nonce reuse ho jaaye, toh saara data leak ho sakta hai. Waise hi agar financial ledger mein sirf ek hash function ho aur koi DB admin ek purani row mein `₹100` ko `₹10,000` kar de, toh fraud pakadna mushkil ho sakta hai.
- **Protocol Kaise Bachata Hai?**
  - **Double-Lock AEAD Cascade:** Har secret pehle **`AES-256-GCM`** se encrypt hota hai aur phir uske upar **`XChaCha20-Poly1305`** ka doosra lock lagta hai. Dono ki keys **HKDF (`HMAC-SHA3-512`)** se alag-alag derive hoti hain — ek key leak hone se doosri nahi khulti. Inner `AES-256-GCM` ka 96-bit nonce (`N1`) kabhi repeat nahi hone diya jaata (ya per-record fresh key, ya `< 2^30` counter rotation), aur outer `XChaCha20-Poly1305` ka 192-bit nonce (`N2`) collision-safe hai. Decrypt karte waqt pehle `T2` check hota hai, phir `T1` — kisi bhi tampering par seedha `DECRYPTION_FAILED` aata hai.
  - **Double-Hash Ledger:** Financial ledger ki har row par **`BLAKE3`** aur **`SHA3-512`** dono ek saath pichli row se chain hote hain. Ek bhi digit badalne par poori chain toot jaati hai.
- **Impossibility / Sach Kya Hai?**
  Agar kisi attacker ke paas live KMS/HSM ka decryption access aur database dono ek saath aa jaayein, toh cryptography khud usey nahi rok sakti — isliye Section 4 mein strict HSM boundaries aur Section 5 mein auto-halt controls lagaye gaye hain.

### Quick Verification Check (Section 2)
- Confirm unit/property tests enforce: (1) `K_aes != K_xchacha`, (2) altering 1 bit in `AAD`, `N2`, `C2`, or `T2` returns opaque `DECRYPTION_FAILED` without exposing `C1`, (3) `N1` counter panics/rotates strictly before `2^30`, and (4) mutating 1 byte in historical row `k` fails both `entry_blake3_i` and `entry_sha3_i` checks.

---

## Section 3: Practical On-Chain Quantum Readiness on BSC / EVM (`PQGuard.sol` & `IPQVerifier.sol`)

### 3.1 Post-Pascal BSC Execution Context & Constraints

Following BNB Smart Chain's **Pascal** (March 2025: `BEP-441/EIP-7702`, `BEP-439/EIP-2537` BLS12-381), **Haber** (`secp256r1` precompile at `0x100`), **Cancun/Tycho** (`EIP-1153` `TLOAD`/`TSTORE`), and **Lorentz/Maxwell/Fermi** (~0.45s blocks, ~0.65s–2s fast finality) upgrades:

- **What BSC Has Today:** Fast finality, `EIP-7702` EOA delegation, `EIP-1153` transient reentrancy guards, and `0x02` (`SHA-256`) / `0x100` (`secp256r1`) / `EIP-2537` (`BLS12-381`) precompiles.
- **What BSC Does NOT Have Today:** BSC has **NO native lattice PQC precompiles** (`ML-DSA`, `ML-KEM`, or NTT modular-arithmetic precompiles such as `EIP-7885`). Verifying `ML-DSA-87` (matrix-vector NTT over $\mathbb{Z}_q$ with $q = 8380417$, 4,627-byte signature) in pure Solidity requires tens of millions of gas, making it unviable inside normal BSC transactions.
- **Design Consequence:** BlockNexa deploys a **two-layer on-chain quantum architecture**:
  - **Layer A (`PQGuard.sol`):** Deployable **today** on BSC using EVM-native `keccak256` hash-based **`WOTS+` + Merkle** one-time signatures for high-privilege governance & emergency defense.
  - **Layer B (`IPQVerifier.sol`):** A crypto-agile **`ERC-7913` + `EIP-712`** verifier registry allowing Phase 2 native BSC PQC precompiles (`ML-DSA` / `SLH-DSA`) to be plugged in via timelock without redeploying `BNUSD.sol`, `ReserveVault.sol`, `MintRedeem.sol`, or `P2PEscrow.sol`.

---

### 3.2 `PQGuard.sol` — Keccak-256 `WOTS+` + `h=10` Merkle Guard

#### 3.2.1 Exact Parameterization & Payload Sizes

`PQGuard.sol` implements Winternitz One-Time Signature Plus (`WOTS+`) instantiated with EVM's native `keccak256` (`0x20` opcode) inside a binary Merkle tree:

| Parameter | Value | Derivation / Engineering Rationale |
|---|---|---|
| Hash function $H$ | `keccak256` (`0x20` opcode) | 256-bit output (`n = 32 B`); retains 128-bit post-quantum collision / preimage security against Grover's algorithm while avoiding `0x02` `STATICCALL` overhead. |
| Security parameter $n$ | `32` bytes (256 bits) | Matches EVM `bytes32` word size natively (`1` stack slot per node). |
| Winternitz base $w$ | `16` ($\log_2 w = 4$ bits / nibble) | Optimal calldata-vs-hashing balance on EVM. |
| Message chains $l_1$ | `64` | $\lceil (8 \times n) / \log_2 w \rceil = 256 / 4 = 64$ nibbles. |
| Checksum chains $l_2$ | `3` | Maximum checksum $C_{\max} = l_1 \cdot (w - 1) = 64 \times 15 = 960 < 16^3 = 4096 \implies l_2 = \lfloor \log_{16}(960) \rfloor + 1 = 3$ nibbles. |
| Total WOTS+ chains `len` | **`67`** | $l_1 + l_2 = 64 + 3 = 67$ chains. |
| Raw `WOTS+` signature | **`2,144` bytes** | $67 \times 32\text{ B} = 2{,}144\text{ B}$. |
| Merkle tree height $h$ | **`10`** ($1{,}024$ leaves) | $2^{10} = 1{,}024$ one-time signing keys per root epoch (sufficient for years of governance actions/vetoes). |
| Merkle auth path | **`320` bytes** | $10 \times 32\text{ B} = 320\text{ B}$. |
| **Total Proof Payload** | **`2,464` bytes** | $2{,}144\text{ B} + 320\text{ B} = 2{,}464\text{ B}$ (plus `uint32 leafIndex` + `uint32 rootEpoch`). |

#### 3.2.2 Verified EVM / BSC Gas Economics (`keccak256` vs `0x02` `SHA-256`)

| Cost Component | Keccak-256 `WOTS+` (`PQGuard.sol`) | `0x02` SHA-256 Precompile Alternative | Notes |
|---|---|---|---|
| **Calldata (`EIP-2028`)** | `2,144 B × 16 = 34,304 gas` (WOTS+)<br>`+ 320 B × 16 = 5,120 gas` (Merkle)<br>= **`~39,424 gas`** (worst-case non-zero bytes) | Same calldata cost (`~39,424 gas`) | Identical signature geometry. |
| **Hashing Execution** | Average $(w-1)/2 = 7.5$ remaining steps/chain $\times 67$ chains $\approx 503$–$536$ steps + 67 leaf compressions + 10 Merkle nodes.<br>`keccak256` opcode (`30 + 6/word`) in Yul loop: **`~70,000–120,000 gas`** | Each `STATICCALL` to `0x02` incurs `100` warm access + `60` base + `12/word` + memory copy across ~536+ calls: **`~53,600+` call overhead alone** + hashing + Solidity loop overhead. | `keccak256` executes directly in EVM without cross-frame `STATICCALL`. |
| **Total Estimated Gas** | **`~105,000–155,000 gas`** (WOTS+ alone)<br>**`~130,000–200,000 gas`** (with $h=10$ Merkle path + storage bitmap write) | **`~350,000–600,000+ gas`** | *Architecture-level EVM/Yul range; exact gas benchmarked upon Phase 1 Yul compilation.* |

#### 3.2.3 Restricted Scope (High-Privilege Operations ONLY)

`PQGuard.sol` is **NEVER** invoked on routine user `BNUSD` transfers, `MintRedeem.mint`/`redeem`/`redeemBasket`, or routine `P2PEscrow` orders (where `2,464 B` signatures would break 1-click MetaMask/Trust Wallet UX). `PQGuard.sol` is **mandatory** exclusively for four high-privilege control planes:

1. **Emergency Pause / `QuantumFreeze` (`actionType = 1`):** Invokes `freezeECDSAAdmins()` and pauses new `MintRedeem.mint()` + `P2PEscrow.newEscrow()`, severing compromised/quantum-vulnerable ECDSA admin authority while keeping `redeem()` and `redeemBasket()` 100% open.
2. **Timelock Override / Malicious Upgrade Veto (`actionType = 2`):** Cancels any queued operation in `TimelockGovernance.sol` before its timelock expires (e.g., if `3-of-5` ECDSA multisig keys are compromised).
3. **`IPQVerifier` Registry Rotation (`actionType = 3`):** Approves/activates/revokes pluggable `IPQVerifier` modules in `PQVerifierRegistry` alongside `7-day` timelock.
4. **`ReserveVault` / `PauseGuardian` Guardian Rotation (`actionType = 4`):** Rotates `PauseGuardian` addresses, `TimelockGovernance` proposer sets, or rotates the `PQGuard` Merkle root (`actionType = 5`) before leaf exhaustion.

#### 3.2.4 Domain-Bound Digest, Atomic `usedLeafBitmap`, Interface & Verification Algorithm

- **Domain-Bound Digest (`digest`):**
  ```solidity
  bytes32 digest = keccak256(
      abi.encode(
          block.chainid,
          address(this),
          rootEpoch,
          actionType,
          nonce,
          payloadHash
      )
  );
  ```
  where `payloadHash = keccak256(abi.encode(target, callData))`. Binding `block.chainid`, `address(this)`, `rootEpoch`, `actionType`, `nonce`, and `payloadHash` prevents cross-chain replay (e.g., BSC Testnet `97` -> BSC Mainnet `56`), cross-contract replay, and parameter substitution.

- **Atomic One-Time Key Anti-Reuse (`usedLeafBitmap`):**
  Because `WOTS+` is strictly a **one-time** signature scheme (signing two distinct digests with the same `leafIndex` leaks intermediate chain secrets and enables trivial forgery), `PQGuard.sol` enforces:
  1. Per `rootEpoch`, track spent leaves in `mapping(uint256 => uint256[]) private usedLeafBitmap` (for `h = 10` / `1,024` leaves, word index `wordIdx = leafIndex >> 8` in `0..3` and `bitMask = 1 << (leafIndex & 255)`).
  2. **Check-Effect-Interaction + `ReentrancyGuardTransient` (`EIP-1153`):** Set the bit `usedLeafBitmap[rootEpoch][wordIdx] |= bitMask` and increment `nonce` **strictly BEFORE** executing any external call or state-changing callback.
  3. **Strict Revert on Reuse:** If `(usedLeafBitmap[rootEpoch][wordIdx] & bitMask) != 0`, revert immediately with `LeafAlreadyUsed(rootEpoch, leafIndex)`.

- **Normative Solidity Interface & Verification Specification:**
  ```solidity
  // SPDX-License-Identifier: MIT (Specification Only)
  interface IPQGuard {
      enum ActionType {
          NONE,
          QUANTUM_FREEZE,
          VETO_TIMELOCK,
          ROTATE_PQ_VERIFIER,
          ROTATE_GUARDIAN,
          ROTATE_MERKLE_ROOT
      }

      struct WOTSProof {
          uint32 rootEpoch;
          uint32 leafIndex;          // Must be < 1024 (2^10)
          bytes32[67] sig;           // 67 * 32 = 2,144 B WOTS+ signature elements
          bytes32[10] authPath;      // 10 * 32 = 320 B Merkle siblings (h = 10)
      }

      event MerkleRootInitialized(uint32 indexed rootEpoch, bytes32 indexed merkleRoot);
      event PQActionExecuted(
          uint32 indexed rootEpoch,
          uint32 indexed leafIndex,
          ActionType indexed actionType,
          uint256 nonce,
          bytes32 payloadHash
      );
      event QuantumFreezeActivated(uint32 indexed rootEpoch, uint32 indexed leafIndex, uint256 timestamp);

      error LeafAlreadyUsed(uint32 rootEpoch, uint32 leafIndex);
      error InvalidLeafIndex(uint32 leafIndex);
      error InvalidRootEpoch(uint32 provided, uint32 expected);
      error InvalidMerkleProof(bytes32 computedRoot, bytes32 expectedRoot);
      error InvalidActionType();
      error EcdsaAdminsAlreadyFrozen();

      function activeRootEpoch() external view returns (uint32);
      function activeMerkleRoot() external view returns (bytes32);
      function ecdsaAdminsFrozen() external view returns (bool);
      function isLeafUsed(uint32 rootEpoch, uint32 leafIndex) external view returns (bool);
      function remainingLeaves(uint32 rootEpoch) external view returns (uint256);

      function executeGuardedAction(
          ActionType actionType,
          address target,
          bytes calldata data,
          WOTSProof calldata proof
      ) external returns (bytes memory result);
  }
  ```

- **Step-by-Step Verification Algorithm (`verifyAndConsume`):**
  1. **Bounds & Epoch Checks:** Require `proof.rootEpoch == activeRootEpoch`, `proof.leafIndex < 1024`, and `actionType != ActionType.NONE`.
  2. **One-Time Bitmap Check & Atomic Mark:**
     - `wordIdx = proof.leafIndex >> 8`, `bitMask = 1 << (proof.leafIndex & 255)`.
     - Revert `LeafAlreadyUsed` if `(usedLeafBitmap[proof.rootEpoch][wordIdx] & bitMask) != 0`.
     - **Immediately write** `usedLeafBitmap[proof.rootEpoch][wordIdx] |= bitMask` and `currentNonce = actionNonce++`.
  3. **Domain-Bound Digest & Checksum Extraction:**
     - `digest = keccak256(abi.encode(block.chainid, address(this), proof.rootEpoch, uint8(actionType), currentNonce, keccak256(abi.encode(target, data))))`.
     - Extract `64` base-16 nibbles $m_0 \dots m_{63}$ from `digest` (big-endian high nibble first per byte).
     - Compute checksum $C = \sum_{j=0}^{63} (15 - m_j) \in [0, 960]$.
     - Encode $C$ into 3 big-endian base-16 nibbles $m_{64}, m_{65}, m_{66}$ (`m_64 = (C >> 8) & 0xF`, `m_65 = (C >> 4) & 0xF`, `m_66 = C & 0xF`).
  4. **Chain Completion & WOTS+ Public Key Compression:**
     - Define domain-tagged step hash (RFC 8391-style tweakable hashing using `keccak256`):
       `F(chainIdx, stepIdx, node) = keccak256(abi.encodePacked(DOMAIN_CHAIN, rootEpoch, leafIndex, uint8(chainIdx), uint8(stepIdx), node))`
     - For `i = 0 .. 66`:
       - Start with `acc = proof.sig[i]`.
       - Advance `step` from `m_i` up to `14` (`15 - m_i` iterations): `acc = F(i, step, acc)`.
       - Store `pkElements[i] = acc`.
     - Compress public key into leaf hash: `leaf = keccak256(abi.encodePacked(DOMAIN_L_TREE, rootEpoch, leafIndex, pkElements))`.
  5. **Merkle Root Verification:**
     - Set `node = leaf`, `idx = proof.leafIndex`.
     - For `lvl = 0 .. 9`:
       - If `(idx & 1) == 0`, `node = keccak256(abi.encodePacked(DOMAIN_MERKLE, rootEpoch, uint8(lvl), idx >> 1, node, proof.authPath[lvl]))`.
       - Else, `node = keccak256(abi.encodePacked(DOMAIN_MERKLE, rootEpoch, uint8(lvl), idx >> 1, proof.authPath[lvl], node))`.
       - `idx >>= 1`.
     - Require `node == activeMerkleRoot` (else revert `InvalidMerkleProof` — which rolls back the bitmap mark cleanly via EVM revert!).
  6. **Execute Target Call:** Perform scoped dispatch (e.g., `TimelockGovernance.cancel()`, `PQVerifierRegistry.schedule/activate()`, `PauseGuardian` rotation, or `freezeECDSAAdmins()`).

- **Merkle Root Rotation Before Exhaustion:**
  - Alerting threshold at **75% consumption** (`768 / 1024` leaves used, `<= 256` remaining).
  - Mandatory rotation executed **at or before leaf `1,000`** via `ActionType.ROTATE_MERKLE_ROOT` signed by a remaining leaf of `rootEpoch` (and co-attested off-chain by cold `SLH-DSA-SHA2-256s` ceremony bundle), setting `activeRootEpoch += 1` and `activeMerkleRoot = newRoot` with a fresh `uint256[4]` zeroed bitmap for the new epoch.
  - Leaf `1,023` is reserved strictly as an emergency `ROTATE_MERKLE_ROOT` / `QUANTUM_FREEZE` safety leaf.

---

### 3.3 `IPQVerifier.sol` (`ERC-7913` + `EIP-712`) — Crypto-Agile Verifier Registry

To avoid hardcoding `ecrecover` or locking BlockNexa into a single signature scheme for Phase 2, governance and future smart accounts route verification through **`IPQVerifier.sol`** aligned with **ERC-7913** and **EIP-712**:

```solidity
// SPDX-License-Identifier: MIT (Specification Only)
interface IPQVerifier {
    /// @notice ERC-7913 signature verification interface
    /// @return magicValue Must return IPQVerifier.verify.selector on valid signature; 0xFFFFFFFF otherwise
    function verify(
        bytes calldata key,
        bytes32 hash,
        bytes calldata signature
    ) external view returns (bytes4 magicValue);
}

interface IPQVerifierRegistry {
    struct VerifierEntry {
        IPQVerifier verifier;
        bool active;
        uint64 activatedAt;
        bytes32 specHash; // Hash of standard (e.g. keccak256("ML-DSA-87-PRECOMPILE-v1"))
    }

    function getVerifier(bytes32 verifierId) external view returns (VerifierEntry memory);
    function verifyTypedAction(
        bytes32 verifierId,
        bytes calldata pqPublicKey,
        bytes32 structHash,
        bytes calldata pqSignature
    ) external view returns (bool);
}
```

- **EIP-712 Domain Binding:**
  All `verifyTypedAction` calls compute:
  `digest = keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR, structHash))`
  where `DOMAIN_SEPARATOR = keccak256(abi.encode(EIP712_DOMAIN_TYPEHASH, keccak256("BlockNexaPQGovernance"), keccak256("1"), block.chainid, address(this)))`.
- **Timelocked + `PQGuard` Rotation:**
  Adding or rotating a `verifierId => IPQVerifier` requires **BOTH**:
  1. `TimelockGovernance.sol` **7-day delay** (`7 days`), AND
  2. `PQGuard.sol` `ActionType.ROTATE_PQ_VERIFIER` non-veto / co-signature.
- **Zero-Redeployment Phase 2 Adoption:**
  When BSC deploys native PQC precompiles (e.g., `EIP-7885`-style NTT precompile for `ML-DSA` or native `SLH-DSA`), BlockNexa deploys a thin stateless `PrecompileMLDSAVerifier.sol` implementing `IPQVerifier`, registers it in `PQVerifierRegistry`, and upgrades governance/AA signer verification **without touching `BNUSD.sol`, `ReserveVault.sol`, `MintRedeem.sol`, or `P2PEscrow.sol`**.

---

### 3.4 Honest Boundary: Individual User EOAs (`secp256k1`)

- **Honest Caveat:** Standard user wallets (MetaMask, Trust Wallet EOAs) authenticate transactions and `EIP-2612` / `EIP-712` permits using **`secp256k1` ECDSA** today. Until wallet providers and BNB Smart Chain L1 consensus natively support PQC account signatures (e.g., via `EIP-7702` EOA code delegation to an `ERC-7913` smart-account validator backed by BSC native PQC precompiles), **individual user EOAs remain exposed at the L1 transaction layer if a CRQC appears**.
- **What BlockNexa Protects Today:** Protocol governance, `TimelockGovernance.sol` overrides, `QuantumFreeze`, `ReserveVault` guardian boundaries, and all off-chain KYC/API/ledger data are already protected against quantum forgery and HNDL from Day 1.

---

### Asaan Samajh / Hinglish Walkthrough (Section 3)

- **Kya Problem Hai?**
  Aaj BNB Smart Chain (BSC) par Pascal/Haber/Fermi upgrades ke baad `EIP-7702`, `BLS12-381`, aur `secp256r1` (`0x100`) toh hain, par **`ML-DSA-87` ya `ML-KEM` ke native precompiles nahi hain**. Agar koi `ML-DSA-87` signature ko pure Solidity mein verify kare, toh gas cost karodon mein chali jaayegi aur block limit cross ho jaayegi.
- **Protocol Kaise Bachata Hai?**
  - **`PQGuard.sol` (`WOTS+` + Merkle Tree):** Humne on-chain ke liye hash-based **`WOTS+`** (`keccak256` opcode par `n=32, w=16, len=67`, size `2,144 B` + `h=10` Merkle path `320 B` = **`2,464 B`**, approx **`~130k–200k` gas**) design kiya hai. `SHA-256` (`0x02`) precompile avoid kiya gaya kyunki 536+ `STATICCALL`s se gas `~350k–600k+` pahunch jaati hai.
  - **Strict Anti-Reuse:** `WOTS+` key sirf **ek baar** use ho sakti hai — isliye `PQGuard.sol` external call se **pehle** `usedLeafBitmap` mein leaf ko spent mark karta hai aur `chainId`, `contractAddress`, `nonce` digest mein lock karta hai.
  - **Sirf High-Privilege Ops:** Yeh guard normal user mint/redeem par nahi lagta (UX slow na ho); yeh sirf `QuantumFreeze` (`freezeECDSAAdmins()`), malicious timelock veto, `IPQVerifier` rotation, aur guardian rotation par lagta hai.
  - **`IPQVerifier.sol` (`ERC-7913` + `EIP-712`):** Jab Phase 2 mein BSC par native PQC precompiles aayenge, toh `7-day` timelock + `PQGuard` se naya verifier plugin ho jaayega — `BNUSD.sol` ya `ReserveVault.sol` redeploy karne ki zaroorat nahi padegi.
- **Impossibility / Sach Kya Hai?**
  Users ke normal MetaMask / Trust Wallet EOAs abhi bhi `secp256k1` ECDSA use karte hain. Jab tak wallets aur BSC L1 khud PQC smart accounts (`EIP-7702` + `ERC-7913` + PQC precompiles) adopt nahi karte, individual user EOA keys L1 level par ECDSA par hi depend rahengi.

### Quick Verification Check (Section 3)
- Confirm `PQGuard.sol` marks `usedLeafBitmap[rootEpoch][wordIdx]` BEFORE any external call, enforces `leafIndex < 1024`, binds `block.chainid` + `address(this)` + `nonce` + `payloadHash`, and never blocks `MintRedeem.redeem()` or `MintRedeem.redeemBasket()` even when `QuantumFreeze` is active.

---

## Section 4: Key-Management Architecture, Governance Boundaries & Runbooks (R5)

### 4.1 Zero Hot EOA Admin Keys & Immutability Boundary

1. **No Hot EOA Admin Keys:** No single Externally Owned Account (EOA), founder laptop key, or hot cloud wallet holds `DEFAULT_ADMIN_ROLE`, `PAUSER_ROLE`, `TIMELOCK_PROPOSER`, `mint()`, or `withdraw()` anywhere in the BlockNexa / BNUSD protocol.
2. **Reaffirmation of `PROJECT.md` Core Invariant #2 (Zero-Privilege Custody):**
   - `BNUSD.sol` is **strictly immutable** (zero upgrade proxy; `0` initial supply; `mint()` / `burnFrom()` callable exclusively by `mintRedeem`).
   - `ReserveVault.sol` is **strictly immutable** (zero upgrade proxy; `deposit()` / `release()` callable exclusively by `mintRedeem`; **zero admin `withdraw()`, `sweep()`, or `emergencyWithdraw()` on any `isProtectedCollateral[token] == true`**).
   - Therefore, even simultaneous compromise of *every* Tier 1, Tier 2, and Tier 3 key **cannot mint unbacked BNUSD or steal protected USDT/USDC reserves from `ReserveVault.sol`**.

---

### 4.2 Three-Tier Key & Governance Topology

| Tier | Custody Mechanism | Exact Authority | Explicit Prohibitions (CANNOT Do) |
|---|---|---|---|
| **Tier 1: `PauseGuardian`** | **`2-of-3` Hardware Multisig** (geographically separated hardware signing devices, cold PINs) | **Pause-Only Circuit Breaker:**<br>- `MintRedeem.pauseMint()`<br>- `P2PEscrow.pauseNewEscrow()` | - **CANNOT** pause `MintRedeem.redeem()` or `MintRedeem.redeemBasket()` (user exit always stays open)<br>- **CANNOT** pause settlement/release of already-locked `P2PEscrow` orders<br>- **CANNOT unpause** (unpause strictly requires Tier 2 `TimelockGovernance.sol` + `PQGuard.sol`)<br>- **CANNOT** mint, burn, upgrade, or touch `ReserveVault.sol` |
| **Tier 2: Protocol Governance** | **`3-of-5` Geographically Distributed Hardware Multisig** (Safe) + **`TimelockGovernance.sol`** + **`PQGuard.sol` (`WOTS+`)** | Queues & executes timelocked actions:<br>- **`48h` delay:** Unlocked `OracleRouter` feed updates (until irrevocably locked via `lockFeedPermanently()`), protocol fee tweaks within hard `1%` cap, unpause after incident<br>- **`72h` delay:** New collateral onboarding (`CollateralConfig`), cap updates (`capBps`), `ArbitratorRegistry` params<br>- **`7d` delay:** `IPQVerifier` registry updates (zero `MintRedeem` replacement power — `BNUSD` & `ReserveVault` are permanently bound)<br>- **`PQGuard` instant/mandatory:** `QuantumFreeze`, Timelock veto, `IPQVerifier` & Guardian rotation | - **CANNOT** bypass timelock delays (except `PQGuard` veto/freeze)<br>- **CANNOT** replace `MintRedeem` on `BNUSD.sol` or `ReserveVault.sol`<br>- **CANNOT** execute `PQGuard`-protected ops without valid unspent `WOTS+` Merkle leaf |
| **Tier 3: `blocknexa.in` Backend KMS/HSM** | **FIPS 140-3 Level 3 HSM / Cloud KMS** (non-exportable private keys; mTLS `SecP384r1MLKEM1024`) | - `ML-KEM-1024` + `X25519` PII/UTR/VPA decryption<br>- `ML-DSA-87` API/quote/oracle/zkTLS/checkpoint signing<br>- `SLH-DSA` offline release/root endorsement<br>- Multi-key `HMAC-SHA256` + `BLAKE3` order auth<br>- `RelayerForwarder` gas sponsorship signing (user-signed `EIP-712`/`EIP-7702` only) | - **ZERO** custody or signing rights over `ReserveVault.sol`<br>- **ZERO** `BNUSD.mint` / `burnFrom` privilege<br>- **ZERO** `TimelockGovernance` proposer/executor rights<br>- Relayer hot keys hold only bounded gas BNB, never user/vault collateral |

---

### 4.3 Key Ceremony, Lifecycle & Rotation Schedules

#### 4.3.1 Cold `PQGuard` & `SLH-DSA` Key Ceremony
1. **Air-Gapped Generation:** Executed on a clean, network-disconnected, deterministic OS live image by 3 independent custodians.
2. **Seed & Tree Generation:**
   - Generate `SLH-DSA-SHA2-256s` Root Keypair (`pk` 64 B, `sk` 128 B). Split `sk` using `3-of-5` Shamir Secret Sharing, wrapping each share with the respective custodian's `X25519 + ML-KEM-1024` public key + Cascade AEAD (`AES-256-GCM` + `XChaCha20-Poly1305`).
   - Derive `PQGuard` `WOTS+` seed tree (`1,024` leaves for `rootEpoch = 1`, `h = 10`), compute `merkleRoot`, and sign the ceremony transcript `(chainId, PQGuardAddress, rootEpoch=1, merkleRoot)` with the cold `SLH-DSA` root key.
   - **Leaf Custody Split:** Partition leaves across independent cold signing custodians (or threshold-coordinated signing ceremony) with a monotonically tracked offline leaf-ledger so two custodians can **never** sign with the same `leafIndex`.
3. **Verification:** Recompute `merkleRoot` independently on a second air-gapped machine and publish `merkleRoot` + `SLH-DSA` root public key hash on `blocknexa.network` transparency log.

#### 4.3.2 Mandatory Key Rotation Schedule

| Key Asset | Normal Rotation Cadence | Emergency Trigger | Mechanism |
|---|---|---|---|
| **Multi-Key `HMAC-SHA256` / `BLAKE3` (`blocknexa.in`)** | Every **30 days** (dual active overlap window of 24h via `key_id`) | Any API worker breach or suspected key exposure | Zero-downtime `key_id` promotion + immediate revocation of old `key_id` |
| **Symmetric `K_aes` / `K_xchacha` (`key_epoch`)** | Every **90 days** OR strictly before **`2^30` messages** (Mode B) | Any HSM partition anomaly | Increment `key_epoch`; lazy re-encryption of active records |
| **`ML-DSA-87` Operational Signing Keys** | Every **180 days** | Signer host compromise or algorithm advisory | Dual-overlap certificate manifest signed by `SLH-DSA` root |
| **`ML-KEM-1024 + X25519` KMS Keys** | Every **180 days** | HSM/KMS migration or breach | New `key_epoch` published; old `dk` retained decrypt-only in KMS for PMLA 5-year archive |
| **`PQGuard` Merkle Root (`h=10`)** | At **75% leaf consumption** (`768 / 1024` leaves used) or every **3 years** | Suspected leaf-index desync or leaf leakage | `ActionType.ROTATE_MERKLE_ROOT` signed by unspent leaf `< 1023` |
| **Tier 1 `PauseGuardian` / Tier 2 Safe Signers** | Annual hardware-key attestation check; rotate on personnel exit | Lost/stolen hardware device | Tier 2 Timelock + `PQGuard` `ActionType.ROTATE_GUARDIAN` |

---

### 4.4 `QuantumFreeze` Incident Response Runbook

Triggered if credible evidence emerges of an ECDSA (`secp256k1`) break, CRQC milestone, or compromise of $\ge 3$ of 5 Tier 2 Safe hardware keys:

1. **Step 1 — Immediate `PQGuard` Activation (`< 15 minutes`):**
   An authorized cold custodian submits `PQGuard.executeGuardedAction(ActionType.QUANTUM_FREEZE, ...)` using an unspent `WOTS+` Merkle leaf (`~130k–200k` gas).
2. **Step 2 — Atomic On-Chain Effects:**
   - `ecdsaAdminsFrozen = true` inside `PQGuard.sol` and `TimelockGovernance.sol` (`freezeECDSAAdmins()`), revoking execution authority from all ECDSA `3-of-5` multisig proposers/executors and ECDSA `PauseGuardian` keys.
   - Calls `MintRedeem.pauseMint()` and `P2PEscrow.pauseNewEscrow()`.
   - **Invariant Preserved:** `MintRedeem.redeem()`, `MintRedeem.redeemBasket()`, and settlement/refund of in-flight `P2PEscrow` orders **remain active** so users are never locked out of their collateral.
3. **Step 3 — Veto Any Queued Malicious Proposals:**
   If compromised ECDSA keys queued a proposal inside `TimelockGovernance.sol` prior to freeze, submit `ActionType.VETO_TIMELOCK` via the next `WOTS+` leaf to cancel all queued operations before their `48h`/`72h`/`7d` delay matures.
4. **Step 4 — Migration / PQC Recovery:**
   Once a PQC `IPQVerifier` (or rotated cold guardian set) is verified, unfreeze or execute clean `7-day` migration exclusively via `PQGuard` + `IPQVerifier` governance — never re-enabling compromised ECDSA admins.

---

### 4.5 Phase 1 (BSC Testnet MVP) vs Phase 2 (Full Trustless Upgrade) Key & Crypto Posture

| Dimension | Phase 1 — BSC Testnet MVP (Chain ID `97`) | Phase 2 — BSC Mainnet Trustless Upgrade (Chain ID `56`) |
|---|---|---|
| **Off-Chain PQC (`ML-KEM-1024`, `ML-DSA-87`, `SLH-DSA`, Cascade AEAD, Dual-Hash)** | **100% ACTIVE from Day 1** on `blocknexa.in` staging/prod and relayer infrastructure. | Remains active; expands `ML-DSA-87` verification into decentralized zkTLS/AA verifier committee receipts. |
| **TLS 1.3 Hybrid (`RFC 10024`)** | `X25519MLKEM768` (`0x11EC`) on edge; `SecP384r1MLKEM1024` (`0x11ED`) on internal mTLS. | Same + strict audit enforcement across all CDN/IPFS gateway endpoints. |
| **On-Chain `PQGuard.sol` (`WOTS+` / Merkle)** | Deployed and exercised in adversarial testnet drills (`QuantumFreeze`, timelock veto, root rotation). | Live guardian & timelock second-factor on Mainnet `56` with audited cold ceremony `merkleRoot`. |
| **On-Chain `IPQVerifier.sol` (`ERC-7913`)** | Interface deployed + `PQVerifierRegistry` tested with Keccak-WOTS+ adapter & mock precompile test harness. | Plugs in native BSC PQC precompiles (`EIP-7885`-style NTT/`ML-DSA`) via `7-day` timelock + `PQGuard` once BSC BEP is finalized — zero vault redeployment. |
| **User Gasless Auth (`0 BNB`)** | `EIP-2612` + `EIP-2771` on `BNUSD`; `EIP-7702` + `EntryPoint v0.7` Paymaster prototype on Testnet `97`. | Production `EIP-7702` + `EntryPoint v0.7` Paymaster; future `EIP-7702` delegation to `ERC-7913` PQC smart accounts when wallet support ships. |
| **Oracles & zkTLS Keys** | `MockV3Aggregator` + `blocknexa.in` `ML-DSA-87`-signed AA/webhook attestations. | Chainlink Mainnet (`0xB97A...4320`, `0x5159...A163`) + Pyth + on-chain `IZkTlsVerifier` (Reclaim/TLSNotary) proofs. |

---

### Asaan Samajh / Hinglish Walkthrough (Section 4)

- **Kya Problem Hai?**
  DeFi protocols mein sabse bada risk "single founder key" hota hai — agar ek admin ke paas hot private key hai, toh ya toh woh khud vault khaali kar sakta hai, ya hacker uski key chura kar unbacked tokens print kar sakta hai. Doosri taraf, agar bilkul koi emergency pause na ho, toh kisi bug par attack rokna mushkil ho jaata hai.
- **Protocol Kaise Bachata Hai?**
  - **Zero Hot Admin Keys & Immutable Vault:** `BNUSD.sol` aur `ReserveVault.sol` mein **koi admin `mint()` ya `withdraw()`/`sweep()` function hai hi nahi**. Matlab koi bhi key chori ho jaaye, reserve vault se USDT/USDC churaaya nahi ja sakta.
  - **3-Tier Power Separation:**
    - **Tier 1 (`PauseGuardian`, `2-of-3` hardware):** Sirf naya `mint` ya `newEscrow` pause kar sakta hai — **user ka `redeem` / `redeemBasket` kabhi pause nahi kar sakta**, aur khud unpause bhi nahi kar sakta.
    - **Tier 2 (`TimelockGovernance.sol`, `3-of-5` hardware + `PQGuard.sol`):** Har upgrade par `48h` se `7d` ka public time-lock lagta hai, aur critical execution / veto ke liye `PQGuard.sol` ka `WOTS+` signature zaroori hai.
    - **Tier 3 (`blocknexa.in` HSM/KMS):** Sirf off-chain KYC encryption (`ML-KEM-1024`), API/ledger signing (`ML-DSA-87`), aur HMAC order auth sambhalta hai — iske paas on-chain vault ya minting ki koi power nahi hai.
  - **`QuantumFreeze` Runbook:** Agar kabhi ECDSA (`secp256k1`) break hone ka khatra aaye, toh `PQGuard.sol` ek `WOTS+` leaf use karke `freezeECDSAAdmins()` chala sakta hai — ECDSA admins block ho jaayenge par users apna BNUSD hamesha `redeem` / `redeemBasket` se wapas nikaal sakenge.
- **Impossibility / Sach Kya Hai?**
  Agar `3-of-5` hardware signers **aur** `PQGuard.sol` ke cold `WOTS+` custodians dono ek saath compromise ho jaayein, tab bhi woh `BNUSD.sol` ya `ReserveVault.sol` par `MintRedeem` ko replace nahi kar sakte aur na hi vault se collateral nikaal sakte hain (engine migration backdoor code se permanently hata diya gaya hai).

### Quick Verification Check (Section 4)
- Confirm static analysis / AST check on `BNUSD.sol` and `ReserveVault.sol` shows zero external `withdraw`/`sweep`/`mint` entrypoints callable by `PauseGuardian`, `TimelockGovernance`, or `blocknexa.in` relayer addresses, and `PauseGuardian` lacks any `unpause()` or `pauseRedeem()` selector.

---

## Section 5: `blocknexa.in` 9-Control Security Baseline Integration & PQC Upgrade

Per `ORIGINAL_REQUEST.md` § Verification Resources, `blocknexa.in` already implements 9 proven financial security controls. Below is the exact 1:1 integration with the on-chain BNUSD / `P2PEscrow.sol` architecture and the concrete PQC + defense-in-depth upgrade for every control.

### 5.1 Explicit 1:1 Control Mapping & PQC Upgrade Matrix

| # | Existing `blocknexa.in` Baseline Control | On-Chain Integration (`MintRedeem` / `P2PEscrow` / `RelayerForwarder`) | PQC & Defense-in-Depth Upgrade |
|---|---|---|---|
| **1** | **Server-Side Session Auth** | Binds PMLA KYC/PAN identity to user's BSC wallet (`EIP-4361` SIWE / `EIP-712` wallet-link sig) and verified UPI VPA (`name_match == true`) before enabling fiat ramp or tier limits. | Edge **TLS 1.3 Hybrid (`X25519MLKEM768` `0x11EC`)**, internal mTLS **`SecP384r1MLKEM1024` (`0x11ED`)**, session token attested with **`ML-DSA-87`** (`ctx = "BNUSD-API-SESSION-v1"`). |
| **2** | **Server-Side Amount / Balance Validation** | Queries live `ReserveVault.accountingReserve(token)`, `MintRedeem.availableLiquidity(token)`, `OracleRouter.getSafePrice(token)`, `BNUSD.balanceOf(user)`, and Sec 194S YTD INR volume before issuing quotes. | Quote payload dual-signed with **`ECDSA`** (EVM relayer/user check) + **`ML-DSA-87`** (`ctx = "BNUSD-QUOTE-v1"`) for non-repudiable backend audit. |
| **3** | **HMAC-SHA256 Order Auth (Multi-Key)** | Every order (`orderId`, `userId`, `wallet`, `amount`, `expiry`, `key_id`) is authenticated via rotatable `key_id` before relayer execution or bank payout. | **Dual-Auth Upgrade:** Compute `HMAC-SHA256` **AND** `BLAKE3` keyed MAC over canonical order tuple using HKDF-separated keys per `key_id` + **`ML-DSA-87`** signature on payouts/high-value orders; 30-day zero-downtime `key_id` rotation. |
| **4** | **Cryptographically Chained Financial Ledger** | Appends an immutable row for every INR UPI receipt, 1% TDS deduction, `MintRedeem` event, and `P2PEscrow` settlement linking off-chain `utrHash` $\leftrightarrow$ on-chain `txHash`. | **Dual-Hash Chaining (§2.3):** Every row chains **both `BLAKE3` and `SHA3-512` (`FIPS 202`)**; hourly **`ML-DSA-87`** checkpoints + daily cold **`SLH-DSA`** manifests. |
| **5** | **Atomic Balance Deductions** | Off-chain INR/ramp balance debits and pending settlement locks execute inside `SERIALIZABLE` DB transactions (`SELECT ... FOR UPDATE`) strictly before dispatching on-chain `MintRedeem` / payout. | Sensitive ledger state snapshots, KYC PII, and VPA proofs sealed inside **`AES-256-GCM` + `XChaCha20-Poly1305` Cascade AEAD** (`X25519 + ML-KEM-1024` key wrapping, bound `AAD = ledger_seq \|\| order_id`). |
| **6** | **Duplicate-Transaction Prevention** | Enforces unique idempotency keys (`orderId`, `utrHash`) at DB unique-constraint level AND mirrors on-chain via `P2PEscrow.usedUtrNullifiers` / `usedUtrGlobal[utrHash]` and `MintRedeem` / `RelayerForwarder` `nonces[user]`. | Deterministic **`BLAKE3`** idempotency digests (`BLAKE3("BNUSD-IDEMP-v1", orderId \|\| utrHash \|\| wallet)`) synchronize across multi-region DB replicas + on-chain nullifier checks. |
| **7** | **Withdrawal Payout Locking** | Distributed row/advisory lock prevents concurrent worker processes from double-sending BNUSD or INR for the same withdrawal/redemption request. | Lock lease token carries **`ML-DSA-87`** (`ctx = "BNUSD-PAYOUT-LEASE-v1"`) + HMAC attestation with strict TTL; on-chain `nonces` enforce independent EVM-level mutual exclusion. |
| **8** | **Blockchain Payout Reconciliation** | Background reconciliation worker verifies finalized BSC receipts (post-fast-finality confirmation depth, `Minted`/`Redeemed`/`EscrowReleased` logs, exact `amount` and `recipient`) against off-chain ledger rows. | Reconciliation proofs archived in dual-hash ledger; continuously cross-checks `blocknexa.network` PoR parity (`sum(ReserveVault.accountingReserve[i] * min(1e18, price18[i])) >= BNUSD.totalSupply()`). |
| **9** | **Auto-Disable Payouts on Tamper Detection** | Any single-row hash-chain mismatch or 1-wei / 1-paise DB-to-on-chain reconciliation delta trips `PAYOUTS_HALTED = true` globally across all `blocknexa.in` payout workers. | Trips `PAYOUTS_HALTED = true` + alerts Tier 1 `PauseGuardian` / Tier 2 custodians to inspect whether an on-chain `PQGuard.executeGuardedAction(QUANTUM_FREEZE / pauseMint)` is warranted (without ever blocking user `redeem`/`redeemBasket` on-chain). |

---

### 5.2 Detailed Integration Design (Controls 1–9)

1. **Control 1 — Server-Side Session Auth (`blocknexa.in` ↔ Wallet/VPA Binding):**
   - Upon login, `blocknexa.in` issues an opaque HTTP-only `Secure`, `SameSite=Strict` session token whose server-side state binds `(userId, kycPanHash, verifiedWallet, verifiedVpaHash, tierLimit)` and is signed internally by the HSM using `ML-DSA-87` (`ctx = "BNUSD-API-SESSION-v1"`).
   - Wallet linkage requires an `EIP-4361` (SIWE) or `EIP-712` signature from `verifiedWallet` containing a server-issued CSPRNG nonce and `expiresAt`. UPI VPA linkage requires penny-drop / bank VPA name-fetch proving bank account holder legal name matches PMLA KYC name (mitigating Vulnerability #7 Triangle/NCRP scams).
   - Session state never trusts client-supplied `userId`, `kycTier`, or `vpaNameMatch` fields.

2. **Control 2 — Server-Side Amount & Balance Validation:**
   - Before generating an `EIP-712` / `EIP-7702` gasless quote or `P2PEscrow` match, the backend independently computes:
     - INR bounds & FIU-IND/Sec 194S 1% TDS calculation (`₹50,000` / `₹10,000` annual PAN threshold).
     - Live BSC RPC reads: `OracleRouter.getSafePrice(collateral)`, `MintRedeem.availableLiquidity(collateral)`, and `ReserveVault.accountingReserve(collateral)`.
     - Protocol-favoring floor math matching `MintRedeem.sol` (`amountIn >= MIN_MINT_REDEEM_AMOUNT = 1e15`).
   - Any quote signed by the server carries both an `ECDSA` attestation (for `RelayerForwarder` verification if required) and an `ML-DSA-87` signature (`ctx = "BNUSD-QUOTE-v1"`).

3. **Control 3 — Multi-Key HMAC-SHA256 + `BLAKE3` + `ML-DSA-87` Order Authentication:**
   - Maintain a keyring `order_auth_keys[key_id]` in KMS (`ACTIVE`, `VERIFY_ONLY`, `REVOKED`).
   - Canonical order string `M_order = key_id || order_id || user_id || wallet || side || asset || amount_wei || inr_paise || expiry_utc || nonce`.
   - Compute `tag_hmac = HMAC-SHA256(K_hmac[key_id], M_order)` AND `tag_b3 = BLAKE3_keyed(K_b3[key_id], M_order)` where `K_hmac` and `K_b3` are derived via HKDF-HMAC-SHA3-512 from the `key_id` master secret.
   - High-value / withdrawal / payout orders additionally require `sig_pq = ML-DSA-87.Sign(sk_order, M_order, "BNUSD-ORDER-v1")`.
   - Verification uses constant-time comparison on both `tag_hmac` and `tag_b3` plus `ML-DSA-87.Verify`. Rotating `key_id` promotes a new `ACTIVE` key while keeping the prior key `VERIFY_ONLY` for `24h` so in-flight orders drain cleanly.

4. **Control 4 — Cryptographically Chained Financial Ledger (`SHA3-512` + `BLAKE3`):**
   - Every balance mutation, TDS deduction, `MintRedeem` deposit/redemption, and `P2PEscrow` UTR settlement creates an append-only ledger row `i` chained via the dual equations in **§2.3** (`entry_blake3_i` + `entry_sha3_i`).
   - `utrHash` (`keccak256(utrBytes)`), `orderId`, and BSC `txHash` are recorded inside `canonical_row_bytes_i` so off-chain fiat movements and on-chain token movements form a single verifiable audit chain.
   - No `UPDATE` or `DELETE` SQL permissions exist on the ledger table for application database roles.

5. **Control 5 — Atomic Balance Deductions & Cascade AEAD Snapshots:**
   - All fiat/ramp ledger debits execute inside `BEGIN ISOLATION LEVEL SERIALIZABLE` transactions locking the account row (`SELECT ... FOR UPDATE`), verifying `available_balance >= debit_amount`, inserting the debit + dual-hash ledger entry atomically, and committing **before** any external payout/relayer API call occurs.
   - Sensitive PII/UTR/VPA payloads attached to the order are encrypted via `X25519 + ML-KEM-1024` + `AES-256-GCM` + `XChaCha20-Poly1305` Cascade AEAD (`AAD = "BNUSD-AEAD-v1" || ... || seq_i || order_id`).

6. **Control 6 — Duplicate-Transaction & Replay Prevention:**
   - **Off-chain:** Unique constraints on `(idempotency_key)` where `idempotency_key = BLAKE3("BNUSD-IDEMP-v1" || order_id || utr_hash || wallet)` plus `UNIQUE(utr_hash)` on settled INR inflows.
   - **On-chain:** `P2PEscrow.sol` enforces `usedUtrNullifiers[keccak256(abi.encode(utrHash, sellerVpaHash, amountInrPaise))]` and `usedUtrGlobal[utrHash]`; `MintRedeem.sol` / `RelayerForwarder.sol` enforce monotonic `nonces[signer]` and `deadline` inside `EIP-712` / `EIP-2612` digests.

7. **Control 7 — Withdrawal Payout Locking:**
   - Before executing an INR IMPS/UPI payout or submitting a `RelayerForwarder` on-chain settlement, a worker acquires a short-TTL distributed lease (`payout_locks` row with `lease_owner`, `lease_expires_at`, `lease_epoch`) authenticated by an `ML-DSA-87` lease token (`ctx = "BNUSD-PAYOUT-LEASE-v1"`).
   - If a worker crashes mid-flight, the next worker **MUST** verify both the on-chain tx hash (via BSC RPC) and bank UTR status before renewing or failing the payout, preventing split-brain double payout.

8. **Control 8 — Blockchain Payout Reconciliation & PoR Parity:**
   - Reconciliation daemon polls BSC finalized blocks (`Fermi` ~0.65s–2s finality; waits safe finality confirmation) and parses canonical events (`BNUSD.Transfer`, `MintRedeem.Minted`, `MintRedeem.Redeemed`, `MintRedeem.BasketRedeemed`, `P2PEscrow.EscrowSettled`).
   - Matches `(txHash, logIndex, recipient, amountWei)` 1:1 against pending ledger rows and computes running solvency parity matching `blocknexa.network` PoR:
     $$\sum_i \Big(\text{ReserveVault.accountingReserve}[i] \times \min(10^{18},\; \text{OracleRouter.price18}[i])\Big) \ge \text{BNUSD.totalSupply}()$$

9. **Control 9 — Automatic Payout Disabling on Tamper Detection:**
   - Continuous integrity verifier checks: (a) full or sliding-window `SHA3-512` + `BLAKE3` chain integrity, (b) `ML-DSA-87` signatures on checkpoints, and (c) zero discrepancy (`0 wei` / `0 paise`) between ledger liabilities and BSC finalized receipts.
   - On **any** mismatch, the monitor atomically sets `PAYOUTS_HALTED = true` in HSM/config store (causing all payout workers & relayers to refuse new disbursements immediately), emits high-severity PagerDuty/SIEM alerts, and notifies Tier 1 `PauseGuardian` / Tier 2 custodians to evaluate `MintRedeem.pauseMint()` / `P2PEscrow.pauseNewEscrow()` or `PQGuard.sol` intervention.
   - **Preservation of Permissionless Redemption:** Halting `blocknexa.in` off-chain payouts **never** disables permissionless on-chain `MintRedeem.redeem()` or `MintRedeem.redeemBasket()` for `BNUSD` holders on `blocknexa.network`.

---

### Asaan Samajh / Hinglish Walkthrough (Section 5)

- **Kya Problem Hai?**
  Aksar crypto ramps mein on-chain smart contracts strong hote hain, par off-chain backend database (jahan INR orders, UPI UTRs, aur payouts track hote hain) weak hone se duplicate withdrawal, race condition, ya ledger tampering se company aur users ka paisa dub jaata hai.
- **Protocol Kaise Bachata Hai?**
  `blocknexa.in` ke existing **9 security controls** ko humne seedha on-chain contracts aur Post-Quantum Cryptography se jod diya hai:
  1. **Session Auth:** TLS 1.3 Hybrid + `ML-DSA-87` session token user ke KYC PAN, wallet (`EIP-4361`/`EIP-712`), aur bank-verified UPI VPA ko lock karta hai.
  2. **Amount/Balance Validation:** Har quote se pehle backend live BSC RPC (`ReserveVault` aur `OracleRouter`) + TDS rules check karta hai, aur quote ko `ECDSA + ML-DSA-87` se sign karta hai.
  3. **Multi-Key Order Auth:** `HMAC-SHA256` ke saath `BLAKE3` keyed MAC aur `ML-DSA-87` chalta hai; keys har 30 din mein zero-downtime rotate hoti hain.
  4. **Chained Financial Ledger:** Har row `BLAKE3` + `SHA3-512` se judi hai, aur UTR ko on-chain `txHash` se link karti hai.
  5. **Atomic Balance Deductions:** `SERIALIZABLE` DB lock (`SELECT ... FOR UPDATE`) ke bina koi payout trigger nahi hota, aur snapshots Dual-Cipher AEAD mein sealed rehte hain.
  6. **Duplicate Prevention:** Off-chain `BLAKE3` idempotency keys + on-chain `P2PEscrow.usedUtrNullifiers` / `nonces` double spend ko namumkin banate hain.
  7. **Payout Locking:** Worker crash ya parallel request par `ML-DSA-87` lease token + on-chain `nonces` dobara payout hone se rokte hain.
  8. **Blockchain Reconciliation:** BSC finalized blocks ke events ko ledger aur `blocknexa.network` Proof-of-Reserves ke saath 1:1 match kiya jaata hai.
  9. **Auto-Disable on Tamper:** Agar 1 wei ya 1 paise ka bhi farq aaya ya hash chain tooti, toh `PAYOUTS_HALTED = true` turant saare `blocknexa.in` payouts band kar deta hai — par permissionless `BNUSD` holders ka on-chain `redeem()` / `redeemBasket()` hamesha chalu rehta hai.
- **Impossibility / Sach Kya Hai?**
  Yeh 9 controls `blocknexa.in` backend fraud, race conditions, aur silent DB tampering ko pakadte aur rokte hain; yeh kisi bank server ya NPCI gateway ke bahar hone waali NCRP police lien ko nahi rok sakte (uske liye PMLA forensic logs 5 saal tak encrypted rakhe jaate hain).

### Quick Verification Check (Section 5)
- Verify every single control #1–#9 has a dedicated database/HSM enforcement test, and inject a 1-byte mutation in a mock ledger row to confirm Control #9 sets `PAYOUTS_HALTED = true` within 1 verification cycle while `MintRedeem.redeem()` on BSC remains callable.

---

## Section 6: Cross-Document Invariant Traceability & Honest Security Boundaries

### 6.1 Mapping to `PROJECT.md` Core System Invariants

| `PROJECT.md` Invariant | Cryptographic / Key-Management Guarantee in `BNUSD-SPEC-03` |
|---|---|
| **Invariant #1 (100% Solvency)** | Control #8 continuously reconciles `ReserveVault.accountingReserve[i]` & `OracleRouter` prices against `BNUSD.totalSupply()` and halts `blocknexa.in` payouts on any 1-wei mismatch (Control #9). |
| **Invariant #2 (Zero-Privilege Custody)** | `BNUSD.sol` & `ReserveVault.sol` are immutable with zero admin `mint()` or `withdraw()`/`sweep()`; Tiers 1–3 (`PauseGuardian`, `TimelockGovernance`, `PQGuard`, `blocknexa.in` HSM) cannot bypass `MintRedeem.sol`. |
| **Invariant #3 (Zero-Buyer-Deposit Escrow)** | Seller VPA privacy uses Buyer's ephemeral `X25519 + ML-KEM-1024` hybrid KEM (`vpaHash` only on-chain) without requiring any crypto deposit from the `0`-crypto buyer. |
| **Invariant #4 (UTR Replay-Immunity)** | Control #6 enforces DB `UNIQUE(utr_hash)` + `BLAKE3` idempotency keys paired 1:1 with on-chain `P2PEscrow.usedUtrNullifiers` & `usedUtrGlobal[utrHash]`. |
| **Invariant #5 (Dual-Defense PQC)** | Off-chain uses hybrid KEM (`X25519 + ML-KEM-1024`, RFC 10024 TLS), dual AEAD (`AES-256-GCM` + `XChaCha20-Poly1305`), dual hash (`SHA3-512` + `BLAKE3`), operational `ML-DSA-87` + hash-only `SLH-DSA` root, and on-chain hash-only `PQGuard.sol` (`WOTS+` + `h=10` Merkle) + `IPQVerifier.sol` (`ERC-7913`). Zero homemade primitives; zero "unbreakable" claims. |

### 6.2 Explicit Scope Assumptions & Honest Limitations

1. **Estimated Yul Gas Ranges:** `PQGuard.sol` gas estimates (`~105k–155k` gas WOTS+, `~130k–200k` gas with $h=10$ Merkle path, vs `~350k–600k+` gas for `0x02` SHA-256) are architecture-level EVM/Yul estimates; exact opcode counts must be locked via `forge test --gas-report` during Phase 1 contract implementation.
2. **Phase 2 Native PQC Precompile Dependency:** `IPQVerifier.sol` prepares zero-redeployment upgradeability for BSC native PQC precompiles (`EIP-7885`-style NTT / `ML-DSA` / `SLH-DSA`), whose exact precompile addresses and gas schedules depend on future BNB Smart Chain BEP adoption.
3. **Endpoint & EOA Boundary:** Cryptography protects data in transit, data at rest, backend attestations, and protocol governance. Compromised user devices (keyloggers/malicious browser extensions) and classical `secp256k1` user EOAs remain outside protocol-layer PQC guarantees until endpoint security and L1 PQC smart accounts (`EIP-7702` + `ERC-7913`) mature.
4. **Workspace Isolation Compliance (R6):** All `blocknexa.in` baseline mappings in Section 5 are derived strictly from the verified summary in `ORIGINAL_REQUEST.md` § Verification Resources; zero external websites, GitHub repositories, or excluded local directories were accessed.
