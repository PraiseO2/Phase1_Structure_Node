export interface TokenMarketData {
  priceUsd:     number;
  priceNative:  number;
  volume24hUsd: number;
  liquidityUsd: number;
  fdvUsd:       number;
  priceChange5m: number;
  priceChange1h: number;
  buys24h:      number;
  sells24h:     number;
  pairAddress:  string;
  dexId:        string;
}

export async function getTokenMarketData(mint: string): Promise<TokenMarketData | null> {
  try {
    const resp = await fetch(`https://api.dexscreener.com/latest/dex/tokens/${mint}`, {
      signal: AbortSignal.timeout(6000),
    });
    if (!resp.ok) return null;

    const data = await resp.json() as {
      pairs?: Array<{
        chainId: string;
        priceUsd?: string;
        priceNative?: string;
        volume?: { h24?: number };
        liquidity?: { usd?: number };
        fdv?: number;
        priceChange?: { m5?: number; h1?: number };
        txns?: { h24?: { buys?: number; sells?: number } };
        pairAddress: string;
        dexId: string;
      }>;
    };

    const pairs = (data.pairs ?? []).filter((p) => p.chainId === "solana");
    if (!pairs.length) return null;

    pairs.sort((a, b) => (b.liquidity?.usd ?? 0) - (a.liquidity?.usd ?? 0));
    const p = pairs[0];

    return {
      priceUsd:      parseFloat(p.priceUsd ?? "0"),
      priceNative:   parseFloat(p.priceNative ?? "0"),
      volume24hUsd:  p.volume?.h24 ?? 0,
      liquidityUsd:  p.liquidity?.usd ?? 0,
      fdvUsd:        p.fdv ?? 0,
      priceChange5m: p.priceChange?.m5 ?? 0,
      priceChange1h: p.priceChange?.h1 ?? 0,
      buys24h:       p.txns?.h24?.buys ?? 0,
      sells24h:      p.txns?.h24?.sells ?? 0,
      pairAddress:   p.pairAddress,
      dexId:         p.dexId,
    };
  } catch {
    return null;
  }
}
