/**
 * Trader
 * Executes trades via Jupiter and Solana
 */

import { VersionedTransaction } from '@solana/web3.js';
import { getDatabase } from '../lib/database.js';
import { getLogger } from '../lib/logger.js';
import { JupiterClient } from './jupiter-client.js';
import { SolanaClient, type TransactionResult } from './solana-client.js';
import { JITOClient, JITOError } from './jito-client.js';
import { PositionManager } from './position-manager.js';
import { type ExecutionConfig, type JITOConfig, type SimulationConfig } from '../types/config.js';

const logger = getLogger('trader');

export interface TradeRequest {
  side: 'BUY' | 'SELL';
  notionalUsdc: number;
  slippageBps?: number;
}

export interface TradeResult {
  success: boolean;
  signature: string | null;
  fillId: number | null;
  executedQty: number;
  executedPrice: number;
  error: string | null;
}

export class Trader {
  private jupiterClient: JupiterClient;
  private solanaClient: SolanaClient;
  private jitoClient: JITOClient | null = null;
  private positionManager: PositionManager;
  private config: ExecutionConfig;
  private jitoConfig: JITOConfig | null = null;
  private simulationMode: boolean = false;
  private simulationConfig: SimulationConfig | null = null;

  constructor(
    jupiterClient: JupiterClient,
    solanaClient: SolanaClient,
    positionManager: PositionManager,
    config: ExecutionConfig,
    jitoClient?: JITOClient,
    jitoConfig?: JITOConfig,
    simulationMode?: boolean,
    simulationConfig?: SimulationConfig
  ) {
    this.jupiterClient = jupiterClient;
    this.solanaClient = solanaClient;
    this.positionManager = positionManager;
    this.config = config;
    this.jitoClient = jitoClient || null;
    this.jitoConfig = jitoConfig || null;
    this.simulationMode = simulationMode || false;
    this.simulationConfig = simulationConfig || null;

    logger.info(
      {
        jitoEnabled: this.jitoClient?.isEnabled() || false,
        simulationMode: this.simulationMode,
      },
      'Trader initialized'
    );
  }

