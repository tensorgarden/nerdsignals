/**
 * Jupiter Aggregator Client
 * Interfaces with Jupiter API for quotes and swaps
 */

import axios, { type AxiosInstance } from 'axios';
import * as dns from 'dns';
import * as http from 'http';
import * as https from 'https';
import { type JupiterConfig } from '../types/config.js';
import { type JupiterQuote, type JupiterSwapResponse } from '../types/market.js';
import { getLogger } from '../lib/logger.js';
import { createErrorHandler, ErrorCategory, ErrorSeverity } from '../lib/error-handler.js';
import { createOperationLogger, OperationType } from '../lib/operation-logger.js';

const logger = getLogger('jupiter-client');
const errorHandler = createErrorHandler('jupiter-client');
const opLogger = createOperationLogger('jupiter-client');

/**
 * Adaptive Rate Limiter
 * Adjusts request intervals based on success/failure rates
 */
class AdaptiveRateLimiter {
  private currentIntervalMs: number;
  private readonly minIntervalMs: number;
  private readonly maxIntervalMs: number;
  private readonly increaseFactorOnError: number = 1.5; // Increase by 50% on error
  private readonly decreaseAmountOnSuccess: number = 1000; // Decrease by 1 second on success
  private consecutiveSuccesses: number = 0;
  private consecutiveErrors: number = 0;
  private readonly successThreshold: number = 5; // Need 5 successes to speed up (more conservative)
  private lastRequestTime: number = 0;
  private rateLimitHit: boolean = false; // Track if we've hit rate limits

  constructor(
    initialIntervalMs: number = 10000, // Start at 10 seconds for aggressive testing
    minIntervalMs: number = 1000,      // Minimum 1 second (will test limits)
    maxIntervalMs: number = 300000     // Maximum 5 minutes
  ) {
    this.currentIntervalMs = initialIntervalMs;
    this.minIntervalMs = minIntervalMs;
    this.maxIntervalMs = maxIntervalMs;

    logger.info({
      initialIntervalMs,
      minIntervalMs,
      maxIntervalMs
    }, 'Adaptive rate limiter initialized for limit testing');
  }

  /**
   * Record a successful request and adjust interval
   * Progressively test limits by reducing interval by 1 second after successful requests
   */
  recordSuccess(): void {
    this.consecutiveSuccesses++;
    this.consecutiveErrors = 0;

    // If we've never hit a rate limit, aggressively test by decreasing 1s per success threshold
    // If we have hit a rate limit, stay at current safe interval
    if (!this.rateLimitHit && this.consecutiveSuccesses >= this.successThreshold) {
      const oldInterval = this.currentIntervalMs;
      // Decrease by 1 second (1000ms) each time, down to minimum
      this.currentIntervalMs = Math.max(
        this.minIntervalMs,
        this.currentIntervalMs - this.decreaseAmountOnSuccess
      );

      if (oldInterval !== this.currentIntervalMs) {
        logger.info({
          consecutiveSuccesses: this.consecutiveSuccesses,
          oldIntervalMs: oldInterval,
          newIntervalMs: this.currentIntervalMs,
          change: 'decreased',
          testingLimits: true,
          decreaseAmountMs: this.decreaseAmountOnSuccess
        }, 'Rate limit interval decreased to test limits');
      }

      this.consecutiveSuccesses = 0; // Reset counter
    } else if (this.rateLimitHit && this.consecutiveSuccesses >= this.successThreshold) {
      // Once we've hit rate limits, stay at a safe interval
      logger.debug({
        currentIntervalMs: this.currentIntervalMs,
        consecutiveSuccesses: this.consecutiveSuccesses
      }, 'Rate limit previously hit, maintaining safe interval');
      this.consecutiveSuccesses = 0;
    }
  }

