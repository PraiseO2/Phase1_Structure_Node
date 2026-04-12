import { Connection } from "@solana/web3.js";
import { CONFIG } from "./config";

const wsEndpoint = CONFIG.RPC_ENDPOINT
  .replace("https://mainnet.helius-rpc.com", "wss://mainnet.helius-rpc.com")
  .replace(/^https:\/\//, "wss://")
  .replace(/^http:\/\//, "ws://");

export const connection = new Connection(CONFIG.RPC_ENDPOINT, {
  commitment: "confirmed",
  wsEndpoint,
});

console.log(`✅ RPC: ${CONFIG.RPC_ENDPOINT}`);
