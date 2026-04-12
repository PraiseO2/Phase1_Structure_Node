import { CONFIG } from "./config";
import { getDailyLossSol } from "./positions";

export interface RiskCheck { allowed: boolean; reason?: string; }

export function checkRisk(walletBalanceSol: number): RiskCheck {
  const dailyLoss = getDailyLossSol();
  if (dailyLoss >= CONFIG.DAILY_LOSS_LIMIT_SOL)
    return { allowed: false, reason: `Daily loss limit hit: ${dailyLoss.toFixed(4)} SOL` };

  const minBal = CONFIG.BUY_AMOUNT_SOL * 1.05;
  if (walletBalanceSol < minBal)
    return { allowed: false, reason: `Balance too low: ${walletBalanceSol.toFixed(4)} SOL (need ${minBal.toFixed(4)})` };

  const maxAllowed = walletBalanceSol * (CONFIG.MAX_POSITION_PERCENT / 100);
  if (CONFIG.BUY_AMOUNT_SOL > maxAllowed)
    return { allowed: false, reason: `Position size exceeds ${CONFIG.MAX_POSITION_PERCENT}% of wallet` };

  return { allowed: true };
}

export function getPositionSize(balanceSol: number): number {
  const max = balanceSol * (CONFIG.MAX_POSITION_PERCENT / 100);
  return Math.min(CONFIG.BUY_AMOUNT_SOL, max);
}

export function shouldTakeProfit(entry: number, current: number): boolean {
  if (entry === 0) return false;
  return ((current - entry) / entry) * 100 >= CONFIG.TAKE_PROFIT_PERCENT;
}

export function shouldStopLoss(entry: number, current: number): boolean {
  if (entry === 0) return false;
  return ((entry - current) / entry) * 100 >= CONFIG.STOP_LOSS_PERCENT;
}

export function shouldTrailingStop(highest: number, current: number): boolean {
  if (highest === 0) return false;
  return ((highest - current) / highest) * 100 >= CONFIG.TRAILING_STOP_PERCENT;
}

export function shouldDipEntry(entry: number, current: number): boolean {
  if (entry === 0) return false;
  return ((entry - current) / entry) * 100 >= CONFIG.DIP_ENTRY_PERCENT;
}
