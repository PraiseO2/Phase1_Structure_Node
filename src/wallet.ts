import { Keypair } from "@solana/web3.js";
import { CONFIG } from "./config";

export function loadWallet(envKey = "WALLET"): Keypair {
  const secret = process.env[envKey] ?? CONFIG.WALLET_SECRET;
  try {
    const key = JSON.parse(secret);
    if (!Array.isArray(key) || key.length !== 64)
      throw new Error(`${envKey} must be a JSON array of 64 numbers`);
    return Keypair.fromSecretKey(Uint8Array.from(key));
  } catch (err) {
    if (err instanceof SyntaxError)
      throw new Error(`${envKey} is invalid JSON — must be [1,2,...,64]`);
    throw err;
  }
}

/** Load all wallets: WALLET, WALLET_2 ... WALLET_10 */
export function loadAllWallets(): Keypair[] {
  const wallets = [loadWallet("WALLET")];
  for (let i = 2; i <= 10; i++) {
    if (process.env[`WALLET_${i}`]) wallets.push(loadWallet(`WALLET_${i}`));
  }
  return wallets;
}
