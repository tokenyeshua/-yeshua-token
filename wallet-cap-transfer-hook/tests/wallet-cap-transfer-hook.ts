import * as anchor from "@coral-xyz/anchor";
import { Program } from "@coral-xyz/anchor";
import { WalletCapTransferHook } from "../target/types/wallet_cap_transfer_hook";
import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  ExtensionType,
  TOKEN_2022_PROGRAM_ID,
  createInitializeMintInstruction,
  createInitializeTransferHookInstruction,
  createInitializeMetadataPointerInstruction,
  getMintLen,
  TYPE_SIZE,
  LENGTH_SIZE,
  getOrCreateAssociatedTokenAccount,
  mintTo,
  transferCheckedWithTransferHook,
  createAssociatedTokenAccountInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import {
  pack,
  TokenMetadata,
  createInitializeInstruction as createInitializeMetadataInstruction,
} from "@solana/spl-token-metadata";
import { expect } from "chai";
import * as fs from "fs";

describe("wallet-cap-transfer-hook", () => {
  // Configurar el cliente para usar el cluster local (Localnet)
  const provider = anchor.AnchorProvider.env();
  anchor.setProvider(provider);
  const connection = provider.connection;

  const program = anchor.workspace.WalletCapTransferHook as Program<WalletCapTransferHook>;

  // Cargar la wallet exenta (Payer) del factory para firmar y pagar
  // (Asegúrate de que la ruta relativa sea correcta)
  const secretKeyString = fs.readFileSync("../spl-token-2022-factory/wallet.json", "utf8");
  const secretKey = Uint8Array.from(JSON.parse(secretKeyString));
  const payer = Keypair.fromSecretKey(secretKey);

  // La Destination Wallet configurada en index.ts y exenta en Rust
  const DESTINATION_WALLET = new PublicKey("4Uoi3NxSQbp8dFqumxHxgXzJiEXvN5VvGCtUGTNuwAW6");
  const DESTINATION_A_WALLET = new PublicKey("AbhT4eyVK9XCFu72YdG9fm783om3fUFeK5JUVnXksMjd");
  const DESTINATION_B_WALLET = new PublicKey("FwR6qrqEYXMX4YTdGSDr8JpZvZ8Rs7er6hdzprvaqdpf");
  const DESTINATION_C_WALLET = new PublicKey("4bZzfBh8J9zAhn4Z5uLKMhYZfYCzXjj7294uuusVwG2Q");

  // Parámetros de prueba
  const DECIMALS = 9;
  const TOKEN_NAME = "YESHUA";
  const TOKEN_SYMBOL = "YESHUA";
  const TOKEN_URI = "https://raw.githubusercontent.com/solana-developers/program-examples/new-token-extensions/tokens/tokens-22/metadata.json";

  const MINT_AMOUNT_TOKENS = 2300000000n; // 2.3 Billones
  const WALLET_CAP_TOKENS = 46000000n; // 46 Millones (2%)

  // Variables globales del test
  const mintKeypair = Keypair.generate();
  let payerATA: PublicKey;
  let destinationATA: PublicKey;
  let providerPayer: Keypair;

  async function getOrCreateATA(owner: PublicKey): Promise<PublicKey> {
    const ataAddress = getAssociatedTokenAddressSync(
      mintKeypair.publicKey,
      owner,
      false,
      TOKEN_2022_PROGRAM_ID
    );

    const info = await connection.getAccountInfo(ataAddress);
    if (info) {
      return ataAddress;
    }

    console.log(`Creando ATA para ${owner.toBase58()}...`);
    const tx = new Transaction().add(
      createAssociatedTokenAccountInstruction(
        providerPayer.publicKey,
        ataAddress,
        owner,
        mintKeypair.publicKey,
        TOKEN_2022_PROGRAM_ID
      )
    );

    const { blockhash } = await connection.getLatestBlockhash();
    tx.recentBlockhash = blockhash;
    tx.feePayer = providerPayer.publicKey;

    try {
      await sendAndConfirmTransaction(connection, tx, [providerPayer], { commitment: "confirmed" });
      console.log(`ATA creada con éxito en ${ataAddress.toBase58()}`);
    } catch (err: any) {
      if (err.logs) {
        console.error(`Error al crear ATA para ${owner.toBase58()}:`, err.logs);
      } else {
        console.error(err);
      }
      throw err;
    }

    return ataAddress;
  }

  before(async () => {
    providerPayer = (provider.wallet as any).payer as Keypair;
    console.log("Financiando al Payer exento con SOL desde el proveedor de Anchor...");
    console.log("Provider wallet balance:", await connection.getBalance(provider.wallet.publicKey));
    // Airdrop de Anchor Provider al Payer exento para que pague las transacciones de test
    const tx = new Transaction().add(
      SystemProgram.transfer({
        fromPubkey: provider.wallet.publicKey,
        toPubkey: payer.publicKey,
        lamports: 5 * 1_000_000_000, // 5 SOL
      })
    );
    await provider.sendAndConfirm(tx);
    console.log(`Payer exento (${payer.publicKey.toBase58()}) financiado con éxito.`);
    console.log("Payer balance after before-funding:", await connection.getBalance(payer.publicKey));
  });

  it("Crea e Inicializa el Token YESHUA con Metadata Pointer y Transfer Hook", async () => {
    console.log("Payer balance inside test:", await connection.getBalance(payer.publicKey));
    console.log("Provider payer balance inside test:", await connection.getBalance(providerPayer.publicKey));
    // 1. Calcular el espacio requerido para las extensiones
    const extensions = [
      ExtensionType.MetadataPointer,
      ExtensionType.TransferHook,
    ];
    const mintLen = getMintLen(extensions);

    const metadata: TokenMetadata = {
      updateAuthority: payer.publicKey,
      mint: mintKeypair.publicKey,
      name: TOKEN_NAME,
      symbol: TOKEN_SYMBOL,
      uri: TOKEN_URI,
      additionalMetadata: [],
    };

    const metadataLen = TYPE_SIZE + LENGTH_SIZE + pack(metadata).length;
    const totalSpace = mintLen + metadataLen;
    const lamports = await connection.getMinimumBalanceForRentExemption(totalSpace);
    console.log(`totalSpace: ${totalSpace}, mintLen: ${mintLen}, metadataLen: ${metadataLen}`);
    console.log(`lamports requerido para renta: ${lamports}`);

    // 2. Derivar la dirección PDA de la lista de metadatos de cuentas adicionales del Transfer Hook
    const [extraAccountMetaListPDA] = PublicKey.findProgramAddressSync(
      [Buffer.from("extra-account-metas"), mintKeypair.publicKey.toBuffer()],
      program.programId
    );

    // 3. Crear la instrucción para inicializar la lista del Hook
    const initExtraAccountMetaListIx = new TransactionInstruction({
      keys: [
        { pubkey: providerPayer.publicKey, isSigner: true, isWritable: true },
        { pubkey: extraAccountMetaListPDA, isSigner: false, isWritable: true },
        { pubkey: mintKeypair.publicKey, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      programId: program.programId,
      data: Buffer.from([123, 200, 188, 100, 249, 146, 167, 102]), // InitializeExtraAccountMetaList discriminador
    });

    // 4. Armar la transacción completa de creación del token
    const transaction = new Transaction().add(
      SystemProgram.createAccount({
        fromPubkey: providerPayer.publicKey,
        newAccountPubkey: mintKeypair.publicKey,
        space: mintLen,
        lamports: lamports,
        programId: TOKEN_2022_PROGRAM_ID,
      }),
      createInitializeMetadataPointerInstruction(
        mintKeypair.publicKey,
        payer.publicKey,
        mintKeypair.publicKey,
        TOKEN_2022_PROGRAM_ID
      ),
      createInitializeTransferHookInstruction(
        mintKeypair.publicKey,
        payer.publicKey,
        program.programId,
        TOKEN_2022_PROGRAM_ID
      ),
      createInitializeMintInstruction(
        mintKeypair.publicKey,
        DECIMALS,
        payer.publicKey,
        null, // Freeze authority revocada
        TOKEN_2022_PROGRAM_ID
      ),
      createInitializeMetadataInstruction({
        programId: TOKEN_2022_PROGRAM_ID,
        metadata: mintKeypair.publicKey,
        updateAuthority: payer.publicKey,
        mint: mintKeypair.publicKey,
        mintAuthority: payer.publicKey,
        name: TOKEN_NAME,
        symbol: TOKEN_SYMBOL,
        uri: TOKEN_URI,
      }),
      initExtraAccountMetaListIx
    );

    const { blockhash } = await connection.getLatestBlockhash();
    transaction.recentBlockhash = blockhash;
    transaction.feePayer = providerPayer.publicKey;

    try {
      const signature = await sendAndConfirmTransaction(
        connection,
        transaction,
        [providerPayer, payer, mintKeypair],
        { commitment: "confirmed" }
      );
      console.log("Token YESHUA creado en localnet con firma:", signature);
    } catch (err: any) {
      if (err.logs) {
        console.error("LOGS DE LA TRANSACCIÓN:");
        console.error(err.logs);
      } else {
        console.error(err);
      }
      throw err;
    }

    // Validar que la cuenta del Mint exista
    const mintInfo = await connection.getAccountInfo(mintKeypair.publicKey);
    expect(mintInfo).to.not.be.null;
  });

  it("Mintea el Suministro Completo (2.3B) al Payer Exento de forma Exitosa", async () => {
    // Obtener / Crear ATA para el Payer
    payerATA = await getOrCreateATA(payer.publicKey);

    const rawMintAmount = MINT_AMOUNT_TOKENS * 1_000_000_000n;

    // Mintear
    const mintTxSig = await mintTo(
      connection,
      providerPayer,
      mintKeypair.publicKey,
      payerATA,
      payer,
      rawMintAmount,
      [],
      undefined,
      TOKEN_2022_PROGRAM_ID
    );

    console.log("Minteo de 2.3B completado. Firma:", mintTxSig);

    const payerBalance = await connection.getTokenAccountBalance(payerATA);
    expect(payerBalance.value.uiAmount).to.equal(Number(MINT_AMOUNT_TOKENS));
  });

  it("Transfiere la gran mayoría del Suministro (2.2B) a la Destination Wallet Exenta con Éxito", async () => {
    // Obtener / Crear ATA para la Destination Wallet
    destinationATA = await getOrCreateATA(DESTINATION_A_WALLET);

    const transferAmountExempt = 2200000000n; // 2.2 Billones (excede por mucho el 2%)
    const rawTransferAmount = transferAmountExempt * 1_000_000_000n;

    // Transferir con el Transfer Hook resuelto automáticamente
    const transferTxSig = await transferCheckedWithTransferHook(
      connection,
      providerPayer,
      payerATA,
      mintKeypair.publicKey,
      destinationATA,
      payer,
      rawTransferAmount,
      DECIMALS,
      [],
      undefined,
      TOKEN_2022_PROGRAM_ID
    );

    console.log("Transferencia de 2.2B a la Fundación exenta completada. Firma:", transferTxSig);

    const destBalance = await connection.getTokenAccountBalance(destinationATA);
    expect(destBalance.value.uiAmount).to.equal(Number(transferAmountExempt));
  });

  it("Transfiere tokens a una Wallet Normal dentro del límite del 2% con Éxito", async () => {
    const ordinaryUser = Keypair.generate();

    // Crear ATA para la wallet normal
    const ordinaryUserATA = await getOrCreateATA(ordinaryUser.publicKey);

    // Transferir exactamente 45,000,000 YESHUA (dentro del límite del 2% que es 46M)
    const transferAmount = 45000000n * 1_000_000_000n;

    // Vamos a realizar la transferencia de 45 millones desde payerATA a la wallet normal
    const txSig = await transferCheckedWithTransferHook(
      connection,
      providerPayer,
      payerATA,
      mintKeypair.publicKey,
      ordinaryUserATA,
      payer,
      transferAmount,
      DECIMALS,
      [],
      undefined,
      TOKEN_2022_PROGRAM_ID
    );

    console.log("Transferencia de 45M (dentro del cap) a wallet normal exitosa. Firma:", txSig);

    const ordinaryBalance = await connection.getTokenAccountBalance(ordinaryUserATA);
    expect(ordinaryBalance.value.uiAmount).to.equal(45000000);
  });

  it("REVIERTE la transferencia hacia una Wallet Normal si supera el Wallet Cap del 2%", async () => {
    const ordinaryUser = Keypair.generate();

    const ordinaryUserATA = await getOrCreateATA(ordinaryUser.publicKey);

    // Transferir 47,000,000 YESHUA (supera el límite del 2% que es 46M)
    const transferAmount = 47000000n * 1_000_000_000n;

    try {
      await transferCheckedWithTransferHook(
        connection,
        providerPayer,
        payerATA,
        mintKeypair.publicKey,
        ordinaryUserATA,
        payer,
        transferAmount,
        DECIMALS,
        [],
        undefined,
        TOKEN_2022_PROGRAM_ID
      );
      expect.fail("La transferencia debió haber fallado porque superó el Wallet Cap.");
    } catch (err: any) {
      console.log("La transferencia falló como se esperaba. Mensaje de error:", err.message || err);
      // Validamos que el error se refiera a nuestro error personalizado de límite de wallet
      const errString = JSON.stringify(err);
      expect(errString).to.include("0x1770"); // 0x1770 es el código de error para el primer custom error en Anchor (6000 decimal = WalletCapExceeded)
    }
  });

  it("REVIERTE si transferencias sucesivas acumulan más del 2% en una Wallet Normal", async () => {
    const ordinaryUser = Keypair.generate();

    const ordinaryUserATA = await getOrCreateATA(ordinaryUser.publicKey);

    // Primera transferencia de 40,000,000 YESHUA (dentro del límite)
    await transferCheckedWithTransferHook(
      connection,
      providerPayer,
      payerATA,
      mintKeypair.publicKey,
      ordinaryUserATA,
      payer,
      40000000n * 1_000_000_000n,
      DECIMALS,
      [],
      undefined,
      TOKEN_2022_PROGRAM_ID
    );

    console.log("Primera transferencia de 40M exitosa.");

    // Segunda transferencia de 7,000,000 YESHUA (llevaría el balance a 47M, superando el cap)
    try {
      await transferCheckedWithTransferHook(
        connection,
        providerPayer,
        payerATA,
        mintKeypair.publicKey,
        ordinaryUserATA,
        payer,
        7000000n * 1_000_000_000n,
        DECIMALS,
        [],
        undefined,
        TOKEN_2022_PROGRAM_ID
      );
      expect.fail("La segunda transferencia debió fallar.");
    } catch (err: any) {
      console.log("La segunda transferencia falló como se esperaba debido a acumulación de fondos.");
      const errString = JSON.stringify(err);
      expect(errString).to.include("0x1770"); // Error de WalletCapExceeded
    }
  });
});
