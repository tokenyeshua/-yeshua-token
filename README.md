# YESHUA ($YESHUA) — Token-2022

This repository contains the smart contract issuance script for **$YESHUA**, a fixed-supply utility and governance token built on the **Solana** blockchain using the **Token-2022 (Token Extensions)** standard.

---

## 📖 Tokenomics Specifications

| Parameter | Value | Details |
| :--- | :--- | :--- |
| **Name / Ticker** | YESHUA / $YESHUA | Unique identifier in the Solana ecosystem. |
| **Total Supply** | 2,300,000,000 (Fixed) | Symbolically represents every Christian in the world. |
| **Decimals** | 9 | Standard Solana granularity (micropayment compatible). |
| **SPL Extensions** | Metadata Pointer | Native extension of the Token-2022 standard. |
| **Post-Deploy Authorities**| Permanently Revoked | *Mint Authority* and *Freeze Authority* revoked after initial minting. |

---

## 📂 Repository Structure

The project is structured as follows:

```text
yeshua-token/
└── spl-token-2022-factory/       # TypeScript script to deploy the token on-chain
    ├── index.ts                  # Mint creation logic, Metadata initialization, and authority revocations
    ├── package.json              # Solana Web3 and SPL Token dependencies
    └── wallet.json               # Administrator/temporary keypair wallet
```

---

## 🚀 Development and Deployment Guide

### Prerequisites
* Node.js (v18 or higher)
* TypeScript / `ts-node`

---

### On-Chain Deployment (Factory)
To deploy the token on **Devnet** or **Mainnet**:

1. Navigate to the factory directory and execute the script:
```bash
cd spl-token-2022-factory
npx ts-node index.ts
```

This script will automatically complete:
* Mint creation and space reallocation for metadata.
* Initialization of official metadata (Name, Ticker, URI).
* Issuance (minting) of the 2,300,000,000 token supply to the payer wallet.
* Test transfer to the destination wallet.
* Permanent revocation of Mint Authority and Freeze Authority.

---

## 🛡️ Post-Deployment Security Actions

In accordance with the Whitepaper and technical project specifications, the following actions are executed:
1. **Permanent Revocation of Mint Authority:** Prevents creation of any additional YESHUA tokens in the future, making the 2.3B supply strictly fixed.
2. **Permanent Revocation of Freeze Authority:** Ensures decentralized token transfers.
3. **Transfer Supply to PDA Vaults:** Transfer tokens for the presale and staking pools to their respective smart contract custody vaults.

---

## 📌 Important Pending Tasks

> [!IMPORTANT]
> **Pending Tasks for Production:**
> 1. **Complete Metadata (Logo and JSON):** Upload the logo and `metadata.json` file to a public server to complete metadata configuration.

---