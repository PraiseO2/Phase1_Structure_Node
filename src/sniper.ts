import { Connection, Keypair, PublicKey } from "@solana/web3.js";
import { CONFIG } from "./config";
import { buyToken, findRaydiumPool, SOL_MINT } from "./swap";
import { getTokenBalance } from "./tokens";
import { recordEntry, hasOpenPosition } from "./positions";
import { checkRisk, getPositionSize } from "./risk";
import { applyGembotFilters } from "./strategy";
import { getTokenMarketData } from "./dexscreener";
import { log } from "./logger";

// ─── System addresses that should never be traded ─────────────────────────────
const BLOCKED = new Set([
  "So11111111111111111111111111111111111111112",
  "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v",
  "Es9vMFrzaCERZzT7sLNeVwMJXn4yaZ1VgGUE6oJYchJ",
  "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
  "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
  "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL",
  "11111111111111111111111111111111",
  "ComputeBudget111111111111111111111111111111",
  "SysvarRent111111111111111111111111111111111",
]);

const RAYDIUM_AMM_V4  = new PublicKey("675kPX9MHTjS2zt1qfr1NYHuzeLXfQM9H24wFSUt1Mp8");
const PUMPFUN_PROGRAM = new PublicKey("6EF8rrecthR5Dkzon8Nwu78hRvfCKubJ14M5uBEwF6P");

// ─── Deduplication ────────────────────────────────────────────────────────────
const seenMints = new Set<string>();
const seenSigs  = new Set<string>();

function dedupMint(mint: string): boolean {
  if (seenMints.has(mint)) return false;
  seenMints.add(mint);
  setTimeout(() => seenMints.delete(mint), 600_000);
  return true;
}

function dedupSig(sig: string): boolean {
  if (seenSigs.has(sig)) return false;
  seenSigs.add(sig);
  setTimeout(() => seenSigs.delete(sig), 300_000);
  return true;
}

// ─── Raydium sniper ───────────────────────────────────────────────────────────

