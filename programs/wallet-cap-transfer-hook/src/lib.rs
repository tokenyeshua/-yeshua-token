use anchor_lang::prelude::*;
use anchor_spl::token_interface::{Mint, TokenAccount};
use anchor_lang::prelude::pubkey;

declare_id!("8rGqBzgwJGqrbzz5yfDq1civ99mHfYNwdQUntnjAQX83");

pub struct ExemptAccount {
    pub pubkey: Pubkey,
    pub name: &'static str,
    pub description: &'static str,
}

// Límite del 2% del suministro total (2,300,000,000 YESHUA):
// 2,300,000,000 * 0.02 = 46,000,000 YESHUA.
// Con 9 decimales: 46_000_000 * 10^9 = 46_000_000_000_000_000 unidades.
pub const WALLET_CAP: u64 = 46_000_000_000_000_000;

pub const EXEMPT_ACCOUNTS: &[ExemptAccount] = &[
    ExemptAccount {
        pubkey: pubkey!("5SvwGX5zThJNCsU5FMkDrWE8SEUXnXZD2n9wbWVS3EBf"),
        name: "Payer Wallet",
        description: "Wallet temporal que realiza el minteo inicial del Token YESHUA",
    },
    ExemptAccount {
        pubkey: pubkey!("4Uoi3NxSQbp8dFqumxHxgXzJiEXvN5VvGCtUGTNuwAW6"),
        name: "Destination Wallet",
        description: "Boveda PDA o Wallet de la Fundacion/Preventa que recibe el suministro inicial",
    },
    ExemptAccount {
        pubkey: pubkey!("AbhT4eyVK9XCFu72YdG9fm783om3fUFeK5JUVnXksMjd"),
        name: "Destination A Wallet",
        description: "Test wallet",
    },
    ExemptAccount {
        pubkey: pubkey!("FwR6qrqEYXMX4YTdGSDr8JpZvZ8Rs7er6hdzprvaqdpf"),
        name: "Destination B Wallet",
        description: "Test wallet",
    },
    ExemptAccount {
        pubkey: pubkey!("4bZzfBh8J9zAhn4Z5uLKMhYZfYCzXjj7294uuusVwG2Q"),
        name: "Destination C Wallet",
        description: "Test wallet",
    },
];

pub fn lamports_to_ui_amount(amount: u64, decimals: u8) -> f64 {
    amount as f64 / 10_f64.powi(decimals as i32)
}

#[program]
pub mod wallet_cap_transfer_hook {
    use super::*;

    // Instrucción requerida por la interfaz Token-2022 para inicializar 
    // la lista de cuentas adicionales (AccountMeta)
    #[instruction(discriminator = [123, 200, 188, 100, 249, 146, 167, 102])]
    pub fn initialize_extra_account_meta_list(
        ctx: Context<InitializeExtraAccountMetaList>,
    ) -> Result<()> {
        msg!("Payer Key: {}", ctx.accounts.payer.key());
        msg!("Extra Account Meta List Key: {}", ctx.accounts.extra_account_meta_list.key());
        msg!("Mint Key: {}", ctx.accounts.mint.key());
        msg!("System Program Key: {}", ctx.accounts.system_program.key());

        let mint_key = ctx.accounts.mint.key();
        let bump = ctx.bumps.extra_account_meta_list;
        let seeds = &[
            b"extra-account-metas",
            mint_key.as_ref(),
            &[bump],
        ];
        let signer_seeds = &[&seeds[..]];

        let rent = Rent::get()?;
        let lamports = rent.minimum_balance(16);

        // Crear la cuenta PDA físicamente en la blockchain asignándola a nuestro programa
        anchor_lang::solana_program::program::invoke_signed(
            &anchor_lang::solana_program::system_instruction::create_account(
                ctx.accounts.payer.key,
                ctx.accounts.extra_account_meta_list.key,
                lamports,
                16, // 8 bytes (discriminator) + 4 bytes (length) + 4 bytes (count)
                ctx.program_id,
            ),
            &[
                ctx.accounts.payer.to_account_info(),
                ctx.accounts.extra_account_meta_list.to_account_info(),
                ctx.accounts.system_program.to_account_info(),
            ],
            signer_seeds,
        )?;

        // Escribimos el discriminador del hook de ejecucion (8 bytes), length = 4 (u32) y count = 0 (u32) en little-endian
        let mut data = ctx.accounts.extra_account_meta_list.try_borrow_mut_data()?;
        data[..8].copy_from_slice(&[105, 37, 101, 197, 75, 251, 102, 26]);
        data[8..12].copy_from_slice(&4u32.to_le_bytes());
        data[12..16].copy_from_slice(&0u32.to_le_bytes());

        Ok(())
    }