  /**
   * Execute a trade
   */
  async executeTrade(request: TradeRequest): Promise<TradeResult> {
    const startTime = Date.now();

    try {
      logger.info(
        {
          side: request.side,
          notionalUsdc: request.notionalUsdc,
        },
        'Executing trade'
      );

      // Validate request
      if (request.notionalUsdc < this.config.min_trade_usdc) {
        throw new Error(
          `Trade size ${request.notionalUsdc} is below minimum ${this.config.min_trade_usdc}`
        );
      }

      if (request.notionalUsdc > this.config.max_trade_usdc) {
        throw new Error(
          `Trade size ${request.notionalUsdc} exceeds maximum ${this.config.max_trade_usdc}`
        );
      }

      // Get quote
      const quote = await this.getQuote(request);

      let txResult: TransactionResult;
      let executedQty: number;
      let executedPrice: number;

      if (this.simulationMode) {
        // ===== SIMULATION PATH =====
        logger.info('Simulating trade execution (no blockchain transaction)');
        txResult = await this.simulateTransaction(request, quote);

        // Calculate simulated execution details (with realistic slippage)
        executedQty = request.side === 'BUY'
          ? parseInt(quote.outAmount) / 1e9  // SOL
          : parseInt(quote.inAmount) / 1e9;  // SOL

        executedPrice = request.side === 'BUY'
          ? request.notionalUsdc / executedQty
          : (parseInt(quote.outAmount) / 1e6) / executedQty;

        // Update simulated wallet balances
        this.updateSimulatedBalances(request, executedQty, executedPrice);
      } else {
        // ===== REAL EXECUTION PATH =====
        // Get swap transaction
        const swapResponse = await this.jupiterClient.getSwapTransaction(
          quote,
          this.solanaClient.getWalletPublicKey().toBase58(),
          this.config.priority_fee_lamports
        );

        // Deserialize transaction
        const swapTransactionBuf = Buffer.from(swapResponse.swapTransaction, 'base64');
        const transaction = VersionedTransaction.deserialize(swapTransactionBuf);

        // Try JITO MEV protection first if enabled
        if (this.jitoClient && this.jitoConfig?.enabled) {
          try {
            logger.info('Attempting MEV-protected execution via JITO');

            const jitoResult = await this.jitoClient.sendSwapBundle(
              transaction,
              request.notionalUsdc
            );

            txResult = {
              signature: jitoResult.signature,
              slot: jitoResult.slot,
              confirmed: jitoResult.confirmed,
              error: null,
            };

            logger.info({ signature: jitoResult.signature }, 'JITO bundle execution successful');
          } catch (error) {
            if (error instanceof JITOError) {
              logger.warn(
                {
                  error: error.message,
                  code: error.code,
                },
                'JITO execution failed, falling back to standard RPC'
              );

              // Fallback to standard RPC if JITO fails and fallback is enabled
              if (this.jitoConfig?.fallback_to_rpc) {
                // Sign transaction with wallet
                const wallet = this.solanaClient.getWallet();
                transaction.sign([wallet]);

                txResult = await this.solanaClient.sendAndConfirmTransaction(
                  transaction,
                  this.config.confirmation.timeout_seconds
                );
              } else {
                throw error;
              }
            } else {
              throw error;
            }
          }
        } else {
          // Standard RPC execution (JITO disabled)
          const wallet = this.solanaClient.getWallet();
          transaction.sign([wallet]);

          txResult = await this.solanaClient.sendAndConfirmTransaction(
            transaction,
            this.config.confirmation.timeout_seconds
          );
        }

        if (!txResult.confirmed || txResult.error) {
          throw new Error(`Transaction failed: ${txResult.error || 'Unknown error'}`);
        }

        // Extract execution details
        executedQty = request.side === 'BUY'
          ? parseInt(quote.outAmount) / 1e9 // SOL
          : parseInt(quote.inAmount) / 1e9; // SOL

        executedPrice = request.side === 'BUY'
          ? request.notionalUsdc / executedQty
          : (parseInt(quote.outAmount) / 1e6) / executedQty;
      }

      // Store fill in database (WITH simulated flag)
      const fillId = this.storeFill({
        signature: txResult.signature,
        timestamp: Date.now(),
        side: request.side,
        baseQty: executedQty,
        quoteQty: request.side === 'BUY' ? request.notionalUsdc : parseInt(quote.outAmount) / 1e6,
        price: executedPrice,
        slot: txResult.slot,
        fee: 0, // TODO: Extract fee from transaction
        simulated: this.simulationMode,
      });

      // Update position
      if (request.side === 'BUY') {
        this.positionManager.createLot(fillId);
      } else {
        const currentPrice = executedPrice;
        this.positionManager.reduceLots(fillId, currentPrice);
      }

      const duration = Date.now() - startTime;

      logger.info(
        {
          signature: txResult.signature,
          side: request.side,
          qty: executedQty.toFixed(4),
          price: executedPrice.toFixed(2),
          duration,
          simulated: this.simulationMode,
        },
        'Trade executed successfully'
      );

      return {
        success: true,
        signature: txResult.signature,
        fillId,
        executedQty,
        executedPrice,
        error: null,
      };
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : String(error);

      logger.error(
        {
          error,
          side: request.side,
          notionalUsdc: request.notionalUsdc,
        },
        'Trade execution failed'
      );

      return {
        success: false,
        signature: null,
        fillId: null,
        executedQty: 0,
        executedPrice: 0,
        error: errorMessage,
      };
    }
  }

  /**
   * Get quote from Jupiter
   */
  private async getQuote(request: TradeRequest): Promise<any> {
    if (request.side === 'BUY') {
      // BUY: USDC → SOL
      return await this.jupiterClient.getQuoteUSDCtoSOL(request.notionalUsdc);
    } else {
      // SELL: SOL → USDC
      // Need to get current price to convert notional to SOL amount
      const currentPrice = await this.getCurrentPrice();
      const solAmount = request.notionalUsdc / currentPrice;
      return await this.jupiterClient.getQuoteSOLtoUSDC(solAmount);
    }
  }

  /**
   * Get current mid price
   */
  private async getCurrentPrice(): Promise<number> {
    const priceData = await this.jupiterClient.getCurrentPrice();
    return priceData.midPrice;
  }