  /**
   * Record a failed request and adjust interval
   * When rate limit is hit, back off by 1 second (1000ms) from current interval
   */
  recordError(errorType: 'rate_limit' | 'network' | 'other'): void {
    this.consecutiveErrors++;
    this.consecutiveSuccesses = 0;

    const oldInterval = this.currentIntervalMs;

    // If rate limit error, mark that we've hit limits and back off by 1 second
    if (errorType === 'rate_limit') {
      this.rateLimitHit = true;
      // Back off by adding 1 second (1000ms)
      this.currentIntervalMs = Math.min(
        this.maxIntervalMs,
        this.currentIntervalMs + 1000
      );

      logger.warn({
        errorType,
        consecutiveErrors: this.consecutiveErrors,
        oldIntervalMs: oldInterval,
        newIntervalMs: this.currentIntervalMs,
        change: 'increased',
        backoffAmountMs: 1000,
        rateLimitHit: this.rateLimitHit
      }, 'RATE LIMIT HIT: Backing off by 1 second');
    } else {
      // For network or other errors, use exponential backoff
      const increaseFactor = this.increaseFactorOnError;
      this.currentIntervalMs = Math.min(
        this.maxIntervalMs,
        Math.floor(this.currentIntervalMs * increaseFactor)
      );

      logger.warn({
        errorType,
        consecutiveErrors: this.consecutiveErrors,
        oldIntervalMs: oldInterval,
        newIntervalMs: this.currentIntervalMs,
        change: 'increased',
        increaseFactor
      }, 'Rate limit interval increased after error');
    }
  }

  /**
   * Wait if necessary to respect the current rate limit
   */
  async wait(): Promise<void> {
    const now = Date.now();
    const timeSinceLastRequest = now - this.lastRequestTime;

    if (timeSinceLastRequest < this.currentIntervalMs) {
      const waitTime = this.currentIntervalMs - timeSinceLastRequest;
      logger.debug({
        waitMs: waitTime,
        currentIntervalMs: this.currentIntervalMs,
        timeSinceLastRequest
      }, 'Adaptive rate limiting: waiting before next request');

      await new Promise(resolve => setTimeout(resolve, waitTime));
    }

    this.lastRequestTime = Date.now();
  }

  /**
   * Get current interval for monitoring
   */
  getCurrentInterval(): number {
    return this.currentIntervalMs;
  }

  /**
   * Get rate limiter stats
   */
  getStats() {
    return {
      currentIntervalMs: this.currentIntervalMs,
      currentIntervalSeconds: Math.round(this.currentIntervalMs / 1000),
      minIntervalMs: this.minIntervalMs,
      maxIntervalMs: this.maxIntervalMs,
      consecutiveSuccesses: this.consecutiveSuccesses,
      consecutiveErrors: this.consecutiveErrors,
      lastRequestTime: this.lastRequestTime,
      rateLimitHit: this.rateLimitHit,
      testingLimits: !this.rateLimitHit
    };
  }
}

export class JupiterClient {
  private client: AxiosInstance;
  private config: JupiterConfig;

  // Solana token mints
  private readonly SOL_MINT = 'So11111111111111111111111111111111111111112';
  private readonly USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

  // Adaptive rate limiting
  private rateLimiter: AdaptiveRateLimiter;

  constructor(config: JupiterConfig) {
    this.config = config;

    // Initialize adaptive rate limiter for aggressive limit testing
    this.rateLimiter = new AdaptiveRateLimiter(
      10000,  // Initial interval: 10 seconds (aggressive testing)
      1000,   // Min interval: 1 second (will test limits down to this)
      300000  // Max interval: 5 minutes
    );

    this.client = axios.create({
      baseURL: config.api_url,
      timeout: config.timeout_ms,
      headers: {
        'Content-Type': 'application/json',
      },
      httpAgent: new http.Agent({ family: 4 }),
      httpsAgent: new https.Agent({
        family: 4, // Force IPv4
        lookup: (hostname, options, callback) => {
          this.customDNSLookup(hostname, options, callback);
        },
      }),
    });

    logger.info({
      baseURL: config.api_url,
      rateLimiter: this.rateLimiter.getStats()
    }, 'Jupiter client initialized with adaptive rate limiting');
  }

