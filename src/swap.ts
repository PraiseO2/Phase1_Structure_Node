/**
 * swap.ts — Direct on-chain swap engine
 *
 * Supports Raydium AMM v4 and Pump.fun bonding curve.
 * Zero external HTTP calls. Only your Helius RPC is used.
 *
 * Raydium AMM v4 pool account layout (752 bytes, no Anchor discriminator):
 *   coinVault     @ 336  (32 bytes)
 *   pcVault       @ 368
 *   coinMint      @ 400
 *   pcMint        @ 432
 *   lpMint        @ 464
 *   openOrders    @ 496
 *   market        @ 528
 *   marketProgram @ 560
 *   targetOrders  @ 592
 *
 * OpenBook/Serum market layout:
 *   vaultSignerNonce @ 45  (u64)
 *   baseVault        @ 117 (32 bytes)
 *   quoteVault       @ 165
 *   eventQueue       @ 253
 *   bids             @ 285
 *   asks             @ 317
 */

import {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
  SystemProgram,
  ComputeBudgetProgram,
  LAMPORTS_PER_SOL,
  sendAndConfirmTransaction,
} from "@solana/web3.js";
import {
  getAssociatedTokenAddressSync,
  createAssociatedTokenAccountInstruction,
  getAccount,
  TOKEN_PROGRAM_ID,
  NATIVE_MINT,
  createSyncNativeInstruction,
  createCloseAccountInstruction,
} from "@solana/spl-token";
import { CONFIG } from "./config";
import { log } from "./logger";

// ─── Program IDs ──────────────────────────────────────────────────────────────

export const SOL_MINT         = "So11111111111111111111111111111111111111112";
const RAYDIUM_AMM_V4          = new PublicKey("675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8");
const RAYDIUM_AMM_AUTHORITY   = new PublicKey("5Q544fKrFoe6tsEbD7S8EmxGTJYAKtTVhAW5Q5pge4j1");
const PUMPFUN_PROGRAM         = new PublicKey("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");
// Fee recipient is read from the pump.fun global account at runtime (offset 41)
// This avoids hardcoding an address that can change
let PUMPFUN_FEE_RECIPIENT: PublicKey | null = null;

async function getPumpFunFeeRecipient(connection: Connection): Promise<PublicKey> {
  if (PUMPFUN_FEE_RECIPIENT) return PUMPFUN_FEE_RECIPIENT;
  const [globalPDA] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    PUMPFUN_PROGRAM
  );
  const info = await connection.getAccountInfo(globalPDA, "confirmed");
  if (!info) throw new Error("Pump.fun global account not found");
  // Layout: 8 (discriminator) + 1 (initialized) + 32 (authority) = 41 → fee_recipient
  PUMPFUN_FEE_RECIPIENT = new PublicKey(Buffer.from(info.data).subarray(41, 73));
  return PUMPFUN_FEE_RECIPIENT;
}
const ASSOC_TOKEN_PROGRAM     = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const RENT_SYSVAR             = new PublicKey("SysvarRent111111111111111111111111111111111");

// ─── Raydium pool state ───────────────────────────────────────────────────────

interface RaydiumPool {
  coinVault:     PublicKey;
  pcVault:       PublicKey;
  coinMint:      PublicKey;
  pcMint:        PublicKey;
  openOrders:    PublicKey;
  market:        PublicKey;
  marketProgram: PublicKey;
  targetOrders:  PublicKey;
}

async function readRaydiumPool(
  connection: Connection,
  poolId: PublicKey
): Promise<RaydiumPool> {
  const info = await connection.getAccountInfo(poolId, "confirmed");
  if (!info || info.data.length < 624)
    throw new Error(`Raydium pool not found or too small: ${poolId.toBase58()}`);

  const d = Buffer.from(info.data);
  const pk = (o: number) => new PublicKey(d.subarray(o, o + 32));

  return {
    coinVault:     pk(336),
    pcVault:       pk(368),
    coinMint:      pk(400),
    pcMint:        pk(432),
    openOrders:    pk(496),
    market:        pk(528),
    marketProgram: pk(560),
    targetOrders:  pk(592),
  };
}

// ─── OpenBook/Serum market state ──────────────────────────────────────────────

interface SerumMarket {
  vaultSignerNonce: bigint;
  baseVault:        PublicKey;
  quoteVault:       PublicKey;
  eventQueue:       PublicKey;
  bids:             PublicKey;
  asks:             PublicKey;
}

