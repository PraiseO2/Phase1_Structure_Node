import { Connection, PublicKey } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, getAccount } from "@solana/spl-token";

export async function getTokenBalance(
  connection: Connection,
  owner: PublicKey,
  mint: string
): Promise<bigint> {
  try {
    const ata = getAssociatedTokenAddressSync(new PublicKey(mint), owner);
    const acc = await getAccount(connection, ata);
    return acc.amount;
  } catch {
    return 0n;
  }
}