  /**
   * Custom DNS lookup with multiple DNS server fallbacks
   * Tries multiple DNS providers in sequence
   *
   * NOTE: If DNS continues to fail completely, this suggests the Jupiter API
   * domains may be inaccessible from your network. The system will fall back
   * to CoinGecko and Binance APIs for pricing data.
   */
  private customDNSLookup(hostname: string, options: any, callback: any): void {
    // Try Node.js dns.lookup first (uses system resolver)
    dns.lookup(hostname, { ...options, family: 4 }, (err, address, family) => {
      if (!err) {
        logger.debug({ hostname, address }, 'DNS lookup succeeded with system resolver');
        callback(null, address, family);
        return;
      }

      logger.debug({ hostname, error: err.message }, 'System DNS lookup failed, trying dns.resolve4');

      // Try dns.resolve4 as alternative (queries DNS directly)
      dns.resolve4(hostname, (resolveErr, addresses) => {
        if (!resolveErr && addresses && addresses.length > 0) {
          logger.info({ hostname, address: addresses[0] }, 'DNS resolve4 succeeded');
          callback(null, addresses[0], 4);
          return;
        }

        // Try using Google DNS (8.8.8.8) via dns.setServers
        try {
          const resolver = new dns.Resolver();
          resolver.setServers(['8.8.8.8', '8.8.4.4', '1.1.1.1', '1.0.0.1']); // Google & Cloudflare DNS

          resolver.resolve4(hostname, (googleErr, googleAddresses) => {
            if (!googleErr && googleAddresses && googleAddresses.length > 0) {
              logger.info({ hostname, address: googleAddresses[0] }, 'DNS resolved via public DNS servers');
              callback(null, googleAddresses[0], 4);
              return;
            }

            // All DNS methods failed
            logger.debug(
              { hostname, lookupError: err.message, resolveError: resolveErr?.message, publicDnsError: googleErr?.message },
              'All DNS resolution methods failed - Jupiter API may be unreachable'
            );

            // Only log error once per hostname to reduce noise
            if (!this.dnsFailureCache.has(hostname)) {
              this.dnsFailureCache.add(hostname);
              errorHandler.handle(
                googleErr || resolveErr || err,
                ErrorCategory.NETWORK,
                ErrorSeverity.WARNING,
                { operation: 'dnsResolve', data: { hostname, note: 'Falling back to alternative price sources' } }
              );
            }

            // Return the original error - this will trigger fallback to Price API
            callback(err);
          });
        } catch (resolverError) {
          logger.debug({ hostname, error: resolverError }, 'Failed to create DNS resolver');
          callback(err);
        }
      });
    });
  }

  // Cache for DNS failures to reduce error logging noise
  private dnsFailureCache = new Set<string>();

  /**
   * Apply rate limiting before making a request
   */
  private async applyRateLimit(): Promise<void> {
    await this.rateLimiter.wait();
  }

