# solana-botz — Setup & Usage Guide

Complete step-by-step instructions for getting the bot running from scratch.

---

## Step 1 — Prerequisites

Before anything else, make sure you have:

**Node.js 18+**
```bash
node --version   # must show v18.x.x or higher
```
If not installed, download from https://nodejs.org

**A Solana wallet**
You need a wallet with SOL in it. Use [Phantom](https://phantom.app) to create one.
Recommended starting balance: **0.1 SOL minimum** (covers trades + gas fees).

---

## Step 2 — Get a Free Helius RPC Key

The public Solana RPC is too slow for sniping. You need a dedicated endpoint.

1. Go to [https://helius.xyz](https://helius.xyz)
2. Click **Get Started** → create a free account
3. Create a new project → copy your **RPC URL**
4. It looks like: `https://mainnet.helius-rpc.com/?api-key=xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx`

---

## Step 3 — Get Your Wallet Private Key

You need your wallet's secret key as a byte array.

**From Phantom:**
1. Open Phantom → Settings → Security & Privacy → Export Private Key
2. Copy the base58 string it shows you

**Convert to byte array** (run this in your terminal):
```bash
node -e "
const bs58 = require('bs58');
const key = 'PASTE_YOUR_BASE58_KEY_HERE';
console.log(JSON.stringify([...bs58.decode(key)]));
"
```

If bs58 is not installed:
```bash
npm install bs58
```

Copy the output — it looks like `[147,9,160,82,...]` — you'll need it in Step 5.

> ⚠️ **Your private key controls your wallet entirely. Never share it with anyone.**

---

## Step 4 — Install the Bot

```bash
# Clone the repository
git clone https://github.com/Bryacejoe4/janestoglou-project2
cd janestoglou-project2

# Install dependencies
npm install
```

---

## Step 5 — Configure Your .env File

```bash
# Copy the template
cp .env.example .env
```

Open `.env` in any text editor and fill in your values:

```
RPC_ENDPOINT=https://mainnet.helius-rpc.com/?api-key=YOUR_KEY_HERE
WALLET=[147,9,160,82,...]   ← paste your byte array here
BUY_AMOUNT_SOL=0.01
```

The rest of the settings have sensible defaults. See README.md for the full list.

---

## Step 6 — Start the Bot

```bash
npm start
```

You should see:
```
✅ RPC: https://mainnet.helius-rpc.com/...
╔══════════════════════════════════════╗
║       solana-botz  v1.0.0            ║
╚══════════════════════════════════════╝

Wallet: YourWalletAddressHere
Balance: 0.1000 SOL

🎯 Raydium AMM v4 sniper active...
🎯 Pump.fun sniper active...
📊 Position monitor active (every 5s)...
🤖 Bot is live. Ctrl+C to stop.
```

To stop the bot at any time: **Ctrl+C**

---

## Step 7 — First Trade

When the bot detects a new pool, you'll see:
```
🚀 New Raydium pool!
   Token:     ABC123...
   Liquidity: 45.20 SOL
   TX:        https://solscan.io/tx/...
   Pool:      XYZ789...
   💰 Entering 0.0100 SOL...
   ✅ Buy confirmed: https://solscan.io/tx/...
   📊 Position opened | tokens received: 1234567
```

Click the Solscan link to verify the transaction on-chain.

---

## How Selling Works

The bot sells automatically based on your config. No manual action needed.

| Trigger | What happens |
|---|---|
| Price rises by `TAKE_PROFIT_PERCENT` | Sells `100 - MOONBAG_PERCENT`% of tokens |
| Price falls by `STOP_LOSS_PERCENT` | Sells 100% of tokens immediately |
| Price drops `TRAILING_STOP_PERCENT`% from its peak | Sells `100 - MOONBAG_PERCENT`% of tokens |

**Example with defaults:**
- You buy at price 1.0
- Price rises to 1.25 (+25%) → **Take profit fires**, sells 80% (keeps 20% moonbag)
- OR price falls to 0.85 (-15%) → **Stop loss fires**, sells 100%
- OR price hits 1.40 then drops to 1.26 (-10% from peak) → **Trailing stop fires**

---

## Recommended Settings by Strategy

### Conservative (lower risk, lower reward)
```
BUY_AMOUNT_SOL=0.005
MIN_INITIAL_LIQUIDITY_SOL=20
APPLY_STRATEGY_FILTERS=true
TAKE_PROFIT_PERCENT=20
STOP_LOSS_PERCENT=10
SLIPPAGE_BPS=300
```

### Aggressive (higher risk, higher reward)
```
BUY_AMOUNT_SOL=0.02
MIN_INITIAL_LIQUIDITY_SOL=5
APPLY_STRATEGY_FILTERS=false
TAKE_PROFIT_PERCENT=50
STOP_LOSS_PERCENT=20
TRAILING_STOP_PERCENT=15
SLIPPAGE_BPS=1000
PRIORITY_FEE_LAMPORTS=500000
```

### Gembot-style (replicates manual Gembot strategy)
```
APPLY_STRATEGY_FILTERS=true
MIN_LIQUIDITY_USD=10000
MIN_VOLUME_24H_USD=30000
SPLIT_ENTRY=true
DIP_ENTRY_PERCENT=25
TAKE_PROFIT_PERCENT=25
MOONBAG_PERCENT=20
TRAILING_STOP_PERCENT=10
```

---

## Viewing Logs

All activity is saved to `bot.log` in the project folder:

```bash
# Watch live logs
tail -f bot.log

# View recent trades only
grep "TRADE" bot.log

# View errors only
grep "ERROR" bot.log
```

---

## Troubleshooting

**"Insufficient balance" error**
→ Add more SOL to your wallet. You need at least `BUY_AMOUNT_SOL × 1.1` SOL.

**"Raydium pool not found"**
→ Normal for some tokens. The pool lookup runs a chain query — if the pool just launched, it may take a moment to appear.

**Bot detects pools but doesn't buy**
→ Check your risk settings. Most common cause: `MAX_POSITION_PERCENT` is too low relative to your `BUY_AMOUNT_SOL`.

**Transaction fails on-chain**
→ Increase `SLIPPAGE_BPS` (try 1000) and `PRIORITY_FEE_LAMPORTS` (try 500000) during high network congestion.

**"Bonding curve complete"**
→ A Pump.fun token has graduated to Raydium. The bot will automatically use the Raydium pool for future trades on that token.

---

## Security Checklist

- [ ] `.env` is in `.gitignore` (already set up)
- [ ] Using a dedicated trading wallet, not your main wallet
- [ ] Private key has never been shared or pasted anywhere
- [ ] Started with small amounts to test first
- [ ] Daily loss limit is set to a comfortable amount

---

## Support

Check `bot.log` for detailed error messages. All transactions are on-chain and verifiable at [solscan.io](https://solscan.io).
