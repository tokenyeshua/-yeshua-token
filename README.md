# YESHUA ($YESHUA) — Token & Transfer Hook Protocol

Este repositorio contiene la arquitectura de smart contracts y scripts de emisión para **$YESHUA**, un utility y governance token de suministro fijo construido sobre la blockchain de **Solana** utilizando el estándar **Token-2022 (Token Extensions)**.

El protocolo incluye un mecanismo anti-especulativo avanzado de **Wallet Cap del 2%** regulado on-chain mediante un **Transfer Hook**, garantizando una distribución equitativa de tokens alineada con los tokenomics del proyecto.

---

## 📖 Especificaciones del Tokenomics

| Parámetro | Valor | Detalle |
| :--- | :--- | :--- |
| **Nombre / Ticker** | YESHUA / $YESHUA | Identificador único en el ecosistema Solana. |
| **Suministro Total** | 2,300,000,000 (Fijo) | Representa simbólicamente a cada cristiano en el mundo. |
| **Decimales** | 9 | Granularidad estándar de Solana (compatible con micropagos). |
| **Extensiones SPL** | Metadata Pointer + Transfer Hook | Extensiones nativas del estándar Token-2022. |
| **Wallet Cap** | 2% del suministro (46,000,000) | Límite máximo de posesión de tokens por wallet individual. |
| **Exclusiones del Cap** | Hardcodeadas en Rust | Exime a la Fundación, Staking, Vesting y Liquidez. |
| **Autoridades Post-Deploy**| Revocadas Permanentemente | *Mint Authority* y *Freeze Authority* revocadas tras el minteo inicial. |

---

## 📂 Estructura del Repositorio

El proyecto se divide en dos componentes principales:

```text
yeshua-token/
├── spl-token-2022-factory/       # Script en TypeScript para desplegar el token en red
│   ├── index.ts                  # Lógica de creación de Mint, Metadata e inicialización del Hook
│   ├── package.json              # Dependencias de Solana Web3 y SPL Token
│   └── wallet.json               # Keypair de la wallet administradora/temporal
│
└── wallet-cap-transfer-hook/     # Smart Contract en Anchor (Rust)
    ├── programs/
    │   └── wallet-cap-transfer-hook/
    │       └── src/
    │           └── lib.rs        # Programa del Transfer Hook y lista de exenciones hardcodeada
    ├── tests/
    │   └── wallet-cap-transfer-hook.ts  # Suite de pruebas unitarias
    └── Anchor.toml               # Configuración del entorno de desarrollo de Anchor
```

---

## 🔒 Detalles del Transfer Hook (Wallet Cap)

Para desincentivar la concentración masiva de tokens (whales) y manipulación del mercado, el Transfer Hook ejecuta una comprobación obligatoria en cada transferencia:
$$\text{Balance Futuro} = \text{Balance Destino} + \text{Cantidad Transferida}$$

Si $\text{Balance Futuro} > 46,000,000$ $YESHUA, la transferencia es **revertida** con el error personalizado `WalletCapExceeded`, a menos que la cuenta del propietario destino (`destination_token.owner`) esté en la lista estática de excepciones:

### 🛡️ Wallets Exentas (Hardcodeadas en `lib.rs`)
1. **Payer / Deployer Wallet (`5SvwGX5zThJNCsU5FMkDrWE8SEUXnXZD2n9wbWVS3EBf`):** Permite realizar la emisión (minting) completa del suministro de 2.3B y su subsecuente distribución inicial.
2. **Destination Wallet / Fundación (`4Uoi3NxSQbp8dFqumxHxgXzJiEXvN5VvGCtUGTNuwAW6`):** Bóveda multisig que recibe el suministro inicial para el fondeo de contratos de preventa, pools de liquidez y recompensas.
3. **Staking Config PDA (`3qD6KT4kmjGMWusA3dC869zrBZABeN6u6KezpwZGim9w` para ID `EzM882qdtv2yhFAqvjDMGVdLmjdk9jXJqG1hKgZ45Ke5`):** Bóveda autorizada del programa de staking para permitir que el depósito total y las recompensas del pool (368M tokens) superen el límite del 2%.