async function readSerumMarket(
  connection: Connection,
  marketId: PublicKey
): Promise<SerumMarket> {
  const info = await connection.getAccountInfo(marketId, "confirmed");
  if (!info || info.data.length < 349)
    throw new Error(`Serum market not found: ${marketId.toBase58()}`);

  const d = Buffer.from(info.data);
  const pk = (o: number) => new PublicKey(d.subarray(o, o + 32));

  return {
    vaultSignerNonce: d.readBigUInt64LE(45),
    baseVault:        pk(117),
    quoteVault:       pk(165),
    eventQueue:       pk(253),
    bids:             pk(285),
    asks:             pk(317),
  };
}

// ─── Find Raydium pool for a token mint ──────────────────────────────────────

const poolCache = new Map<string, string>();

export async function findRaydiumPool(
  connection: Connection,
  tokenMint: string
): Promise<string | null> {
  if (poolCache.has(tokenMint)) return poolCache.get(tokenMint)!;

  // Search for pool where coinMint = tokenMint (offset 400)
  // then where pcMint = tokenMint (offset 432)
  for (const offset of [400, 432]) {
    try {
      const accounts = await connection.getProgramAccounts(RAYDIUM_AMM_V4, {
        commitment: "confirmed",
        filters: [
          { dataSize: 752 },
          { memcmp: { offset, bytes: tokenMint } },
        ],
      });
      if (accounts.length > 0) {
        const id = accounts[0].pubkey.toBase58();
        poolCache.set(tokenMint, id);
        return id;
      }
    } catch {
      // continue
    }
  }
  return null;
}

// ─── Estimate swap output (constant product AMM) ──────────────────────────────

async function estimateSwapOutput(
  connection: Connection,
  pool: RaydiumPool,
  buying: boolean,   // true = SOL→token, false = token→SOL
  amountIn: bigint
): Promise<bigint> {
  try {
    const coinInfo = await getAccount(connection, pool.coinVault, "confirmed");
    const pcInfo   = await getAccount(connection, pool.pcVault,   "confirmed");
    if (coinInfo.amount === 0n || pcInfo.amount === 0n) return 1n;

    const isSOLinPc = pool.pcMint.equals(NATIVE_MINT);
    const solReserve   = isSOLinPc ? pcInfo.amount   : coinInfo.amount;
    const tokenReserve = isSOLinPc ? coinInfo.amount : pcInfo.amount;

    // out = reserve_out * in / (reserve_in + in)
    const expected = buying
      ? (tokenReserve * amountIn) / (solReserve   + amountIn)
      : (solReserve   * amountIn) / (tokenReserve + amountIn);

    return expected;
  } catch {
    return 1n; // fall back — accept any output
  }
}

// ─── wSOL helpers ─────────────────────────────────────────────────────────────

async function ensureWSOLAccount(
  connection: Connection,
  wallet: Keypair,
  lamports: number,
  tx: Transaction
): Promise<PublicKey> {
  const wsolATA = getAssociatedTokenAddressSync(NATIVE_MINT, wallet.publicKey);
  try {
    await getAccount(connection, wsolATA, "confirmed");
  } catch {
    tx.add(createAssociatedTokenAccountInstruction(
      wallet.publicKey, wsolATA, wallet.publicKey, NATIVE_MINT
    ));
  }
  tx.add(SystemProgram.transfer({
    fromPubkey: wallet.publicKey,
    toPubkey:   wsolATA,
    lamports,
  }));
  tx.add(createSyncNativeInstruction(wsolATA));
  return wsolATA;
}

// ─── Raydium swap instruction (SwapBaseIn = 9) ────────────────────────────────

