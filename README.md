# solana-botz🤖👾 

A high-performance automated trading bot for Solana meme coins. Snipers new token launches on Raydium AMM v4 and Pump.fun in real time, executes buys and sells directly on-chain with zero dependency on external APIs.

---

## How It Works

The bot subscribes to Solana program logs via WebSocket (Helius RPC). When a new Raydium pool or Pump.fun token is detected, it:

1. Validates the token against filters (liquidity, blocklist, risk limits)
2. Reads the pool/bonding curve state directly from the blockchain
3. Builds and signs a swap transaction locally
4. Sends the transaction to the network via your Helius RPC

Everything is on-chain. 

---

## Features

- **Raydium AMM v4 sniper** — detects pool initialization events instantly via WebSocket
- **Pump.fun bonding curve sniper** — catches new token creation before they graduate to Raydium
- **Direct on-chain swaps** — reads pool state and builds transactions without any HTTP API calls
- **Gembot-style strategy filters** — volume, liquidity, sell pressure, flash crash detection (optional)
- **Split entry** — buy 50% on detection, 50% on a configurable dip
- **Take profit / Stop loss / Trailing stop** — fully automated exit management
- **Moonbag** — optionally keep a percentage of tokens after take profit
- **Daily loss limit** — bot auto-pauses if losses exceed your threshold
- **Multi-wallet support** — add WALLET_2, WALLET_3 ... WALLET_10 to your .env
- **Trade logging** — all trades logged to `bot.log` with timestamps

---

## Requirements

- Node.js 18 or higher
- A funded Solana wallet (minimum 0.05 SOL recommended)
- A Helius RPC key (free tier at [helius.xyz](https://helius.xyz))

---

## Quick Start

```bash
# 1. Clone the repository
git clone https://github.com/Bryacejoe4/janestoglou-project2
cd janestoglou-project2

# 2. Install dependencies
npm install

# 3. Set up your environment
cp .env.example .env
# Edit .env with your RPC endpoint and wallet key

# 4. Start the bot
npm start
```

---

## Configuration

All configuration is done in your `.env` file. No code changes needed.

| Variable | Default | Description |
|---|---|---|
| `RPC_ENDPOINT` | required | Your Helius RPC URL |
| `WALLET` | required | Wallet secret key as JSON byte array |
| `BUY_AMOUNT_SOL` | 0.01 | SOL to spend per trade |
| `SLIPPAGE_BPS` | 500 | Slippage tolerance (500 = 5%) |
| `PRIORITY_FEE_LAMPORTS` | 200000 | Transaction priority fee |
| `MIN_INITIAL_LIQUIDITY_SOL` | 5 | Minimum pool liquidity to enter |
| `APPLY_STRATEGY_FILTERS` | false | Enable Gembot-style filters |
| `MIN_LIQUIDITY_USD` | 10000 | Min USD liquidity (filters on) |
| `MIN_VOLUME_24H_USD` | 30000 | Min 24h volume (filters on) |
| `SPLIT_ENTRY` | false | Buy in two entries |
| `DIP_ENTRY_PERCENT` | 25 | Dip % to trigger second entry |
| `MAX_ENTRIES_PER_TOKEN` | 2 | Max buys per token |
| `TAKE_PROFIT_PERCENT` | 25 | Sell when up X% |
| `STOP_LOSS_PERCENT` | 15 | Sell when down X% |
| `TRAILING_STOP_PERCENT` | 10 | Sell when X% below peak |
| `MOONBAG_PERCENT` | 20 | Keep X% of tokens after TP/trailing |
| `MAX_POSITION_PERCENT` | 100 | Max % of wallet per trade |
| `DAILY_LOSS_LIMIT_SOL` | 0.5 | Auto-pause after X SOL lost today |

---

## Buy / Sell / Swap

### Automatic (default mode)
The bot handles everything automatically:
- **Buys** happen when a new pool/token passes your filters
- **Sells** happen when take profit, stop loss, or trailing stop triggers
- **Swaps** are direct on-chain transactions via Raydium or Pump.fun

### Manual sell
To manually sell a specific token, set `STOP_LOSS_PERCENT=0` and `TAKE_PROFIT_PERCENT=0` — the bot will sell immediately on the next monitor cycle. Or stop the bot, remove the token from your wallet via a DEX like Raydium UI.

### Tuning for speed vs safety

**Speed mode** (snipe everything fast):
```
APPLY_STRATEGY_FILTERS=false
SLIPPAGE_BPS=1000
PRIORITY_FEE_LAMPORTS=500000
```

**Safety mode** (filter for quality):
```
APPLY_STRATEGY_FILTERS=true
MIN_INITIAL_LIQUIDITY_SOL=20
MIN_LIQUIDITY_USD=10000
MIN_VOLUME_24H_USD=30000
```

---

## Multi-Wallet

To trade from multiple wallets simultaneously, add additional wallet keys to your `.env`:

```
WALLET=[...primary wallet bytes...]
WALLET_2=[...second wallet bytes...]
WALLET_3=[...third wallet bytes...]
```

---

## File Structure

```
solana-botz/
├── .env                 ← your secrets (never commit this)
├── .env.example         ← safe template
├── package.json
├── tsconfig.json
└── src/
    ├── index.ts         ← entry point
    ├── config.ts        ← reads all .env variables
    ├── logger.ts        ← file + console logging
    ├── rpc.ts           ← Solana connection
    ├── wallet.ts        ← wallet loading (single + multi)
    ├── tokens.ts        ← on-chain token balance queries
    ├── swap.ts          ← direct Raydium + Pump.fun swap engine
    ├── positions.ts     ← in-memory position tracking
    ├── risk.ts          ← TP/SL/trailing stop/daily loss rules
    ├── dexscreener.ts   ← price & market data
    ├── strategy.ts      ← Gembot-style token filters
    ├── sniper.ts        ← pool detection (Raydium + Pump.fun)
    └── monitor.ts       ← position monitor, triggers exits
```

---

## Logs

All activity is logged to `bot.log` in your project root:

```
[2026-04-12T10:00:00.000Z] [INFO ] 🎯 Raydium AMM v4 sniper active...
[2026-04-12T10:01:23.441Z] [TRADE] BUY 8NYRureQ... | 0.01 SOL | attempt 1
[2026-04-12T10:01:24.112Z] [TRADE] BUY OK 8NYRureQ... | https://solscan.io/tx/...
[2026-04-12T10:06:24.003Z] [TRADE] 🎯 TAKE PROFIT at +26.3% | 8NYRureQ...
[2026-04-12T10:06:25.001Z] [TRADE] SELL OK 8NYRureQ... | https://solscan.io/tx/...
```

---

## Security

- **Never commit your `.env` file** — it contains your private key
- **Use a dedicated trading wallet** — never use your main wallet
- **Start small** — test with `BUY_AMOUNT_SOL=0.005` before scaling up
- The `.gitignore` in this project already excludes `.env`

---

## License

MIT
