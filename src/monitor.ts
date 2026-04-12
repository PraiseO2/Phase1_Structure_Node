import { Connection, Keypair } from "@solana/web3.js";
import { CONFIG } from "./config";
import {
  getAllOpenPositions,
  updateHighestPrice,
  updateTokenAmount,
  closePosition,
  recordEntry,
} from "./positions";
import {
  shouldTakeProfit,
  shouldStopLoss,
  shouldTrailingStop,
  shouldDipEntry,
  getPositionSize,
  checkRisk,
} from "./risk";
import { getTokenMarketData } from "./dexscreener";
import { sellToken, buyToken } from "./swap";
import { getTokenBalance } from "./tokens";
import { log } from "./logger";

const POLL_MS = 5_000;

export function startMonitor(
  connection: Connection,
  wallet:     Keypair,
  getBalance: () => number
): void {
  log.info("📊 Position monitor active (every 5s)...");
  setInterval(() => monitorAll(connection, wallet, getBalance).catch(() => {}), POLL_MS);
}

async function monitorAll(
  connection: Connection,
  wallet:     Keypair,
  getBalance: () => number
): Promise<void> {
  const positions = getAllOpenPositions();
  if (!positions.length) return;

  for (const pos of positions) {
    try {
      const data = await getTokenMarketData(pos.tokenMint);
      if (!data || data.priceNative === 0) continue;

      const price = data.priceNative;
      updateHighestPrice(pos.tokenMint, price);

      const pct  = pos.entryPriceSol > 0
        ? ((price - pos.entryPriceSol) / pos.entryPriceSol) * 100
        : 0;
      const sign = pct >= 0 ? "+" : "";
      console.log(
        `📍 ${pos.tokenMint.slice(0, 8)}... | ${price.toFixed(8)} SOL | ${sign}${pct.toFixed(1)}%`
      );

      // ── Take profit ──────────────────────────────────────────────────────
      if (shouldTakeProfit(pos.entryPriceSol, price)) {
        log.trade(`🎯 TAKE PROFIT at ${sign}${pct.toFixed(1)}% | ${pos.tokenMint.slice(0,8)}...`);
        const sellPct = 100 - CONFIG.MOONBAG_PERCENT;
        await sellToken(connection, wallet, pos.tokenMint, pos.tokenAmount, sellPct, pos.poolId);
        closePosition(pos.tokenMint, price);
        if (CONFIG.MOONBAG_PERCENT > 0) log.info(`🌙 Moonbag: kept ${CONFIG.MOONBAG_PERCENT}%`);
        continue;
      }

      // ── Stop loss ────────────────────────────────────────────────────────
      if (shouldStopLoss(pos.entryPriceSol, price)) {
        log.trade(`🛑 STOP LOSS at ${pct.toFixed(1)}% | ${pos.tokenMint.slice(0,8)}...`);
        await sellToken(connection, wallet, pos.tokenMint, pos.tokenAmount, 100, pos.poolId);
        closePosition(pos.tokenMint, price);
        continue;
      }

      // ── Trailing stop ────────────────────────────────────────────────────
      if (shouldTrailingStop(pos.highestPriceSol, price)) {
        const drop = ((pos.highestPriceSol - price) / pos.highestPriceSol) * 100;
        log.trade(`📉 TRAILING STOP -${drop.toFixed(1)}% from peak | ${pos.tokenMint.slice(0,8)}...`);
        const sellPct = 100 - CONFIG.MOONBAG_PERCENT;
        await sellToken(connection, wallet, pos.tokenMint, pos.tokenAmount, sellPct, pos.poolId);
        closePosition(pos.tokenMint, price);
        if (CONFIG.MOONBAG_PERCENT > 0) log.info(`🌙 Moonbag: kept ${CONFIG.MOONBAG_PERCENT}%`);
        continue;
      }

      // ── Dip second entry ─────────────────────────────────────────────────
      if (
        CONFIG.SPLIT_ENTRY &&
        pos.entries < CONFIG.MAX_ENTRIES_PER_TOKEN &&
        shouldDipEntry(pos.entryPriceSol, price)
      ) {
        const risk = checkRisk(getBalance());
        if (!risk.allowed) continue;

        log.trade(`📉 DIP ENTRY at ${pct.toFixed(1)}% | ${pos.tokenMint.slice(0,8)}...`);
        const dipAmt = getPositionSize(getBalance());

        try {
          await buyToken(connection, wallet, pos.tokenMint, dipAmt, pos.poolId);
          const newBal = await getTokenBalance(connection, wallet.publicKey, pos.tokenMint);
          updateTokenAmount(pos.tokenMint, newBal);
          recordEntry(
            pos.tokenMint, price, data.priceUsd,
            dipAmt, newBal - pos.tokenAmount,
            pos.poolId, pos.isPumpFun
          );
        } catch (err) {
          log.error(`Dip entry failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    } catch (err) {
      log.error(
        `Monitor error (${pos.tokenMint.slice(0, 8)}...): ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }
}