function buildRaydiumSwapIx(
  poolId:        PublicKey,
  pool:          RaydiumPool,
  market:        SerumMarket,
  vaultSigner:   PublicKey,
  userSource:    PublicKey,
  userDest:      PublicKey,
  userOwner:     PublicKey,
  amountIn:      bigint,
  minAmountOut:  bigint
): TransactionInstruction {
  const data = Buffer.alloc(17);
  data.writeUInt8(9, 0);                      // SwapBaseIn
  data.writeBigUInt64LE(amountIn,     1);
  data.writeBigUInt64LE(minAmountOut, 9);

  return new TransactionInstruction({
    programId: RAYDIUM_AMM_V4,
    data,
    keys: [
      { pubkey: TOKEN_PROGRAM_ID,      isSigner: false, isWritable: false },
      { pubkey: poolId,                isSigner: false, isWritable: true  },
      { pubkey: RAYDIUM_AMM_AUTHORITY, isSigner: false, isWritable: false },
      { pubkey: pool.openOrders,       isSigner: false, isWritable: true  },
      { pubkey: pool.targetOrders,     isSigner: false, isWritable: true  },
      { pubkey: pool.coinVault,        isSigner: false, isWritable: true  },
      { pubkey: pool.pcVault,          isSigner: false, isWritable: true  },
      { pubkey: pool.marketProgram,    isSigner: false, isWritable: false },
      { pubkey: pool.market,           isSigner: false, isWritable: true  },
      { pubkey: market.bids,           isSigner: false, isWritable: true  },
      { pubkey: market.asks,           isSigner: false, isWritable: true  },
      { pubkey: market.eventQueue,     isSigner: false, isWritable: true  },
      { pubkey: market.baseVault,      isSigner: false, isWritable: true  },
      { pubkey: market.quoteVault,     isSigner: false, isWritable: true  },
      { pubkey: vaultSigner,           isSigner: false, isWritable: false },
      { pubkey: userSource,            isSigner: false, isWritable: true  },
      { pubkey: userDest,              isSigner: false, isWritable: true  },
      { pubkey: userOwner,             isSigner: true,  isWritable: false },
    ],
  });
}

// ─── Raydium buy (SOL → token) ────────────────────────────────────────────────

async function raydiumBuy(
  connection: Connection,
  wallet:     Keypair,
  poolIdStr:  string,
  tokenMint:  PublicKey,
  lamports:   number,
  attempt:    number
): Promise<string> {
  const poolId = new PublicKey(poolIdStr);
  const pool   = await readRaydiumPool(connection, poolId);
  const mkt    = await readSerumMarket(connection, pool.market);

  // Derive vault signer (on-curve PDA with stored nonce)
  const nonceBuf = Buffer.allocUnsafe(8);
  nonceBuf.writeBigUInt64LE(mkt.vaultSignerNonce);
  const vaultSigner = PublicKey.createProgramAddressSync(
    [pool.market.toBuffer(), nonceBuf],
    pool.marketProgram
  );

  const userTokenATA = getAssociatedTokenAddressSync(tokenMint, wallet.publicKey);

  const tx = new Transaction();
  tx.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: CONFIG.PRIORITY_FEE_LAMPORTS }));
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }));

  const wsolATA = await ensureWSOLAccount(connection, wallet, lamports, tx);

  try { await getAccount(connection, userTokenATA, "confirmed"); }
  catch {
    tx.add(createAssociatedTokenAccountInstruction(
      wallet.publicKey, userTokenATA, wallet.publicKey, tokenMint
    ));
  }

  const amountIn = BigInt(lamports);
  const rawOut   = await estimateSwapOutput(connection, pool, true, amountIn);
  // Apply slippage once, adding extra tolerance per retry
  const extraBps = BigInt((attempt - 1) * 200);
  const minOut   = rawOut * (10000n - BigInt(CONFIG.SLIPPAGE_BPS) - extraBps) / 10000n;
  const safeMin  = minOut < 1n ? 1n : minOut;

  tx.add(buildRaydiumSwapIx(
    poolId, pool, mkt, vaultSigner,
    wsolATA, userTokenATA,
    wallet.publicKey,
    amountIn, safeMin
  ));

  // Close wSOL ATA to unwrap any leftover SOL back to wallet
  tx.add(createCloseAccountInstruction(wsolATA, wallet.publicKey, wallet.publicKey));

  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash  = blockhash;
  tx.lastValidBlockHeight = lastValidBlockHeight;
  tx.feePayer = wallet.publicKey;

  return sendAndConfirmTransaction(connection, tx, [wallet], {
    skipPreflight:   false,
    commitment:      "confirmed",
  });
}

// ─── Raydium sell (token → SOL) ───────────────────────────────────────────────

