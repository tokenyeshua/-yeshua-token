import {
    Connection,
    Keypair,
    PublicKey,
    SystemProgram,
    Transaction,
    TransactionInstruction,
    sendAndConfirmTransaction,
    clusterApiUrl,
} from '@solana/web3.js';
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
    setAuthority,
    AuthorityType,
} from '@solana/spl-token';
import {
    pack,
    type TokenMetadata,
    createInitializeInstruction as createInitializeMetadataInstruction,
} from '@solana/spl-token-metadata';
import * as fs from 'fs';

// 1. Conexión a la red 
const connection = new Connection(clusterApiUrl("devnet"), 'confirmed');

// 2. Cargar la wallet que pagará la transacción y será la autoridad temporal de minteo
// (Asegúrate de tener un archivo wallet.json con tu keypair local)
const secretKeyString = fs.readFileSync('wallet.json', 'utf8');
const secretKey = Uint8Array.from(JSON.parse(secretKeyString));
// Dev Wallet Local (Usando en este momento) (./wallet.json) = 5SvwGX5zThJNCsU5FMkDrWE8SEUXnXZD2n9wbWVS3EBf
const payer = Keypair.fromSecretKey(secretKey);

// 3. Generar una nueva cuenta para el Mint del Token YESHUA
const mintKeypair = Keypair.generate();

// 4. El Program ID de tu Transfer Hook desplegado (
const TRANSFER_HOOK_PROGRAM_ID = new PublicKey("8rGqBzgwJGqrbzz5yfDq1civ99mHfYNwdQUntnjAQX83");

// 5. Parámetros estrictos del Tokenomics de YESHUA
const DECIMALS = 9; // 

// 6. Parámetros de Metadata del Token
const TOKEN_NAME = "YESHUA";
const TOKEN_SYMBOL = "YESHUA";
const TOKEN_URI = "https://example.com/metadata.json"; // Reemplazar con tu JSON real de metadata/imagen

// 7. Parámetros de Emisión (Mint) y Transferencia
const MINT_AMOUNT_TOKENS = 2300000000n; // 2.3 Billones de tokens a mintear
// Puede ser cualquier wallet
const DESTINATION_WALLET = new PublicKey("4Uoi3NxSQbp8dFqumxHxgXzJiEXvN5VvGCtUGTNuwAW6"); // Dirección de destino proporcionada
const TRANSFER_AMOUNT_TOKENS = 2300000000n; // Cantidad a transferir a la wallet de destino (ej: 1 Millón)

