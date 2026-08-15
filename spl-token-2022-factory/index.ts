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
    createInitializeMetadataPointerInstruction,
    getMintLen,
    TYPE_SIZE,
    LENGTH_SIZE,
    getOrCreateAssociatedTokenAccount,
    mintTo,
    transferChecked,
    setAuthority,
    AuthorityType,
} from '@solana/spl-token';
import {
    pack,
    type TokenMetadata,
    createInitializeInstruction as createInitializeMetadataInstruction,
} from '@solana/spl-token-metadata';
import * as fs from 'fs';

// 1. Network Connection
const connection = new Connection(clusterApiUrl("devnet"), 'confirmed');

// 2. Load the wallet that will pay for the transaction and act as the temporary mint authority
// (Ensure you have a local wallet.json file with your keypair)
const secretKeyString = fs.readFileSync('wallet.json', 'utf8');
const secretKey = Uint8Array.from(JSON.parse(secretKeyString));
// Local Dev Wallet (Currently using) (./wallet.json) = 5SvwGX5zThJNCsU5FMkDrWE8SEUXnXZD2n9wbWVS3EBf
const payer = Keypair.fromSecretKey(secretKey);

// 3. Generate a new account for the YESHUA Token Mint
const mintKeypair = Keypair.generate();

// 4. Strict Tokenomics parameters for YESHUA
const DECIMALS = 9;

// 5. Token Metadata parameters
const TOKEN_NAME = "YESHUA";
const TOKEN_SYMBOL = "YESHUA";
const TOKEN_URI = "https://gateway.irys.xyz/CfyzNWvmj6mw1FGoeYoLACs77D9jARmr7rnjoZfzJwE4";

// 6. Minting and Transfer parameters
const MINT_AMOUNT_TOKENS = 2300000000n; // 2.3 Billion tokens to mint
// Target destination wallet
const DESTINATION_WALLET = new PublicKey("4Uoi3NxSQbp8dFqumxHxgXzJiEXvN5VvGCtUGTNuwAW6"); // Provided destination address
const TRANSFER_AMOUNT_TOKENS = 2300000000n; // Amount to transfer to destination wallet