async function raydiumSell(
  connection:  Connection,
  wallet:      Keypair,
  poolIdStr:   string,
  tokenMint:   PublicKey,
  tokenAmount: bigint,
  attempt:     number
): Promise<string> {
  const poolId = new PublicKey(poolIdStr);
  const pool   = await readRaydiumPool(connection, poolId);
  const mkt    = await readSerumMarket(connection, pool.market);

  const nonceBuf = Buffer.allocUnsafe(8);
  nonceBuf.writeBigUInt64LE(mkt.vaultSignerNonce);
  const vaultSigner = PublicKey.createProgramAddressSync(
    [pool.market.toBuffer(), nonceBuf],
    pool.marketProgram
  );

  const userTokenATA = getAssociatedTokenAddressSync(tokenMint, wallet.publicKey);
  const wsolATA      = getAssociatedTokenAddressSync(NATIVE_MINT, wallet.publicKey);

  const tx = new Transaction();
  tx.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: CONFIG.PRIORITY_FEE_LAMPORTS }));
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }));

  try { await getAccount(connection, wsolATA, "confirmed"); }
  catch {
    tx.add(createAssociatedTokenAccountInstruction(
      wallet.publicKey, wsolATA, wallet.publicKey, NATIVE_MINT
    ));
  }

  const rawOut  = await estimateSwapOutput(connection, pool, false, tokenAmount);
  const extraBps = BigInt((attempt - 1) * 200);
  const minOut  = rawOut * (10000n - BigInt(CONFIG.SLIPPAGE_BPS) - extraBps) / 10000n;
  const safeMin = minOut < 1n ? 1n : minOut;

  tx.add(buildRaydiumSwapIx(
    poolId, pool, mkt, vaultSigner,
    userTokenATA, wsolATA,
    wallet.publicKey,
    tokenAmount, safeMin
  ));

  tx.add(createCloseAccountInstruction(wsolATA, wallet.publicKey, wallet.publicKey));

  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash  = blockhash;
  tx.lastValidBlockHeight = lastValidBlockHeight;
  tx.feePayer = wallet.publicKey;

  return sendAndConfirmTransaction(connection, tx, [wallet], {
    skipPreflight: false,
    commitment:    "confirmed",
  });
}

// ─── Pump.fun bonding curve state ─────────────────────────────────────────────
// Anchor account (8-byte discriminator + fields):
//   virtualTokenReserves  @ 8  (u64)
//   virtualSolReserves    @ 16 (u64)
//   realTokenReserves     @ 24 (u64)
//   realSolReserves       @ 32 (u64)
//   tokenTotalSupply      @ 40 (u64)
//   complete              @ 48 (bool)

// buy  discriminator: sha256("global:buy")[0:8]
// sell discriminator: sha256("global:sell")[0:8]
const PUMPFUN_BUY_DISC  = Buffer.from([102,   6,  61,  18,   1, 218, 235, 234]);
const PUMPFUN_SELL_DISC = Buffer.from([ 51, 230, 133, 164,   1, 127, 131, 173]);

interface BondingCurve {
  virtualTokenReserves: bigint;
  virtualSolReserves:   bigint;
  complete:             boolean;
}

async function readBondingCurve(
  connection: Connection,
  pda: PublicKey
): Promise<BondingCurve> {
  const info = await connection.getAccountInfo(pda, "confirmed");
  if (!info) throw new Error(`Bonding curve not found: ${pda.toBase58()}`);
  const d = Buffer.from(info.data);
  return {
    virtualTokenReserves: d.readBigUInt64LE(8),
    virtualSolReserves:   d.readBigUInt64LE(16),
    complete:             d[48] !== 0,
  };
}

function getPumpFunPDAs(tokenMint: PublicKey): {
  bondingCurve:           PublicKey;
  associatedBondingCurve: PublicKey;
  global:                 PublicKey;
  eventAuthority:         PublicKey;
} {
  const [bondingCurve] = PublicKey.findProgramAddressSync(
    [Buffer.from("bonding-curve"), tokenMint.toBuffer()],
    PUMPFUN_PROGRAM
  );
  const [global] = PublicKey.findProgramAddressSync(
    [Buffer.from("global")],
    PUMPFUN_PROGRAM
  );
  const [eventAuthority] = PublicKey.findProgramAddressSync(
    [Buffer.from("__event_authority")],
    PUMPFUN_PROGRAM
  );
  // allowOwnerOffCurve = true because bondingCurve is a PDA
  const associatedBondingCurve = getAssociatedTokenAddressSync(
    tokenMint, bondingCurve, true
  );
  return { bondingCurve, associatedBondingCurve, global, eventAuthority };
}

// ─── Pump.fun buy ─────────────────────────────────────────────────────────────