async function createTokenWithHook() {
    console.log("\n=============================================================================");
    console.log("               INICIALIZANDO FACTORY - SPL TOKEN-2022");
    console.log("=============================================================================");
    console.table([
        { "Concepto / Entidad": "Payer (Wallet / Autoridad)", "Dirección Pública (Base58)": payer.publicKey.toBase58() },
        { "Concepto / Entidad": "Mint (Token YESHUA)", "Dirección Pública (Base58)": mintKeypair.publicKey.toBase58() },
        { "Concepto / Entidad": "Transfer Hook Program", "Dirección Pública (Base58)": TRANSFER_HOOK_PROGRAM_ID.toBase58() },
        { "Concepto / Entidad": "Destination (Wallet / Cliente finnal)", "Dirección Pública (Base58)": DESTINATION_WALLET.toBase58() },
    ]);
    console.log("=============================================================================\n");

    // ============================================================================
    // CÁLCULO DE ESPACIO Y RENTA
    // ============================================================================

    // Definimos qué extensiones de base usará este token
    // IMPORTANTE: Ordenadas según su offset en la estructura TLV (MetadataPointer primero)
    const extensions = [
        ExtensionType.MetadataPointer,
        ExtensionType.TransferHook,
    ];

    // Calculamos el tamaño exacto que ocuparán las extensiones base en bytes
    const mintLen = getMintLen(extensions);

    // Creamos el objeto de metadata
    const metadata: TokenMetadata = {
        updateAuthority: payer.publicKey,
        mint: mintKeypair.publicKey,
        name: TOKEN_NAME,
        symbol: TOKEN_SYMBOL,
        uri: TOKEN_URI,
        additionalMetadata: [],
    };

    // Calculamos el tamaño requerido por el TokenMetadata extension (TLV data)
    const metadataLen = TYPE_SIZE + LENGTH_SIZE + pack(metadata).length;

    // El espacio total necesario es el de las extensiones base + el tamaño de la metadata
    const totalSpace = mintLen + metadataLen;

    // Calculamos cuántos SOL (lamports) necesitamos para que la cuenta sea exenta de renta
    const lamports = await connection.getMinimumBalanceForRentExemption(totalSpace);

    // Derivamos la dirección PDA para la lista de cuentas extras de metadatos (ExtraAccountMetaList)
    const [extraAccountMetaListPDA] = PublicKey.findProgramAddressSync(
        [Buffer.from("extra-account-metas"), mintKeypair.publicKey.toBuffer()],
        TRANSFER_HOOK_PROGRAM_ID
    );

    const initExtraAccountMetaListIx = new TransactionInstruction({
        keys: [
            { pubkey: payer.publicKey, isSigner: true, isWritable: true },
            { pubkey: extraAccountMetaListPDA, isSigner: false, isWritable: true },
            { pubkey: mintKeypair.publicKey, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ],
        programId: TRANSFER_HOOK_PROGRAM_ID,
        data: Buffer.from([123, 200, 188, 100, 249, 146, 167, 102]), // Discriminador del SPL Transfer Hook para 'InitializeExtraAccountMetaList'
    });

    // ============================================================================
    // CONSTRUCCIÓN DE LA TRANSACCIÓN
    // ============================================================================

    const transaction = new Transaction().add(
        // Instrucción 1: Crear la cuenta del sistema con el tamaño inicial de las extensiones base.
        // NOTA DE INGENIERÍA CRÍTICA DE SOLANA:
        // Creamos la cuenta con el tamaño 'mintLen' (que contiene solo MetadataPointer y TransferHook). 
        // Si creáramos la cuenta con 'totalSpace' desde el inicio, la instrucción 'InitializeMint' 
        // fallaría con 'InvalidAccountData' porque el parser TLV de Solana detecta el tamaño extra 
        // de metadata como datos no inicializados. 
        // En su lugar, creamos la cuenta con 'mintLen' pero fundamos la cuenta con la renta 
        // calculada para 'totalSpace'. Luego, la instrucción 'createInitializeMetadataInstruction' 
        // reasignará (realloc) automáticamente el tamaño de la cuenta a 'totalSpace' en la blockchain, 
        // lo cual funcionará sin problemas porque la cuenta ya tiene los fondos necesarios de antemano.
        SystemProgram.createAccount({
            fromPubkey: payer.publicKey,
            newAccountPubkey: mintKeypair.publicKey,
            space: mintLen,
            lamports: lamports,
            programId: TOKEN_2022_PROGRAM_ID, // CRÍTICO: Debe ser Token-2022
        }),

        // Instrucción 2: Inicializar la extensión del Metadata Pointer
        // IMPORTANTE: Esto DEBE ir antes de inicializar el Mint.
        // Apuntamos a la propia cuenta de Mint como la cuenta que contiene la metadata.
        createInitializeMetadataPointerInstruction(
            mintKeypair.publicKey,
            payer.publicKey, // Autoridad que puede actualizar el puntero de metadata
            mintKeypair.publicKey, // Cuenta de metadata (ella misma)
            TOKEN_2022_PROGRAM_ID
        ),

        // Instrucción 3: Inicializar la extensión del Transfer Hook
        // IMPORTANTE: Esto DEBE ir antes de inicializar el Mint.
        createInitializeTransferHookInstruction(
            mintKeypair.publicKey,
            payer.publicKey, // Autoridad del hook (quien puede actualizar este hook después)
            TRANSFER_HOOK_PROGRAM_ID, // El Program ID de tu contrato Rust
            TOKEN_2022_PROGRAM_ID
        ),

        // Instrucción 4: Inicializar el Mint (El Token en sí)
        createInitializeMintInstruction(
            mintKeypair.publicKey,
            DECIMALS,
            payer.publicKey, // Mint Authority (La revocaremos después de mintear y transferir)
            payer.publicKey, // Freeze Authority (La revocaremos después de mintear y transferir)
            TOKEN_2022_PROGRAM_ID
        ),

        // Instrucción 5: Inicializar la metadata dentro de la cuenta del Mint
        // IMPORTANTE: Esto DEBE ir después de inicializar el Mint.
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

        // Instrucción 6: Inicializar la cuenta PDA 'ExtraAccountMetaList' para esta nueva Mint.
        // Esto permite que el validador de transferencias reconozca que no se requieren cuentas
        // adicionales y le proporciona al runtime de Solana la dirección de tu Transfer Hook program
        // en la lista de cuentas de la transferencia, solucionando el error 'Unknown program'.
        initExtraAccountMetaListIx
    );

    // ============================================================================
    // ENVÍO A LA BLOCKCHAIN
    // ============================================================================

    try {
        const signature = await sendAndConfirmTransaction(
            connection,
            transaction,
            [payer, mintKeypair], // Ambas firmas son necesarias
            { commitment: 'confirmed' }
        );

        console.log("¡Token creado exitosamente!");
        console.log("Firma de la transacción:", signature);
        console.log("Revisa tu token en Explorer: https://explorer.solana.com/address/" + mintKeypair.publicKey.toBase58() + "?cluster=devnet");

        // ============================================================================
        // MINTEO DEL SUPPLY A LA WALLET DEL PAYER
        // ============================================================================
        console.log("\n=============================================================================");
        console.log("                 EMITIENDO (MINTING) TOKENS YESHUA");
        console.log("=============================================================================");

        const rawMintAmount = MINT_AMOUNT_TOKENS * 10n ** BigInt(DECIMALS);
        console.log(`Creando/Obteniendo cuenta asociada (ATA) para el Payer...`);
        const payerATA = await getOrCreateAssociatedTokenAccount(
            connection,
            payer,
            mintKeypair.publicKey,
            payer.publicKey,
            true, // allowOwnerOffCurve = true
            'confirmed',
            undefined,
            TOKEN_2022_PROGRAM_ID
        );
        console.log(`ATA del Payer creada/obtenida: ${payerATA.address.toBase58()}`);

        console.log(`Minteando ${MINT_AMOUNT_TOKENS.toLocaleString()} YESHUA tokens a tu wallet...`);
        const mintTxSig = await mintTo(
            connection,
            payer,
            mintKeypair.publicKey,
            payerATA.address,
            payer.publicKey,
            rawMintAmount,
            [],
            undefined,
            TOKEN_2022_PROGRAM_ID
        );
        console.log(`¡Tokens minteados exitosamente!`);
        console.log(`Firma de minteo: ${mintTxSig}`);
        console.log(`Verificar balance en Explorer: https://explorer.solana.com/address/${payerATA.address.toBase58()}?cluster=devnet`);

        // ============================================================================
        // TRANSFERENCIA CON TRANSFER HOOK INTEGRADO
        // ============================================================================
        console.log("\n=============================================================================");
        console.log("             ENVIANDO TRANSFERENCIA CON TRANSFER HOOK");
        console.log("=============================================================================");

        try {
            const rawTransferAmount = TRANSFER_AMOUNT_TOKENS * 10n ** BigInt(DECIMALS);
            console.log(`Creando/Obteniendo cuenta asociada (ATA) para la wallet destino: ${DESTINATION_WALLET.toBase58()}...`);
            const destinationATA = await getOrCreateAssociatedTokenAccount(
                connection,
                payer,
                mintKeypair.publicKey,
                DESTINATION_WALLET,
                true, // allowOwnerOffCurve = true
                'confirmed',
                undefined,
                TOKEN_2022_PROGRAM_ID
            );
            console.log(`ATA Destino creada/obtenida: ${destinationATA.address.toBase58()}`);

            console.log(`Transfiriendo ${TRANSFER_AMOUNT_TOKENS.toLocaleString()} YESHUA tokens...`);
            // Usamos transferCheckedWithTransferHook para que resuelva automáticamente los metadatos de las cuentas extra requeridas por el Transfer Hook program.
            const transferTxSig = await transferCheckedWithTransferHook(
                connection,
                payer,
                payerATA.address,
                mintKeypair.publicKey,
                destinationATA.address,
                payer.publicKey,
                rawTransferAmount,
                DECIMALS,
                [],
                undefined,
                TOKEN_2022_PROGRAM_ID
            );
            console.log(`¡Transferencia realizada con éxito!`);
            console.log(`Firma de la transferencia: ${transferTxSig}`);
            console.log(`Verificar transferencia en Explorer: https://explorer.solana.com/tx/${transferTxSig}?cluster=devnet`);

            console.log("\n=============================================================================");
            console.log("             REVOCANDO AUTORIDADES (MINT Y FREEZE) POST-TRANSFERENCIA");
            console.log("=============================================================================");

            console.log("Revocando Mint Authority permanentemente...");
            const mintRevokeSig = await setAuthority(
                connection,
                payer,
                mintKeypair.publicKey,
                payer.publicKey,
                AuthorityType.MintTokens,
                null,
                [],
                undefined,
                TOKEN_2022_PROGRAM_ID
            );
            console.log(`¡Mint Authority revocada con éxito! Firma: ${mintRevokeSig}`);

            console.log("Revocando Freeze Authority permanentemente...");
            const freezeRevokeSig = await setAuthority(
                connection,
                payer,
                mintKeypair.publicKey,
                payer.publicKey,
                AuthorityType.FreezeAccount,
                null,
                [],
                undefined,
                TOKEN_2022_PROGRAM_ID
            );
            console.log(`¡Freeze Authority revocada con éxito! Firma: ${freezeRevokeSig}`);
            console.log("=============================================================================\n");
        } catch (transferError: any) {
            console.warn("\n[!] INFO: La transferencia no pudo completarse en la simulación.");
            console.warn(`Razón: Tu programa de Transfer Hook (${TRANSFER_HOOK_PROGRAM_ID.toBase58()}) aún no está desplegado en Devnet.`);
            console.warn("Acción: Despliega tu contrato inteligente Rust en Devnet bajo ese Program ID y esta transferencia funcionará de inmediato.");
            console.warn("Detalle del error de simulación de Solana:\n", transferError.message || transferError);
        }
        console.log("=============================================================================\n");
    } catch (error) {
        console.error("Error al procesar la operación:", error);
    }
}

createTokenWithHook();