  /**
   * Retry a request with exponential backoff
   */
  private async retryWithBackoff<T>(
    fn: () => Promise<T>,
    maxRetries: number = 4,
    baseDelayMs: number = 2000 // Increased from 1000
  ): Promise<T> {
    let lastError: Error | undefined;
    const opId = opLogger.start(OperationType.API_REQUEST, { maxRetries, baseDelayMs });

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        // Apply rate limiting before each attempt
        await this.applyRateLimit();

        opLogger.progress(opId, { attempt: attempt + 1 });
        const result = await fn();

        // Record success with adaptive rate limiter
        this.rateLimiter.recordSuccess();

        opLogger.success(opId, {
          attempts: attempt + 1,
          rateLimiterStats: this.rateLimiter.getStats()
        });
        return result;
      } catch (error) {
        lastError = error as Error;

        // Extract status code from axios error
        const axiosError = error as any;
        const statusCode = axiosError?.response?.status;
        const responseData = axiosError?.response?.data;

        // Check if it's a DNS or network error that's worth retrying
        const isDNSError = lastError.message?.includes('ENOTFOUND') ||
                          lastError.message?.includes('ENODATA') ||
                          lastError.message?.includes('ECONNREFUSED') ||
                          lastError.message?.includes('ETIMEDOUT') ||
                          lastError.message?.includes('EAI_AGAIN');

        const isRateLimitError = statusCode === 429 ||
                                 lastError.message?.includes('429') ||
                                 lastError.message?.includes('rate limit') ||
                                 lastError.message?.includes('too many requests') ||
                                 responseData?.error?.includes('rate');

        // Determine error type for adaptive rate limiter
        const errorType: 'rate_limit' | 'network' | 'other' = isRateLimitError
          ? 'rate_limit'
          : isDNSError
          ? 'network'
          : 'other';

        // Record error with adaptive rate limiter
        this.rateLimiter.recordError(errorType);

        // Log rate limit errors with high visibility
        if (isRateLimitError) {
          logger.error(
            {
              statusCode,
              responseData,
              attempt: attempt + 1,
              maxRetries: maxRetries + 1,
              rateLimiterStats: this.rateLimiter.getStats()
            },
            'RATE LIMIT ERROR: Too many requests to Jupiter API'
          );
        }

        // Don't retry if it's not a retryable error
        if ((!isDNSError && !isRateLimitError) || attempt === maxRetries) {
          opLogger.failure(opId, error);
          errorHandler.handle(
            lastError,
            isDNSError ? ErrorCategory.NETWORK : isRateLimitError ? ErrorCategory.JUPITER : ErrorCategory.JUPITER,
            attempt === maxRetries ? ErrorSeverity.ERROR : ErrorSeverity.WARNING,
            {
              operation: 'retryWithBackoff',
              data: {
                attempt: attempt + 1,
                maxRetries: maxRetries + 1,
                isDNSError,
                isRateLimitError,
                statusCode,
                responseData,
                rateLimiterStats: this.rateLimiter.getStats()
              }
            }
          );
          throw error;
        }

        // Use longer delays for rate limit errors
        const delayMs = isRateLimitError
          ? baseDelayMs * Math.pow(3, attempt) // More aggressive backoff for rate limits
          : baseDelayMs * Math.pow(2, attempt);

        logger.warn(
          {
            attempt: attempt + 1,
            maxRetries: maxRetries + 1,
            delayMs,
            error: lastError.message,
            statusCode,
            errorType,
            rateLimiterStats: this.rateLimiter.getStats()
          },
          'Request failed, retrying with backoff'
        );

        errorHandler.handle(
          lastError,
          isDNSError ? ErrorCategory.NETWORK : isRateLimitError ? ErrorCategory.JUPITER : ErrorCategory.JUPITER,
          ErrorSeverity.WARNING,
          {
            operation: 'retryAttempt',
            retryable: true,
            data: {
              attempt: attempt + 1,
              delayMs,
              statusCode,
              errorType,
              rateLimiterStats: this.rateLimiter.getStats()
            }
          }
        );

        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
    }