function startRaydiumSniper(
  connection: Connection,
  wallet:     Keypair,
  getBalance: () => number
): void {
  log.info("🎯 Raydium AMM v4 sniper active...");

  connection.onLogs(RAYDIUM_AMM_V4, async (info) => {
    if (info.err) return;
    if (!dedupSig(info.signature)) return;

    const isInit = info.logs.some(
      (l) => l.toLowerCase().includes("initialize2") ||
             l.toLowerCase().includes("initialize")
    );
    if (!isInit) return;

    try {
      await handleRaydiumPool(connection, wallet, info.signature, getBalance);
    } catch (err) {
      log.error(`Raydium sniper error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, "confirmed");
}

async function handleRaydiumPool(
  connection: Connection,
  wallet:     Keypair,
  signature:  string,
  getBalance: () => number
): Promise<void> {
  // Brief delay to let the transaction propagate
  await new Promise((r) => setTimeout(r, 500));

  const tx = await Promise.race([
    connection.getParsedTransaction(signature, {
      maxSupportedTransactionVersion: 0,
      commitment: "confirmed",
    }),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 10_000)),
  ]);

  if (!tx?.meta) return;

  // Identify SOL-paired token from post-token balances
  const postBals = tx.meta.postTokenBalances ?? [];
  const mints    = [...new Set(postBals.map((b) => b.mint))];
  const hasSol   = mints.includes(SOL_MINT);
  const tokens   = mints.filter((m) => m !== SOL_MINT && !BLOCKED.has(m));

  if (!hasSol || tokens.length === 0) return;

  const tokenMint = tokens[0];
  if (!dedupMint(tokenMint)) return;

  // Get initial SOL liquidity from wSOL vault balance
  const solVault = postBals.find((b) => b.mint === SOL_MINT);
  const liqSol   = solVault?.uiTokenAmount?.uiAmount ?? 0;

  log.info(`\n🚀 New Raydium pool!`);
  log.info(`   Token:     ${tokenMint}`);
  log.info(`   Liquidity: ${liqSol.toFixed(2)} SOL`);
  log.info(`   TX:        https://solscan.io/tx/${signature}`);

  if (liqSol < CONFIG.MIN_INITIAL_LIQUIDITY_SOL) {
    log.info(`   ⛔ Skipped: ${liqSol.toFixed(2)} SOL < min ${CONFIG.MIN_INITIAL_LIQUIDITY_SOL} SOL`);
    return;
  }

  // Look up the Raydium pool ID for this token
  let poolId: string | null = null;
  try {
    poolId = await findRaydiumPool(connection, tokenMint);
  } catch (err) {
    log.warn(`   Pool lookup failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (!poolId) {
    log.warn(`   ⛔ Pool not found for ${tokenMint.slice(0, 8)}...`);
    return;
  }

  log.info(`   Pool: ${poolId}`);
  await executeEntry(connection, wallet, tokenMint, getBalance(), poolId, false);
}

// ─── Pump.fun sniper ──────────────────────────────────────────────────────────

function startPumpFunSniper(
  connection: Connection,
  wallet:     Keypair,
  getBalance: () => number
): void {
  log.info("🎯 Pump.fun sniper active...");

  connection.onLogs(PUMPFUN_PROGRAM, async (info) => {
    if (info.err) return;
    if (!dedupSig(info.signature)) return;

    const isCreate = info.logs.some((l) => l.includes("Instruction: Create"));
    if (!isCreate) return;

    try {
      await handlePumpFunCreate(connection, wallet, info.signature, getBalance);
    } catch (err) {
      log.error(`Pump.fun sniper error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, "confirmed");
}

async function handlePumpFunCreate(
  connection: Connection,
  wallet:     Keypair,
  signature:  string,
  getBalance: () => number
): Promise<void> {
  await new Promise((r) => setTimeout(r, 500));

  const tx = await Promise.race([
    connection.getParsedTransaction(signature, {
      maxSupportedTransactionVersion: 0,
      commitment: "confirmed",
    }),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 10_000)),
  ]);

  if (!tx?.meta) return;

  // Find the new mint: in postTokenBalances but not preTokenBalances
  const preMints  = new Set((tx.meta.preTokenBalances ?? []).map((b) => b.mint));
  const newMints  = (tx.meta.postTokenBalances ?? [])
    .map((b) => b.mint)
    .filter((m) => !preMints.has(m) && m !== SOL_MINT && !BLOCKED.has(m));

  if (!newMints.length) return;

  const tokenMint = newMints[0];
  if (!dedupMint(tokenMint)) return;

  log.info(`\n🚀 New Pump.fun token!`);
  log.info(`   Token: ${tokenMint}`);
  log.info(`   TX:    https://solscan.io/tx/${signature}`);

  // Pump.fun: poolId = undefined
  await executeEntry(connection, wallet, tokenMint, getBalance(), undefined, true);
}

// ─── Shared entry logic ───────────────────────────────────────────────────────

async function executeEntry(
  connection:      Connection,
  wallet:          Keypair,
  tokenMint:       string,
  walletBalanceSol: number,
  poolId:          string | undefined,
  isPumpFun:       boolean
): Promise<void> {
  if (BLOCKED.has(tokenMint)) {
    log.warn(`   ⛔ Blocked system address: ${tokenMint.slice(0, 8)}...`);
    return;
  }

  if (hasOpenPosition(tokenMint)) {
    log.info(`   ⏭  Already open: ${tokenMint.slice(0, 8)}...`);
    return;
  }

  const risk = checkRisk(walletBalanceSol);
  if (!risk.allowed) {
    log.warn(`   ⛔ Risk: ${risk.reason}`);
    return;
  }

  if (CONFIG.APPLY_STRATEGY_FILTERS) {
    log.info("   🔍 Running Gembot filters...");
    const filter = await applyGembotFilters(tokenMint);
    if (!filter.passed) {
      log.info(`   ⛔ Filter: ${filter.reason}`);
      return;
    }
    log.info(`   ✅ ${filter.reason}`);
  }

  const positionSol = getPositionSize(walletBalanceSol);
  const firstBuy    = CONFIG.SPLIT_ENTRY ? positionSol * 0.5 : positionSol;

  log.info(`   💰 Entering ${firstBuy.toFixed(4)} SOL...`);

  try {
    await buyToken(connection, wallet, tokenMint, firstBuy, poolId);

    const tokenAmount = await getTokenBalance(connection, wallet.publicKey, tokenMint);
    const market      = await getTokenMarketData(tokenMint).catch(() => null);
    const priceSol    = market?.priceNative ?? 0;
    const priceUsd    = market?.priceUsd    ?? 0;

    recordEntry(tokenMint, priceSol, priceUsd, firstBuy, tokenAmount, poolId, isPumpFun);
    log.info(`   📊 Position opened | tokens received: ${tokenAmount}`);

    if (CONFIG.SPLIT_ENTRY) {
      log.info(`   ⏳ Watching for ${CONFIG.DIP_ENTRY_PERCENT}% dip for 2nd entry...`);
    }
  } catch (err) {
    log.error(`   ❌ Buy failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

// ─── Public ───────────────────────────────────────────────────────────────────

export function startSniper(
  connection: Connection,
  wallet:     Keypair,
  getBalance: () => number
): void {
  startRaydiumSniper(connection, wallet, getBalance);
  startPumpFunSniper(connection, wallet, getBalance);
}
