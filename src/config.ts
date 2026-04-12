import dotenv from "dotenv";
dotenv.config();

function required(key: string): string {
  const val = process.env[key];
  if (!val) throw new Error(`Missing required env var: ${key}`);
  return val;
}

function optional(key: string, fallback: string): string {
  return process.env[key] ?? fallback;
}

export const CONFIG = {
  RPC_ENDPOINT:              required("RPC_ENDPOINT"),
  WALLET_SECRET:             required("WALLET"),
  BUY_AMOUNT_SOL:            parseFloat(optional("BUY_AMOUNT_SOL",            "0.01")),
  SLIPPAGE_BPS:              parseInt(optional("SLIPPAGE_BPS",                "500")),
  PRIORITY_FEE_LAMPORTS:     parseInt(optional("PRIORITY_FEE_LAMPORTS",       "200000")),
  MIN_INITIAL_LIQUIDITY_SOL: parseFloat(optional("MIN_INITIAL_LIQUIDITY_SOL", "5")),
  APPLY_STRATEGY_FILTERS:    optional("APPLY_STRATEGY_FILTERS",               "false") === "true",
  MIN_LIQUIDITY_USD:         parseFloat(optional("MIN_LIQUIDITY_USD",          "10000")),
  MIN_VOLUME_24H_USD:        parseFloat(optional("MIN_VOLUME_24H_USD",         "30000")),
  SPLIT_ENTRY:               optional("SPLIT_ENTRY",                          "false") === "true",
  DIP_ENTRY_PERCENT:         parseFloat(optional("DIP_ENTRY_PERCENT",          "25")),
  MAX_ENTRIES_PER_TOKEN:     parseInt(optional("MAX_ENTRIES_PER_TOKEN",        "2")),
  TAKE_PROFIT_PERCENT:       parseFloat(optional("TAKE_PROFIT_PERCENT",        "25")),
  STOP_LOSS_PERCENT:         parseFloat(optional("STOP_LOSS_PERCENT",          "15")),
  TRAILING_STOP_PERCENT:     parseFloat(optional("TRAILING_STOP_PERCENT",      "10")),
  MOONBAG_PERCENT:           parseFloat(optional("MOONBAG_PERCENT",            "20")),
  MAX_POSITION_PERCENT:      parseFloat(optional("MAX_POSITION_PERCENT",       "100")),
  DAILY_LOSS_LIMIT_SOL:      parseFloat(optional("DAILY_LOSS_LIMIT_SOL",       "0.5")),
} as const;
