export interface Position {
  tokenMint:       string;
  poolId?:         string;    // Raydium pool ID; undefined = Pump.fun
  isPumpFun:       boolean;
  entryPriceSol:   number;
  entryPriceUsd:   number;
  totalSolSpent:   number;
  tokenAmount:     bigint;
  entries:         number;
  highestPriceSol: number;
  openedAt:        number;
  status:          "open" | "closed";
}

const positions = new Map<string, Position>();
let dailyLossSol = 0;
let dayStart     = Date.now();

function resetDailyLossIfNewDay(): void {
  if (Date.now() - dayStart >= 86_400_000) {
    dailyLossSol = 0;
    dayStart     = Date.now();
  }
}

export function getDailyLossSol(): number {
  resetDailyLossIfNewDay();
  return dailyLossSol;
}

export function hasOpenPosition(mint: string): boolean {
  return positions.get(mint)?.status === "open";
}

export function getPosition(mint: string): Position | undefined {
  return positions.get(mint);
}

export function getAllOpenPositions(): Position[] {
  return [...positions.values()].filter((p) => p.status === "open");
}

export function recordEntry(
  mint:        string,
  priceSol:    number,
  priceUsd:    number,
  solSpent:    number,
  tokenAmount: bigint,
  poolId?:     string,
  isPumpFun    = false
): Position {
  const existing = positions.get(mint);

  if (existing?.status === "open") {
    existing.entries        += 1;
    existing.totalSolSpent  += solSpent;
    existing.tokenAmount    += tokenAmount;
    const tokensNum = Number(existing.tokenAmount);
    existing.entryPriceSol  = tokensNum > 0
      ? existing.totalSolSpent / (tokensNum / 1e6)
      : existing.entryPriceSol;
    console.log(`📊 Second entry | total spent: ${existing.totalSolSpent.toFixed(4)} SOL`);
    return existing;
  }

  const pos: Position = {
    tokenMint:       mint,
    poolId,
    isPumpFun,
    entryPriceSol:   priceSol,
    entryPriceUsd:   priceUsd,
    totalSolSpent:   solSpent,
    tokenAmount,
    entries:         1,
    highestPriceSol: priceSol,
    openedAt:        Date.now(),
    status:          "open",
  };
  positions.set(mint, pos);
  return pos;
}

export function updateTokenAmount(mint: string, amount: bigint): void {
  const p = positions.get(mint);
  if (p) p.tokenAmount = amount;
}

export function updateHighestPrice(mint: string, price: number): void {
  const p = positions.get(mint);
  if (p && price > p.highestPriceSol) p.highestPriceSol = price;
}

export function closePosition(mint: string, exitPriceSol: number): void {
  const p = positions.get(mint);
  if (!p || p.status !== "open") return;

  const pct  = p.entryPriceSol > 0
    ? ((exitPriceSol - p.entryPriceSol) / p.entryPriceSol) * 100
    : 0;
  const pnl = (pct / 100) * p.totalSolSpent;
  p.status = "closed";

  if (pnl < 0) {
    resetDailyLossIfNewDay();
    dailyLossSol += Math.abs(pnl);
  }

  const sign = pnl >= 0 ? "+" : "";
  console.log(
    `📊 Closed ${mint.slice(0, 8)}... | P&L: ${sign}${pnl.toFixed(4)} SOL (${sign}${pct.toFixed(1)}%)`
  );
}