async function pumpfunBuy(
  connection: Connection,
  wallet:     Keypair,
  tokenMint:  PublicKey,
  lamports:   number,
  attempt:    number
): Promise<string> {
  const pdas        = getPumpFunPDAs(tokenMint);
  const curve       = await readBondingCurve(connection, pdas.bondingCurve);
  const feeRecipient = await getPumpFunFeeRecipient(connection);

  if (curve.complete) {
    throw new Error(
      "Bonding curve complete — token graduated to Raydium. Use raydiumBuy instead."
    );
  }

  const solIn = BigInt(lamports);
  // out = virtualTokenReserves * solIn / (virtualSolReserves + solIn)
  const tokensOut = (curve.virtualTokenReserves * solIn) / (curve.virtualSolReserves + solIn);

  const extraBps  = BigInt((attempt - 1) * 200);
  const bps       = BigInt(CONFIG.SLIPPAGE_BPS) + extraBps;
  const minTokens = tokensOut  * (10000n - bps) / 10000n;
  const maxSol    = solIn      * (10000n + bps) / 10000n;
  const safeMin   = minTokens < 1n ? 1n : minTokens;

  const userTokenATA = getAssociatedTokenAddressSync(tokenMint, wallet.publicKey);

  const tx = new Transaction();
  tx.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: CONFIG.PRIORITY_FEE_LAMPORTS }));
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }));

  try { await getAccount(connection, userTokenATA, "confirmed"); }
  catch {
    tx.add(createAssociatedTokenAccountInstruction(
      wallet.publicKey, userTokenATA, wallet.publicKey, tokenMint
    ));
  }

  const data = Buffer.alloc(24);
  PUMPFUN_BUY_DISC.copy(data, 0);
  data.writeBigUInt64LE(safeMin, 8);   // min tokens to receive
  data.writeBigUInt64LE(maxSol,  16);  // max SOL to spend

  tx.add(new TransactionInstruction({
    programId: PUMPFUN_PROGRAM,
    data,
    keys: [
      { pubkey: pdas.global,                  isSigner: false, isWritable: false },
      { pubkey: feeRecipient,                 isSigner: false, isWritable: true  },
      { pubkey: tokenMint,                     isSigner: false, isWritable: false },
      { pubkey: pdas.bondingCurve,             isSigner: false, isWritable: true  },
      { pubkey: pdas.associatedBondingCurve,   isSigner: false, isWritable: true  },
      { pubkey: userTokenATA,                  isSigner: false, isWritable: true  },
      { pubkey: wallet.publicKey,              isSigner: true,  isWritable: true  },
      { pubkey: SystemProgram.programId,       isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID,              isSigner: false, isWritable: false },
      { pubkey: RENT_SYSVAR,                   isSigner: false, isWritable: false },
      { pubkey: pdas.eventAuthority,           isSigner: false, isWritable: false },
      { pubkey: PUMPFUN_PROGRAM,               isSigner: false, isWritable: false },
    ],
  }));

  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash      = blockhash;
  tx.lastValidBlockHeight = lastValidBlockHeight;
  tx.feePayer = wallet.publicKey;

  return sendAndConfirmTransaction(connection, tx, [wallet], {
    skipPreflight: false,
    commitment:    "confirmed",
  });
}

// ─── Pump.fun sell ────────────────────────────────────────────────────────────