    #[instruction(discriminator = [105, 37, 101, 197, 75, 251, 102, 26])]
    pub fn transfer_hook(ctx: Context<TransferHookContext>, amount: u64) -> Result<()> {
        let destination_owner = ctx.accounts.destination_token.owner;
        
        // 1. Verificar si la wallet destino está exenta
        let is_exempt = EXEMPT_ACCOUNTS.iter().any(|exempt| exempt.pubkey == destination_owner);
        
        if is_exempt {
            msg!("La wallet destino {} esta exenta del Wallet Cap. Omitiendo validacion.", destination_owner);
            return Ok(());
        }

        // 2. Si no está exenta, validar el Wallet Cap (2% = 46,000,000 YESHUA)
        // NOTA DE INGENIERÍA: En Token-2022, la lógica de transferencia de balances (debit/credit)
        // ya se ha ejecutado en los estados de las cuentas cuando se invoca el Transfer Hook. 
        // Por lo tanto, `destination_token.amount` ya incluye el monto transferido (`amount`). 
        // Es directamente el balance posterior a la transferencia.
        let post_transfer_amount = ctx.accounts.destination_token.amount;

        let decimals = ctx.accounts.mint.decimals;
        msg!("Validando Wallet Cap para {}: balance tras la transferencia = {:.2} unidades UI, cantidad a transferir = {:.2} unidades UI", 
            destination_owner, 
            lamports_to_ui_amount(post_transfer_amount, decimals),
            lamports_to_ui_amount(amount, decimals)
        );

        if post_transfer_amount > WALLET_CAP {
            msg!("ERROR: El balance final de {:.2} superaria el limite de wallet del 2% ({:.2} unidades UI) para {}", 
                lamports_to_ui_amount(post_transfer_amount, decimals), 
                lamports_to_ui_amount(WALLET_CAP, decimals), 
                destination_owner
            );
            return err!(WalletError::WalletCapExceeded);
        }

        Ok(())
    }

    pub fn fallback<'info>(
        program_id: &Pubkey,
        accounts: &'info [AccountInfo<'info>],
        data: &[u8],
    ) -> Result<()> {
        let mut data: &[u8] = data;
        let sighash: [u8; 8] = {
            let mut sighash: [u8; 8] = [0; 8];
            sighash.copy_from_slice(&data[..8]);
            data = &data[8..];
            sighash
        };

        // Discriminadores oficiales de la interfaz SPL
        const EXECUTE_IX_TAG: [u8; 8] = [105, 37, 101, 197, 75, 251, 102, 26]; // spl_transfer_hook_interface::execute
        const INIT_META_LIST_IX_TAG: [u8; 8] = [123, 200, 188, 100, 249, 146, 167, 102]; // spl_transfer_hook_interface::initialize_extra_account_meta_list

        match sighash {
            EXECUTE_IX_TAG => {
                __private::__global::transfer_hook(program_id, accounts, data)
            }
            INIT_META_LIST_IX_TAG => {
                __private::__global::initialize_extra_account_meta_list(program_id, accounts, data)
            }
            _ => Err(ProgramError::InvalidInstructionData.into()),
        }
    }
}

#[derive(Accounts)]
pub struct InitializeExtraAccountMetaList<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    /// CHECK: ExtraAccountMetaList Account, requerido por la interfaz
    #[account(
        mut,
        seeds = [b"extra-account-metas", mint.key().as_ref()], 
        bump
    )]
    pub extra_account_meta_list: UncheckedAccount<'info>,
    pub mint: InterfaceAccount<'info, Mint>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct TransferHookContext<'info> {
    #[account(token::mint = mint)]
    pub source_token: InterfaceAccount<'info, TokenAccount>,
    pub mint: InterfaceAccount<'info, Mint>,
    #[account(token::mint = mint)]
    pub destination_token: InterfaceAccount<'info, TokenAccount>,
    /// CHECK: Propietario de la cuenta origen
    pub owner: UncheckedAccount<'info>,
    /// CHECK: MetaList PDA generada en la inicialización
    #[account(
        seeds = [b"extra-account-metas", mint.key().as_ref()], 
        bump
    )]
    pub extra_account_meta_list: UncheckedAccount<'info>,
}

#[error_code]
pub enum WalletError {
    #[msg("El balance de la cuenta destino excedería el límite máximo del 2% del suministro total (Wallet Cap).")]
    WalletCapExceeded,
    #[msg("Desbordamiento numérico en los cálculos del transfer hook.")]
    NumericOverflow,
}