async function createToken() {
    console.log("\n=============================================================================");
    console.log("               INITIALIZING FACTORY - SPL TOKEN-2022");
    console.log("=============================================================================");
    console.table([
        { "Concept / Entity": "Payer (Wallet / Authority)", "Public Address (Base58)": payer.publicKey.toBase58() },
        { "Concept / Entity": "Mint (YESHUA Token)", "Public Address (Base58)": mintKeypair.publicKey.toBase58() },
        { "Concept / Entity": "Destination (Wallet / Final Client)", "Public Address (Base58)": DESTINATION_WALLET.toBase58() },
    ]);
    console.log("=============================================================================\n");

    // ============================================================================
    // SPACE AND RENT CALCULATION
    // ============================================================================

    // Define base extensions that this token will use
    // IMPORTANT: Ordered by their offset in the TLV structure (MetadataPointer first)
    const extensions = [
        ExtensionType.MetadataPointer,
    ];

    // Calculate exact byte size required for base extensions
    const mintLen = getMintLen(extensions);

    // Create metadata object
    const metadata: TokenMetadata = {
        updateAuthority: payer.publicKey,
        mint: mintKeypair.publicKey,
        name: TOKEN_NAME,
        symbol: TOKEN_SYMBOL,
        uri: TOKEN_URI,
        additionalMetadata: [],
    };

    // Calculate size required by TokenMetadata extension (TLV data)
    const metadataLen = TYPE_SIZE + LENGTH_SIZE + pack(metadata).length;

    // Total required space is base extensions + metadata size
    const totalSpace = mintLen + metadataLen;

    // Calculate SOL (lamports) required for rent exemption
    const lamports = await connection.getMinimumBalanceForRentExemption(totalSpace);

    // ============================================================================
    // TRANSACTION CONSTRUCTION
    // ============================================================================

    const transaction = new Transaction().add(
        // Instruction 1: Create system account with initial size of base extensions.
        // CRITICAL SOLANA ENGINEERING NOTE:
        // We create the account with 'mintLen' size (containing only MetadataPointer). 
        // If we created the account with 'totalSpace' from the start, 'InitializeMint' 
        // instruction would fail with 'InvalidAccountData' because Solana's TLV parser detects 
        // the extra metadata size as uninitialized data. 
        // Instead, we create the account with 'mintLen' but fund it with the rent 
        // calculated for 'totalSpace'. Then, 'createInitializeMetadataInstruction' 
        // will automatically reallocate (realloc) the account size to 'totalSpace' on-chain, 
        // which works seamlessly because the account already has the required funds in advance.
        SystemProgram.createAccount({
            fromPubkey: payer.publicKey,
            newAccountPubkey: mintKeypair.publicKey,
            space: mintLen,
            lamports: lamports,
            programId: TOKEN_2022_PROGRAM_ID, // CRITICAL: Must be Token-2022
        }),

        // Instruction 2: Initialize Metadata Pointer extension
        // IMPORTANT: This MUST go before initializing the Mint.
        // We point to the Mint account itself as the account holding the metadata.
        createInitializeMetadataPointerInstruction(
            mintKeypair.publicKey,
            payer.publicKey, // Authority that can update metadata pointer
            mintKeypair.publicKey, // Metadata account (itself)
            TOKEN_2022_PROGRAM_ID
        ),

        // Instruction 3: Initialize Mint (The Token itself)
        createInitializeMintInstruction(
            mintKeypair.publicKey,
            DECIMALS,
            payer.publicKey, // Mint Authority (Will be revoked post-mint and transfer)
            payer.publicKey, // Freeze Authority (Will be revoked post-mint and transfer)
            TOKEN_2022_PROGRAM_ID
        ),

        // Instruction 4: Initialize metadata inside the Mint account
        // IMPORTANT: This MUST go after initializing the Mint.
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

    );

    // ============================================================================
    // BLOCKCHAIN SUBMISSION
    // ============================================================================

    try {
        const signature = await sendAndConfirmTransaction(
            connection,
            transaction,
            [payer, mintKeypair], // Both signatures are required
            { commitment: 'confirmed' }
        );

        console.log("Token created successfully!");
        console.log("Transaction signature:", signature);
        console.log("Check your token in Explorer: https://explorer.solana.com/address/" + mintKeypair.publicKey.toBase58() + "?cluster=devnet");

        // ============================================================================
        // MINTING SUPPLY TO PAYER WALLET
        // ============================================================================
        console.log("\n=============================================================================");
        console.log("                 MINTING YESHUA TOKENS");
        console.log("=============================================================================");

        const rawMintAmount = MINT_AMOUNT_TOKENS * 10n ** BigInt(DECIMALS);
        console.log(`Creating/Fetching Associated Token Account (ATA) for Payer...`);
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
        console.log(`Payer ATA created/fetched: ${payerATA.address.toBase58()}`);

        console.log(`Minting ${MINT_AMOUNT_TOKENS.toLocaleString()} YESHUA tokens to your wallet...`);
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
        console.log(`Tokens minted successfully!`);
        console.log(`Mint transaction signature: ${mintTxSig}`);
        console.log(`Verify balance in Explorer: https://explorer.solana.com/address/${payerATA.address.toBase58()}?cluster=devnet`);

        // ============================================================================
        // TEST TRANSFER
        // ============================================================================
        console.log("\n=============================================================================");
        console.log("             SENDING TEST TRANSFER");
        console.log("=============================================================================");

        try {
            const rawTransferAmount = TRANSFER_AMOUNT_TOKENS * 10n ** BigInt(DECIMALS);
            console.log(`Creating/Fetching Associated Token Account (ATA) for destination wallet: ${DESTINATION_WALLET.toBase58()}...`);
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
            console.log(`Destination ATA created/fetched: ${destinationATA.address.toBase58()}`);

            console.log(`Transferring ${TRANSFER_AMOUNT_TOKENS.toLocaleString()} YESHUA tokens...`);
            // Use transferChecked to perform the transfer while validating decimals.
            const transferTxSig = await transferChecked(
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
            console.log(`Transfer executed successfully!`);
            console.log(`Transfer signature: ${transferTxSig}`);
            console.log(`Verify transfer in Explorer: https://explorer.solana.com/tx/${transferTxSig}?cluster=devnet`);

            console.log("\n=============================================================================");
            console.log("             REVOKING AUTHORITIES (MINT AND FREEZE) POST-TRANSFER");
            console.log("=============================================================================");

            console.log("Revoking Mint Authority permanently...");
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
            console.log(`Mint Authority revoked successfully! Signature: ${mintRevokeSig}`);

            console.log("Revoking Freeze Authority permanently...");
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
            console.log(`Freeze Authority revoked successfully! Signature: ${freezeRevokeSig}`);
            console.log("=============================================================================\n");
        } catch (transferError: any) {
            console.error("\n[!] ERROR: Could not complete transfer.");
            console.error("Error details:\n", transferError.message || transferError);
        }
        console.log("=============================================================================\n");
    } catch (error) {
        console.error("Error processing operation:", error);
    }
}

createToken();