> [!WARNING]
> **ADVERTENCIA DE SEGURIDAD / DIRECCIONES DE EJEMPLO:**
> Las billeteras y claves públicas mencionadas anteriormente y configuradas en el código fuente actual son únicamente **placeholders de ejemplo** para propósitos de pruebas y desarrollo en Devnet.
> 
> **Antes de realizar el despliegue en Mainnet (Producción), estas direcciones DEBEN ser modificadas** por las direcciones reales de Project Yeshua y el cliente final en:
> * El smart contract en Rust: [lib.rs](file:///home/Yeshua Contributors/Dev/work/Project Yeshua-token-project/repos/yeshua-token/wallet-cap-transfer-hook/programs/wallet-cap-transfer-hook/src/lib.rs#L20-L28) (dentro de la constante `EXEMPT_ACCOUNTS`).
> * El script de la factoría: [index.ts](file:///home/Yeshua Contributors/Dev/work/Project Yeshua-token-project/repos/yeshua-token/spl-token-2022-factory/index.ts#L60) (constante `DESTINATION_WALLET`).
> 
> El uso de las billeteras de ejemplo en un entorno real de producción provocará fallos operacionales catastróficos o la asignación errónea de fondos.

---

## 🚀 Guía de Desarrollo y Pruebas

### Requisitos Previos
* Node.js (v18 o superior)
* Rust & Solana CLI Tools (v1.18 o superior recomendado)
* Anchor Framework (v0.30 o superior)

---

### 1. Compilación del Smart Contract (Transfer Hook)
Accede al directorio del smart contract y compila:
```bash
cd wallet-cap-transfer-hook
anchor build
```
Esto generará los artefactos compilados, la definición IDL y el archivo ejecutable `.so` en `target/deploy/`.

---

### 2. Ejecución de Pruebas Unitarias
El proyecto cuenta con una suite completa de pruebas automatizadas en Mocha/TypeScript que crea el token, mintea los 2.3B a la wallet exenta, realiza transferencias masivas y comprueba las restricciones y bloqueos del 2% para wallets normales.

Para ejecutar los tests:
```bash
cd wallet-cap-transfer-hook
anchor test
```

*Nota: Las pruebas simulan el flujo exacto de uso real empleando `@solana/spl-token` y `@solana/web3.js` en concordancia con el script de la factory.*

---

### 3. Lanzamiento en Red (Factory)
Una vez que el smart contract de tu transfer hook ha sido desplegado en **Devnet** o **Mainnet**:

1. Copia la dirección pública del programa desplegado (*Program ID*).
2. Asegúrate de que esta dirección coincida con la constante `TRANSFER_HOOK_PROGRAM_ID` en `spl-token-2022-factory/index.ts`.
3. Ejecuta el script de la factoría para desplegar el token en la red:
```bash
cd spl-token-2022-factory
npx ts-node index.ts
```

Este script completará automáticamente:
* La creación del mint y realloc de espacio para metadata.
* La inicialización de la metadata oficial (Nombre, Ticker, URI).
* El registro de la cuenta PDA `ExtraAccountMetaList` del Transfer Hook en el Mint.
* La emisión (mint) del suministro de 2,300,000,000 tokens en la wallet del payer.
* La revocación de la autoridad de congelamiento (Freeze Authority) desde el bloque 0.

---

## 🛡️ Acciones de Seguridad Post-Despliegue

De acuerdo con el Whitepaper y las especificaciones técnicas del proyecto, las siguientes acciones deben ejecutarse inmediatamente tras la distribución inicial:
1. **Revocación permanente de la Mint Authority:** Impide la creación de cualquier token YESHUA adicional en el futuro, haciendo que el suministro de 2.3B sea estrictamente deflacionario o fijo.
2. **Transferencia del Suministro a Bóvedas PDA:** Transferir los tokens correspondientes al pool de preventa y al staking hacia sus contratos inteligentes de custodia específicos.

---

## 📌 Pendientes Importantes

> [!IMPORTANT]
> **Tareas Pendientes para Producción:**
> 1. **Completar Metadata (Logo y JSON):** Solo quedaría subir tanto el logo como el archivo `metadata.json` en algún servidor para completar su metadata.
> 2. **Configuración de Whitelist en Producción:** En el momento más cercano a desplegar en producción, agregar las wallets definitivas a la whitelist en Rust para actualizar lo relacionado al Transfer hook y que este módulo del proyecto quede al 100%. **Importante:** Incluye la dirección PDA de la configuración del Staking (`staking_config`) derivada a partir del Program ID definitivo del Staking en Mainnet.

---