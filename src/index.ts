import { connection } from "./rpc";
import { loadWallet } from "./wallet";
import { startSniper } from "./sniper";
import { startMonitor } from "./monitor";
import { CONFIG } from "./config";
import { log } from "./logger";

async function main(): Promise<void> {
  console.log("╔══════════════════════════════════════╗");
  console.log("║       solana-botz  v1.0.0            ║");
  console.log("║   Direct On-Chain Swap Engine        ║");
  console.log("╚══════════════════════════════════════╝\n");

  // ── Wallet ────────────────────────────────────────────────────────────────
  const wallet = loadWallet();
  log.info(`Wallet: ${wallet.publicKey.toBase58()}`);

  // ── Balance ───────────────────────────────────────────────────────────────
  let balanceSol = (await connection.getBalance(wallet.publicKey)) / 1e9;
  log.info(`Balance: ${balanceSol.toFixed(4)} SOL\n`);

  if (balanceSol < CONFIG.BUY_AMOUNT_SOL * 1.1) {
    throw new Error(
      `Insufficient balance: ${balanceSol.toFixed(4)} SOL — ` +
      `need at least ${(CONFIG.BUY_AMOUNT_SOL * 1.1).toFixed(4)} SOL`
    );
  }

  // ── Print config ──────────────────────────────────────────────────────────
  console.log("Config:");
  console.log(`  Buy amount:       ${CONFIG.BUY_AMOUNT_SOL} SOL`);
  console.log(`  Slippage:         ${CONFIG.SLIPPAGE_BPS / 100}%`);
  console.log(`  Priority fee:     ${CONFIG.PRIORITY_FEE_LAMPORTS} lamports`);
  console.log(`  Min liquidity:    ${CONFIG.MIN_INITIAL_LIQUIDITY_SOL} SOL`);
  console.log(`  Strategy filters: ${CONFIG.APPLY_STRATEGY_FILTERS ? "ON" : "OFF"}`);
  console.log(`  Split entry:      ${CONFIG.SPLIT_ENTRY ? `ON (${CONFIG.DIP_ENTRY_PERCENT}% dip)` : "OFF"}`);
  console.log(`  Take profit:      +${CONFIG.TAKE_PROFIT_PERCENT}%`);
  console.log(`  Stop loss:        -${CONFIG.STOP_LOSS_PERCENT}%`);
  console.log(`  Trailing stop:    -${CONFIG.TRAILING_STOP_PERCENT}% from peak`);
  console.log(`  Moonbag:          ${CONFIG.MOONBAG_PERCENT}%`);
  console.log(`  Max position:     ${CONFIG.MAX_POSITION_PERCENT}% of wallet`);
  console.log(`  Daily loss limit: ${CONFIG.DAILY_LOSS_LIMIT_SOL} SOL\n`);

  // ── Refresh balance every 30s ─────────────────────────────────────────────
  setInterval(async () => {
    try {
      balanceSol = (await connection.getBalance(wallet.publicKey)) / 1e9;
    } catch { /* ignore transient errors */ }
  }, 30_000);

  // ── Start modules ─────────────────────────────────────────────────────────
  startSniper(connection, wallet, () => balanceSol);
  startMonitor(connection, wallet, () => balanceSol);

  log.info("🤖 Bot is live. Ctrl+C to stop.\n");

  // ── Graceful shutdown ─────────────────────────────────────────────────────
  process.on("SIGINT", () => {
    log.info("🛑 Bot stopped.");
    process.exit(0);
  });
  process.on("uncaughtException",  (err) => log.error(`Uncaught: ${err.message}`));
  process.on("unhandledRejection", (r)   => log.error(`Unhandled: ${String(r)}`));
}

main().catch((err) => {
  console.error("Fatal startup error:", err instanceof Error ? err.message : err);
  process.exit(1);
});