async function pumpfunSell(
  connection:  Connection,
  wallet:      Keypair,
  tokenMint:   PublicKey,
  tokenAmount: bigint,
  attempt:     number
): Promise<string> {
  const pdas        = getPumpFunPDAs(tokenMint);
  const curve       = await readBondingCurve(connection, pdas.bondingCurve);
  const feeRecipient = await getPumpFunFeeRecipient(connection);

  // sol_out = virtualSolReserves * tokenAmount / (virtualTokenReserves + tokenAmount)
  const solOut = (curve.virtualSolReserves * tokenAmount) / (curve.virtualTokenReserves + tokenAmount);

  const extraBps = BigInt((attempt - 1) * 200);
  const bps      = BigInt(CONFIG.SLIPPAGE_BPS) + extraBps;
  const minSol   = solOut * (10000n - bps) / 10000n;
  const safeMin  = minSol < 1n ? 1n : minSol;

  const userTokenATA = getAssociatedTokenAddressSync(tokenMint, wallet.publicKey);

  const tx = new Transaction();
  tx.add(ComputeBudgetProgram.setComputeUnitPrice({ microLamports: CONFIG.PRIORITY_FEE_LAMPORTS }));
  tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 200_000 }));

  const data = Buffer.alloc(24);
  PUMPFUN_SELL_DISC.copy(data, 0);
  data.writeBigUInt64LE(tokenAmount, 8);  // tokens to sell
  data.writeBigUInt64LE(safeMin,     16); // min SOL to receive

  tx.add(new TransactionInstruction({
    programId: PUMPFUN_PROGRAM,
    data,
    keys: [
      { pubkey: pdas.global,                  isSigner: false, isWritable: false },
      { pubkey: feeRecipient,                 isSigner: false, isWritable: true  },
      { pubkey: tokenMint,                     isSigner: false, isWritable: false },
      { pubkey: pdas.bondingCurve,             isSigner: false, isWritable: true  },
      { pubkey: pdas.associatedBondingCurve,   isSigner: false, isWritable: true  },
      { pubkey: userTokenATA,                  isSigner: false, isWritable: true  },
      { pubkey: wallet.publicKey,              isSigner: true,  isWritable: true  },
      { pubkey: SystemProgram.programId,       isSigner: false, isWritable: false },
      { pubkey: ASSOC_TOKEN_PROGRAM,           isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM_ID,              isSigner: false, isWritable: false },
      { pubkey: pdas.eventAuthority,           isSigner: false, isWritable: false },
      { pubkey: PUMPFUN_PROGRAM,               isSigner: false, isWritable: false },
    ],
  }));

  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  tx.recentBlockhash      = blockhash;
  tx.lastValidBlockHeight = lastValidBlockHeight;
  tx.feePayer = wallet.publicKey;

  return sendAndConfirmTransaction(connection, tx, [wallet], {
    skipPreflight: false,
    commitment:    "confirmed",
  });
}

// ─── Public API ───────────────────────────────────────────────────────────────

/**
 * Buy a token with SOL.
 * - poolId: Raydium AMM v4 pool address → use Raydium
 * - poolId undefined → use Pump.fun bonding curve
 */
export async function buyToken(
  connection: Connection,
  wallet:     Keypair,
  tokenMint:  string,
  solAmount:  number,
  poolId?:    string
): Promise<string> {
  const lamports = Math.floor(solAmount * LAMPORTS_PER_SOL);
  const mint     = new PublicKey(tokenMint);
  const maxTries = 3;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxTries; attempt++) {
    try {
      log.trade(`BUY ${tokenMint.slice(0, 8)}... | ${solAmount} SOL | attempt ${attempt}`);

      const sig = poolId
        ? await raydiumBuy(connection, wallet, poolId, mint, lamports, attempt)
        : await pumpfunBuy(connection, wallet, mint, lamports, attempt);

      log.trade(`BUY OK ${tokenMint.slice(0, 8)}... | https://solscan.io/tx/${sig}`);
      console.log(`  ✅ Buy confirmed: https://solscan.io/tx/${sig}`);
      return sig;
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt < maxTries) {
        log.warn(`Buy attempt ${attempt} failed: ${msg.slice(0, 120)} — retrying in ${attempt * 1500}ms`);
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      } else {
        log.error(`Buy failed after ${maxTries} attempts: ${msg}`);
      }
    }
  }

  throw lastErr;
}

/**
 * Sell tokens.
 * - poolId: Raydium AMM v4 pool address → use Raydium
 * - poolId undefined → use Pump.fun bonding curve
 */
export async function sellToken(
  connection:     Connection,
  wallet:         Keypair,
  tokenMint:      string,
  tokenAmountRaw: bigint,
  percentToSell = 100,
  poolId?:        string
): Promise<string> {
  const amount = (tokenAmountRaw * BigInt(Math.floor(percentToSell))) / 100n;
  if (amount <= 0n) throw new Error("Sell amount is zero");

  const mint    = new PublicKey(tokenMint);
  const maxTries = 3;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxTries; attempt++) {
    try {
      log.trade(`SELL ${percentToSell}% of ${tokenMint.slice(0, 8)}... | attempt ${attempt}`);

      const sig = poolId
        ? await raydiumSell(connection, wallet, poolId, mint, amount, attempt)
        : await pumpfunSell(connection, wallet, mint, amount, attempt);

      log.trade(`SELL OK ${tokenMint.slice(0, 8)}... | https://solscan.io/tx/${sig}`);
      console.log(`  ✅ Sell confirmed: https://solscan.io/tx/${sig}`);
      return sig;
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (attempt < maxTries) {
        log.warn(`Sell attempt ${attempt} failed: ${msg.slice(0, 120)} — retrying in ${attempt * 1500}ms`);
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      } else {
        log.error(`Sell failed after ${maxTries} attempts: ${msg}`);
      }
    }
  }

  throw lastErr;
}