  /**
   * Store fill in database
   */
  private storeFill(fill: {
    signature: string;
    timestamp: number;
    side: 'BUY' | 'SELL';
    baseQty: number;
    quoteQty: number;
    price: number;
    slot: number;
    fee: number;
    simulated: boolean;
  }): number {
    const db = getDatabase();

    const stmt = db.prepare(`
      INSERT INTO fills (
        signature,
        timestamp,
        side,
        base_qty,
        quote_qty,
        price,
        slot,
        fee,
        confirmed_at,
        simulated
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const result = stmt.run(
      fill.signature,
      fill.timestamp,
      fill.side,
      fill.baseQty,
      fill.quoteQty,
      fill.price,
      fill.slot,
      fill.fee,
      Date.now(),
      fill.simulated ? 1 : 0
    );

    return result.lastInsertRowid as number;
  }

  /**
   * Execute multiple trades (batch)
   */
  async executeTrades(requests: TradeRequest[]): Promise<TradeResult[]> {
    const results: TradeResult[] = [];

    for (const request of requests) {
      const result = await this.executeTrade(request);
      results.push(result);

      // If a trade fails, stop executing further trades
      if (!result.success) {
        logger.warn('Trade failed, stopping batch execution');
        break;
      }

      // Small delay between trades to avoid rate limits
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    return results;
  }

  /**
   * Get execution summary
   */
  getExecutionSummary(results: TradeResult[]): {
    total: number;
    successful: number;
    failed: number;
    totalQty: number;
    avgPrice: number;
  } {
    const successful = results.filter((r) => r.success).length;
    const failed = results.filter((r) => !r.success).length;
    const totalQty = results.reduce((sum, r) => sum + r.executedQty, 0);
    const totalNotional = results.reduce((sum, r) => sum + r.executedQty * r.executedPrice, 0);
    const avgPrice = totalQty > 0 ? totalNotional / totalQty : 0;

    return {
      total: results.length,
      successful,
      failed,
      totalQty,
      avgPrice,
    };
  }

  /**
   * Simulate a transaction (no blockchain execution)
   */
  private async simulateTransaction(
    _request: TradeRequest,
    _quote: any
  ): Promise<TransactionResult> {
    // Generate a fake signature
    const signature = `SIM_${Date.now()}_${Math.random().toString(36).substring(7)}`;

    // Apply configured trade delay or default delay (50-200ms)
    const delay = this.simulationConfig?.trade_delay_ms ?? (50 + Math.random() * 150);
    if (delay > 0) {
      await new Promise(resolve => setTimeout(resolve, delay));
    }

    // Simulate transaction failure based on configured failure rate
    if (this.simulationConfig?.simulate_transaction_failures) {
      const failureRate = this.simulationConfig.failure_rate_pct || 0;
      if (Math.random() * 100 < failureRate) {
        logger.warn({ failureRate }, 'Simulated transaction failure triggered');
        throw new Error('Simulated transaction failure');
      }
    }

    return {
      signature,
      slot: Math.floor(Date.now() / 400), // Approximate slot number
      confirmed: true,
      error: null,
    };
  }

  /**
   * Update simulated wallet balances
   */
  private updateSimulatedBalances(
    request: TradeRequest,
    executedQty: number,
    executedPrice: number
  ): void {
    const db = getDatabase();

    if (request.side === 'BUY') {
      // BUY: Decrease USDC, increase SOL
      const usdcSpent = executedQty * executedPrice;
      db.prepare(`
        UPDATE simulated_wallet
        SET
          sol_balance = sol_balance + ?,
          usdc_balance = usdc_balance - ?,
          last_updated = ?
        WHERE id = 1
      `).run(executedQty, usdcSpent, Date.now());

      logger.debug({
        side: request.side,
        qty: executedQty,
        price: executedPrice,
        usdcSpent
      }, 'Updated simulated balances (BUY)');
    } else {
      // SELL: Decrease SOL, increase USDC
      const usdcReceived = executedQty * executedPrice;
      db.prepare(`
        UPDATE simulated_wallet
        SET
          sol_balance = sol_balance - ?,
          usdc_balance = usdc_balance + ?,
          last_updated = ?
        WHERE id = 1
      `).run(executedQty, usdcReceived, Date.now());

      logger.debug({
        side: request.side,
        qty: executedQty,
        price: executedPrice,
        usdcReceived
      }, 'Updated simulated balances (SELL)');
    }
  }
}