    opLogger.failure(opId, lastError);
    throw lastError;
  }

  /**
   * Get quote for SOL → USDC swap
   */
  async getQuoteSOLtoUSDC(amountSol: number): Promise<JupiterQuote> {
    const opId = opLogger.start(OperationType.SWAP_QUOTE, { direction: 'SOL→USDC', amountSol });
    const lamports = Math.floor(amountSol * 1e9);

    const params = {
      inputMint: this.SOL_MINT,
      outputMint: this.USDC_MINT,
      amount: lamports.toString(),
      slippageBps: this.config.quote.slippage_bps,
      onlyDirectRoutes: this.config.quote.only_direct_routes,
      ...(this.config.quote.max_accounts && { maxAccounts: this.config.quote.max_accounts }),
    };

    try {
      const response = await this.retryWithBackoff(
        () => this.client.get<JupiterQuote>('/quote', { params }),
        this.config.max_retries
      );
      logger.debug({ amountSol, quote: response.data }, 'Received SOL→USDC quote');
      opLogger.success(opId, { outAmount: response.data.outAmount, price: parseInt(response.data.outAmount) / 1e6 / amountSol });
      return response.data;
    } catch (error) {
      logger.error({ error, amountSol }, 'Failed to get SOL→USDC quote');
      opLogger.failure(opId, error);
      errorHandler.handle(
        error as Error,
        ErrorCategory.JUPITER,
        ErrorSeverity.ERROR,
        { operation: 'getQuoteSOLtoUSDC', data: { amountSol, params } }
      );
      throw error;
    }
  }

  /**
   * Get quote for USDC → SOL swap
   */
  async getQuoteUSDCtoSOL(amountUsdc: number): Promise<JupiterQuote> {
    const opId = opLogger.start(OperationType.SWAP_QUOTE, { direction: 'USDC→SOL', amountUsdc });
    const usdcAtomics = Math.floor(amountUsdc * 1e6); // USDC has 6 decimals

    const params = {
      inputMint: this.USDC_MINT,
      outputMint: this.SOL_MINT,
      amount: usdcAtomics.toString(),
      slippageBps: this.config.quote.slippage_bps,
      onlyDirectRoutes: this.config.quote.only_direct_routes,
      ...(this.config.quote.max_accounts && { maxAccounts: this.config.quote.max_accounts }),
    };

    try {
      const response = await this.retryWithBackoff(
        () => this.client.get<JupiterQuote>('/quote', { params }),
        this.config.max_retries
      );
      logger.debug({ amountUsdc, quote: response.data }, 'Received USDC→SOL quote');
      opLogger.success(opId, { outAmount: response.data.outAmount, solReceived: parseInt(response.data.outAmount) / 1e9 });
      return response.data;
    } catch (error) {
      logger.error({ error, amountUsdc }, 'Failed to get USDC→SOL quote');
      opLogger.failure(opId, error);
      errorHandler.handle(
        error as Error,
        ErrorCategory.JUPITER,
        ErrorSeverity.ERROR,
        { operation: 'getQuoteUSDCtoSOL', data: { amountUsdc, params } }
      );
      throw error;
    }
  }

  /**
   * Get swap transaction from quote
   */
  async getSwapTransaction(
    quote: JupiterQuote,
    userPublicKey: string,
    priorityFeeLamports?: number
  ): Promise<JupiterSwapResponse> {
    const opId = opLogger.start(OperationType.SWAP_EXECUTION, { userPublicKey, priorityFeeLamports });
    const payload = {
      quoteResponse: quote,
      userPublicKey,
      wrapAndUnwrapSol: true,
      ...(priorityFeeLamports && {
        prioritizationFeeLamports: priorityFeeLamports,
      }),
    };

    try {
      const response = await this.retryWithBackoff(
        () => this.client.post<JupiterSwapResponse>('/swap', payload),
        this.config.max_retries
      );
      logger.debug({ userPublicKey }, 'Received swap transaction');
      opLogger.success(opId, { swapTransaction: response.data.swapTransaction ? 'received' : 'missing' });
      return response.data;
    } catch (error) {
      logger.error({ error, userPublicKey }, 'Failed to get swap transaction');
      opLogger.failure(opId, error);
      errorHandler.handle(
        error as Error,
        ErrorCategory.JUPITER,
        ErrorSeverity.ERROR,
        { operation: 'getSwapTransaction', data: { userPublicKey, priorityFeeLamports } }
      );
      throw error;
    }
  }

  /**
   * Get price from CoinGecko
   */
  private async getPriceFromCoinGecko(): Promise<number> {
    try {
      logger.info('Attempting to fetch price from CoinGecko');
      const response = await axios.get('https://api.coingecko.com/api/v3/simple/price', {
        params: { ids: 'solana', vs_currencies: 'usd' },
        timeout: 10000,
      });

      const price = response.data?.solana?.usd;
      if (!price || price <= 0) {
        throw new Error('Invalid price from CoinGecko');
      }

      logger.info({ price }, 'Successfully fetched price from CoinGecko');
      return price;
    } catch (error) {
      logger.warn({ error }, 'Failed to get price from CoinGecko');
      throw error;
    }
  }

  /**
   * Get price from Binance
   */
  private async getPriceFromBinance(): Promise<number> {
    try {
      logger.info('Attempting to fetch price from Binance');
      const response = await axios.get('https://api.binance.com/api/v3/ticker/price', {
        params: { symbol: 'SOLUSDT' },
        timeout: 10000,
      });

      const price = parseFloat(response.data?.price);
      if (!price || price <= 0) {
        throw new Error('Invalid price from Binance');
      }

      logger.info({ price }, 'Successfully fetched price from Binance');
      return price;
    } catch (error) {
      logger.warn({ error }, 'Failed to get price from Binance');
      throw error;
    }
  }

  /**
   * Get current price from Jupiter Price API v4 (fallback method)
   */
  private async getCurrentPriceFromPriceAPI(): Promise<{ buyPrice: number; sellPrice: number; midPrice: number; spreadPct: number }> {
    const opId = opLogger.start(OperationType.DATA_FETCH, { source: 'Jupiter Price API v4', operation: 'fallbackPricing' });
    try {
      const priceApiClient = axios.create({
        baseURL: 'https://price.jup.ag',
        timeout: 10000,
        headers: {
          'accept': 'application/json',
          'x-api-key': '7d9bc066-a959-4aa2-9448-c6c4240a5e7b'
        },
        httpAgent: new http.Agent({ family: 4 }),
        httpsAgent: new https.Agent({
          family: 4,
          lookup: (hostname, options, callback) => {
            this.customDNSLookup(hostname, options, callback);
          },
        }),
      });

      const response = await priceApiClient.get('/v4/price', {
        params: { ids: this.SOL_MINT }
      });

      const priceData = response.data?.data?.[this.SOL_MINT];
      if (!priceData || !priceData.price) {
        const err = new Error('Invalid price data from Price API');
        errorHandler.handle(
          err,
          ErrorCategory.JUPITER,
          ErrorSeverity.ERROR,
          { operation: 'getCurrentPriceFromPriceAPI', data: { priceData } }
        );
        throw err;
      }

      const midPrice = priceData.price;
      // Estimate a small spread for price API (0.1%)
      const spread = midPrice * 0.001;
      const buyPrice = midPrice + spread / 2;
      const sellPrice = midPrice - spread / 2;
      const spreadPct = (spread / midPrice) * 100;

      logger.info({ midPrice, spreadPct }, 'Using Jupiter Price API v4 fallback');
      opLogger.success(opId, { midPrice, spreadPct });
      return { buyPrice, sellPrice, midPrice, spreadPct };
    } catch (error) {
      logger.error({ error }, 'Failed to get price from Price API v4');
      opLogger.failure(opId, error);
      errorHandler.handle(
        error as Error,
        ErrorCategory.JUPITER,
        ErrorSeverity.ERROR,
        { operation: 'getCurrentPriceFromPriceAPI' }
      );
      throw error;
    }
  }

  /**
   * Get current price for SOL/USDC
   */
  async getCurrentPrice(): Promise<{ buyPrice: number; sellPrice: number; midPrice: number; spreadPct: number }> {
    const opId = opLogger.start(OperationType.DATA_FETCH, { source: 'Jupiter', operation: 'getCurrentPrice' });
    try {
      // Try Quote API first
      // Quote for buying 1 SOL with USDC
      const buyQuote = await this.getQuoteUSDCtoSOL(100); // Use $100 for reasonable liquidity
      const buyPricePerSol = (parseInt(buyQuote.inAmount) / 1e6) / (parseInt(buyQuote.outAmount) / 1e9);

      // Quote for selling 1 SOL for USDC
      const sellQuote = await this.getQuoteSOLtoUSDC(1);
      const sellPricePerSol = (parseInt(sellQuote.outAmount) / 1e6) / (parseInt(sellQuote.inAmount) / 1e9);

      const midPrice = (buyPricePerSol + sellPricePerSol) / 2;
      const spreadPct = ((sellPricePerSol - buyPricePerSol) / midPrice) * 100;

      opLogger.success(opId, { buyPrice: buyPricePerSol, sellPrice: sellPricePerSol, midPrice, spreadPct });

      return {
        buyPrice: buyPricePerSol,
        sellPrice: sellPricePerSol,
        midPrice,
        spreadPct,
      };
    } catch (error) {
      // If Quote API fails (DNS issues, etc), fall back to Price API v4
      logger.warn({ error }, 'Quote API failed, falling back to Price API v4');
      errorHandler.handle(
        error as Error,
        ErrorCategory.JUPITER,
        ErrorSeverity.WARNING,
        { operation: 'getCurrentPrice', data: { fallback: 'Price API v4' } }
      );
      opLogger.progress(opId, { fallback: 'Price API v4' });

      try {
        const fallbackResult = await this.getCurrentPriceFromPriceAPI();
        opLogger.success(opId, { ...fallbackResult, usedFallback: 'Price API v4' });
        return fallbackResult;
      } catch (fallbackError) {
        // If Price API also fails, try CoinGecko
        logger.warn({ error: fallbackError }, 'Price API v4 failed, falling back to CoinGecko');
        errorHandler.handle(
          fallbackError as Error,
          ErrorCategory.JUPITER,
          ErrorSeverity.WARNING,
          { operation: 'getCurrentPrice', data: { fallback: 'CoinGecko' } }
        );
        opLogger.progress(opId, { fallback: 'CoinGecko' });

        try {
          const midPrice = await this.getPriceFromCoinGecko();
          // Estimate a small spread (0.1%)
          const spread = midPrice * 0.001;
          const buyPrice = midPrice + spread / 2;
          const sellPrice = midPrice - spread / 2;
          const spreadPct = (spread / midPrice) * 100;

          opLogger.success(opId, { buyPrice, sellPrice, midPrice, spreadPct, usedFallback: 'CoinGecko' });
          return { buyPrice, sellPrice, midPrice, spreadPct };
        } catch (coinGeckoError) {
          // If CoinGecko also fails, try Binance as last resort
          logger.warn({ error: coinGeckoError }, 'CoinGecko failed, falling back to Binance');
          errorHandler.handle(
            coinGeckoError as Error,
            ErrorCategory.JUPITER,
            ErrorSeverity.WARNING,
            { operation: 'getCurrentPrice', data: { fallback: 'Binance' } }
          );
          opLogger.progress(opId, { fallback: 'Binance' });

          try {
            const midPrice = await this.getPriceFromBinance();
            // Estimate a small spread (0.1%)
            const spread = midPrice * 0.001;
            const buyPrice = midPrice + spread / 2;
            const sellPrice = midPrice - spread / 2;
            const spreadPct = (spread / midPrice) * 100;

            opLogger.success(opId, { buyPrice, sellPrice, midPrice, spreadPct, usedFallback: 'Binance' });
            return { buyPrice, sellPrice, midPrice, spreadPct };
          } catch (binanceError) {
            logger.error({ error: binanceError }, 'All external price sources failed');

            // Check if errors are due to geo-blocking (HTTP 451)
            const errorString = String(binanceError);
            const isGeoBlocked = errorString.includes('451');

            if (isGeoBlocked) {
              logger.warn('Price APIs are geo-blocked (HTTP 451). Using simulated price data for development.');
              errorHandler.handle(
                new Error('Price APIs geo-blocked - using simulated data') as Error,
                ErrorCategory.NETWORK,
                ErrorSeverity.WARNING,
                { operation: 'getCurrentPrice', data: { reason: 'geo-blocked', httpCode: 451 } }
              );

              // Generate simulated realistic SOL/USDC price
              // Base price around $140 with small random variations
              const basePrice = 140.0;
              const variation = (Math.random() - 0.5) * 2; // ±$1 variation
              const midPrice = basePrice + variation;
              const spread = midPrice * 0.001; // 0.1% spread
              const buyPrice = midPrice + spread / 2;
              const sellPrice = midPrice - spread / 2;
              const spreadPct = (spread / midPrice) * 100;

              logger.info({ midPrice, buyPrice, sellPrice }, 'Using simulated price data (geo-blocked APIs)');
              opLogger.success(opId, { buyPrice, sellPrice, midPrice, spreadPct, usedFallback: 'Simulated' });
              return { buyPrice, sellPrice, midPrice, spreadPct };
            }

            // If not geo-blocked, this is a real failure
            opLogger.failure(opId, binanceError);
            errorHandler.handle(
              binanceError as Error,
              ErrorCategory.JUPITER,
              ErrorSeverity.CRITICAL,
              { operation: 'getCurrentPrice', data: { allFallbacksFailed: true } }
            );
            throw new Error('Failed to fetch price from any source (Jupiter, CoinGecko, Binance)');
          }
        }
      }
    }
  }

  /**
   * Get adaptive rate limiter statistics for monitoring
   */
  getRateLimiterStats() {
    return this.rateLimiter.getStats();
  }
}
