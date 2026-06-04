/**
 * Market Data Type Definitions
 */

export interface Quote {
  id?: number;
  timestamp: number;
  priceBid: number; // sell_price in database
  priceAsk: number; // buy_price in database
  priceMid: number; // mid_price in database
  spreadBps: number; // spread_pct * 10000 in database
  routeInfo?: string; // JSON
  createdAt?: number;
}

export interface EMARecord {
  id?: number;
  timestamp: number;
  emaValue: number;
  windowSeconds: number;
  priceCount?: number;
  createdAt?: number;
}

export interface VolatilityRecord {
  id?: number;
  timestamp: number;
  volatility: number;
  windowSeconds: number;
  returnsCount?: number;
  createdAt?: number;
}

export interface RSIRecord {
  id?: number;
  timestamp: number;
  rsiValue: number;
  period: number;
  createdAt?: number;
}

export interface MarketState {
  price: number;
  ema: number;
  delta: number;
  volatility: number;
  spreadPct: number;
  rsi?: number;
  momentum?: number;
  timestamp: number;
}

export interface JupiterQuote {
  inputMint: string;
  inAmount: string;
  outputMint: string;
  outAmount: string;
  otherAmountThreshold: string;
  swapMode: string;
  slippageBps: number;
  priceImpactPct: number;
  routePlan: Array<{
    swapInfo: {
      ammKey: string;
      label: string;
      inputMint: string;
      outputMint: string;
      inAmount: string;
      outAmount: string;
      feeAmount: string;
      feeMint: string;
    };
    percent: number;
  }>;
}

export interface JupiterSwapResponse {
  swapTransaction: string;
  lastValidBlockHeight: number;
  prioritizationFeeLamports?: number;
}
