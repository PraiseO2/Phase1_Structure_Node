import { CONFIG } from "./config";
import { getTokenMarketData } from "./dexscreener";

export interface FilterResult { passed: boolean; reason: string; }

export async function applyGembotFilters(
  tokenMint: string,
  waitMs    = 5000
): Promise<FilterResult> {
  if (waitMs > 0) await new Promise((r) => setTimeout(r, waitMs));

  const data = await getTokenMarketData(tokenMint);
  if (!data) return { passed: false, reason: "No DexScreener data yet" };
  if (!data.priceUsd || !data.priceNative) return { passed: false, reason: "Zero price" };

  if (data.liquidityUsd < CONFIG.MIN_LIQUIDITY_USD)
    return { passed: false, reason: `Liquidity $${data.liquidityUsd.toFixed(0)} < min $${CONFIG.MIN_LIQUIDITY_USD}` };

  if (data.volume24hUsd > 0 && data.volume24hUsd < CONFIG.MIN_VOLUME_24H_USD)
    return { passed: false, reason: `Volume $${data.volume24hUsd.toFixed(0)} < min $${CONFIG.MIN_VOLUME_24H_USD}` };

  const total = data.buys24h + data.sells24h;
  if (total > 10 && data.sells24h / total > 0.8)
    return { passed: false, reason: `Sell pressure ${((data.sells24h / total) * 100).toFixed(0)}% > 80%` };

  if (data.priceChange5m < -40)
    return { passed: false, reason: `Flash crash: ${data.priceChange5m.toFixed(1)}% in 5m` };

  return { passed: true, reason: "All filters passed" };
}
