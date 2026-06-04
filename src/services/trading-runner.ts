/**
 * Trading Runner Service
 * Main trading loop that executes the mathematical algorithm
 */

import { loadConfig } from '../lib/config-loader.js';
import { initializeDatabase, getDatabase } from '../lib/database.js';
import { getLogger } from '../lib/logger.js';
import { loadState, saveState, updateServiceHealth } from '../lib/state-manager.js';
import { calculateRSI, calculateMomentum } from '../lib/math-utils.js';
import { executeAlgorithm, validateInputs, createAlgorithmInputs } from '../algorithm/index.js';
import { JupiterClient } from '../execution/jupiter-client.js';
import { SolanaClient } from '../execution/solana-client.js';
import { JITOClient } from '../execution/jito-client.js';
import { PositionManager } from '../execution/position-manager.js';
import { Trader, type TradeRequest } from '../execution/trader.js';
import { type AlgorithmOutput } from '../types/algorithm.js';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);

const logger = getLogger('trading-runner');

interface MarketState {
  price: number;
  ema: number;
  volatility: number;
  spreadPct: number;
  rsi: number | null;
  momentum: number | null;
}

class TradingRunnerService {
  private config: ReturnType<typeof loadConfig>;
  private jupiterClient: JupiterClient;
  private solanaClient: SolanaClient;
  private jitoClient: JITOClient | null = null;
  private positionManager: PositionManager;
  private trader: Trader;
  private intervalId: NodeJS.Timeout | null = null;
  private running: boolean = false;
  private paused: boolean = false;
  private simulationMode: boolean = false;

  constructor() {
    logger.info('Initializing Trading Runner Service');

    // Load configuration
    this.config = loadConfig();

    // Check if simulation mode is enabled
    this.simulationMode = this.config.simulation?.enabled || false;

    if (this.simulationMode) {
      logger.warn('⚠️  SIMULATION MODE ENABLED - No real blockchain transactions will be executed');
    }

    // Initialize database
    initializeDatabase(this.config);

    // Initialize clients
    this.jupiterClient = new JupiterClient(this.config.jupiter);
    this.solanaClient = new SolanaClient(this.config.rpc);
    this.positionManager = new PositionManager(this.simulationMode);

    // Load wallet
    this.solanaClient.loadWallet(this.config.wallet.keypair_path);

    // Initialize JITO client if enabled (skip in simulation mode)
    if (this.config.jito.enabled && !this.simulationMode) {
      this.jitoClient = new JITOClient(
        this.config.jito,
        this.solanaClient.getConnection(),
        this.solanaClient.getWallet()
      );
      logger.info('JITO MEV protection enabled');
    } else {
      if (this.simulationMode) {
        logger.info('JITO MEV protection disabled (simulation mode)');
      } else {
        logger.info('JITO MEV protection disabled');
      }
    }

    // Initialize trader
    this.trader = new Trader(
      this.jupiterClient,
      this.solanaClient,
      this.positionManager,
      this.config.execution,
      this.jitoClient ?? undefined,
      this.config.jito ?? undefined,
      this.simulationMode,
      this.config.simulation
    );

    logger.info({
      simulationMode: this.simulationMode
    }, 'Trading Runner Service initialized');
  }

  /**
   * Start the trading loop
   */
  start(): void {
    if (this.running) {
      logger.warn('Service already running');
      return;
    }

    this.running = true;
    this.paused = false;
    const intervalSeconds = this.config.execution.loop_interval_seconds;

    // Update state with simulation mode
    const state = loadState();
    if (!state.simulation) {
      state.simulation = {
        mode: this.simulationMode,
        balances: {
          sol: this.config.simulation?.initial_sol_balance || 10.0,
          usdc: this.config.simulation?.initial_usdc_balance || 10000.0,
          last_updated: Date.now(),
        },
      };
    } else {
      state.simulation.mode = this.simulationMode;
    }
    saveState(state);

    logger.info({
      intervalSeconds,
      simulationMode: this.simulationMode
    }, 'Starting trading loop');

    // Run immediately, then on interval
    this.executeTradingLoop().catch((error) => {
      logger.error({ error }, 'Error in initial trading loop');
    });

    this.intervalId = setInterval(() => {
      if (!this.paused) {
        this.executeTradingLoop().catch((error) => {
          logger.error({ error }, 'Error in trading loop');
        });
      }
    }, intervalSeconds * 1000);
  }

  /**
   * Stop the trading loop
   */
  stop(): void {
    if (!this.running) {
      logger.warn('Service not running');
      return;
    }

    logger.info('Stopping trading loop');

    if (this.intervalId) {
      clearInterval(this.intervalId);
      this.intervalId = null;
    }

    this.running = false;
    this.paused = false;
  }

  /**
   * Pause trading (stop executing trades but keep loop running)
   */
  pause(): void {
    logger.info('Pausing trading');
    this.paused = true;
  }

  /**
   * Resume trading
   */
  resume(): void {
    logger.info('Resuming trading');
    this.paused = false;
  }

  /**
   * Get service status
   */
  getStatus(): { running: boolean; paused: boolean } {
    return {
      running: this.running,
      paused: this.paused
    };
  }

  /**
   * Set simulation mode (toggles simulation on/off dynamically)
   */
  setSimulationMode(enabled: boolean): void {
    const previousMode = this.simulationMode;
    this.simulationMode = enabled;

    logger.info({ previousMode, newMode: enabled }, 'Simulation mode toggled');

    // Update state
    const state = loadState();
    if (!state.simulation) {
      state.simulation = {
        mode: enabled,
        balances: {
          sol: this.config.simulation?.initial_sol_balance || 10.0,
          usdc: this.config.simulation?.initial_usdc_balance || 10000.0,
          last_updated: Date.now(),
        },
      };
    } else {
      state.simulation.mode = enabled;
    }
    saveState(state);

    // Reinitialize position manager with new simulation mode
    this.positionManager = new PositionManager(enabled);

    // Reinitialize trader with new simulation mode
    this.trader = new Trader(
      this.jupiterClient,
      this.solanaClient,
      this.positionManager,
      this.config.execution,
      this.jitoClient ?? undefined,
      this.config.jito ?? undefined,
      enabled,
      this.config.simulation
    );

    if (enabled) {
      logger.warn('⚠️  SIMULATION MODE ENABLED - No real blockchain transactions will be executed');
    } else {
      logger.warn('⚠️  SIMULATION MODE DISABLED - Real blockchain transactions will be executed');
    }
  }

  /**
   * Update simulation configuration
   */
  updateSimulationConfig(config: {
    initial_sol_balance?: number;
    initial_usdc_balance?: number;
    trade_delay_ms?: number;
    simulate_transaction_failures?: boolean;
    failure_rate_pct?: number;
  }): void {
    if (!this.config.simulation) {
      this.config.simulation = {
        enabled: this.simulationMode,
        initial_sol_balance: config.initial_sol_balance ?? 10.0,
        initial_usdc_balance: config.initial_usdc_balance ?? 10000.0,
        use_real_slippage: true,
        slippage_bps_override: null,
        simulate_transaction_failures: config.simulate_transaction_failures ?? false,
        failure_rate_pct: config.failure_rate_pct ?? 0,
        trade_delay_ms: config.trade_delay_ms ?? 0,
      };
    } else {
      if (typeof config.initial_sol_balance === 'number') {
        this.config.simulation.initial_sol_balance = config.initial_sol_balance;
      }
      if (typeof config.initial_usdc_balance === 'number') {
        this.config.simulation.initial_usdc_balance = config.initial_usdc_balance;
      }
      if (typeof config.trade_delay_ms === 'number') {
        this.config.simulation.trade_delay_ms = config.trade_delay_ms;
      }
      if (typeof config.simulate_transaction_failures === 'boolean') {
        this.config.simulation.simulate_transaction_failures = config.simulate_transaction_failures;
      }
      if (typeof config.failure_rate_pct === 'number') {
        this.config.simulation.failure_rate_pct = config.failure_rate_pct;
      }
    }

    logger.info({ config }, 'Simulation configuration updated');
  }

  /**
   * Get current configuration
   */
  getConfig(): ReturnType<typeof loadConfig> {
    return this.config;
  }

  /**
   * Apply a new configuration
   */
  applyConfig(config: ReturnType<typeof loadConfig>): void {
    const previousSimulationMode = this.simulationMode;
    this.config = config;
    this.simulationMode = config.simulation?.enabled || false;

    logger.info({ config }, 'Configuration applied');

    // If simulation mode changed, reinitialize components
    if (previousSimulationMode !== this.simulationMode) {
      this.setSimulationMode(this.simulationMode);
    }
  }

  /**
   * Execute one iteration of the trading loop
   */
  private async executeTradingLoop(): Promise<void> {
    const loopStart = Date.now();

    try {
      logger.debug('Starting trading loop iteration');

      // Load market state
      const marketState = this.loadMarketState();

      if (!marketState) {
        logger.warn('Insufficient market data, skipping iteration');
        return;
      }

      // Load position state
      const state = loadState();
      const position = state.position?.x || 0;
      const targetPosition = state.position?.x_target || 0;

      // Check if trading is enabled
      if (!this.config.services.trading_runner.enabled) {
        logger.debug('Trading runner disabled in config');
        return;
      }

      // Create algorithm inputs
      const algorithmInputs = createAlgorithmInputs({
        price: marketState.price,
        ema: marketState.ema,
        volatility: marketState.volatility,
        spreadPct: marketState.spreadPct,
        position,
        targetPosition,
        loopIntervalSeconds: this.config.execution.loop_interval_seconds,
        rsi: marketState.rsi || undefined,
        momentum: marketState.momentum || undefined,
      });

      // Validate inputs
      if (!validateInputs(algorithmInputs)) {
        logger.error({ algorithmInputs }, 'Invalid algorithm inputs');
        return;
      }

      // Execute algorithm
      const algorithmOutput = executeAlgorithm(algorithmInputs, this.config.algorithm);

      // Store algorithm execution in database
      this.storeAlgorithmExecution(algorithmOutput);

      // Check if we should execute trades
      if (!algorithmOutput.execution.should_execute) {
        logger.debug('No trades to execute this iteration');
        return;
      }

      // Check risk limits
      if (!this.checkRiskLimits(algorithmOutput)) {
        logger.warn('Risk limits exceeded, skipping execution');
        return;
      }

      // Execute trades
      const tradeRequests: TradeRequest[] = algorithmOutput.execution.orders.map((order) => ({
        side: order.side,
        notionalUsdc: order.notional_usdc,
      }));

      logger.info(
        {
          numOrders: tradeRequests.length,
          totalNotional: tradeRequests.reduce((sum, t) => sum + t.notionalUsdc, 0).toFixed(2),
          side: tradeRequests[0]?.side,
        },
        'Executing trades'
      );

      const tradeResults = await this.trader.executeTrades(tradeRequests);

      // Log execution summary
      const summary = this.trader.getExecutionSummary(tradeResults);

      logger.info(
        {
          total: summary.total,
          successful: summary.successful,
          failed: summary.failed,
          totalQty: summary.totalQty.toFixed(4),
          avgPrice: summary.avgPrice.toFixed(2),
        },
        'Trading iteration complete'
      );

      // Update state with latest position
      const positionSummary = this.positionManager.getPositionSummary(marketState.price);
      this.updateState({
        position: positionSummary.totalQty,
        exposure: positionSummary.totalCost,
        lastExecutionTime: Date.now(),
        algorithmOutput,
      });

      const loopDuration = Date.now() - loopStart;
      logger.debug({ duration: loopDuration }, 'Trading loop iteration complete');

      // Update health status to healthy
      updateServiceHealth('trading_runner', 'healthy');
    } catch (error) {
      logger.error({ error }, 'Error in trading loop');

      // Log error to events table
      this.logEvent('TRADING_LOOP_ERROR', 'ERROR', 'Trading loop error', {
        error: error instanceof Error ? error.message : String(error),
      });

      // Update health status to unhealthy
      updateServiceHealth('trading_runner', 'unhealthy');
    }
  }

  /**
   * Load current market state from database
   */
  private loadMarketState(): MarketState | null {
    const db = getDatabase();

    try {
      // Get latest quote
      const quote = db
        .prepare('SELECT mid_price, spread_pct FROM quotes ORDER BY timestamp DESC LIMIT 1')
        .get() as { mid_price: number; spread_pct: number } | undefined;

      if (!quote) {
        logger.warn('No quotes available');
        return null;
      }

      // Get latest EMA
      const ema = db
        .prepare('SELECT ema_value FROM ema_history ORDER BY timestamp DESC LIMIT 1')
        .get() as { ema_value: number } | undefined;

      if (!ema) {
        logger.warn('No EMA available');
        return null;
      }

      // Get latest volatility
      const volatility = db
        .prepare('SELECT volatility FROM volatility_history ORDER BY timestamp DESC LIMIT 1')
        .get() as { volatility: number } | undefined;

      if (!volatility) {
        logger.warn('No volatility available');
        return null;
      }

      // Calculate RSI if enabled
      let rsi: number | null = null;
      if (this.config.strategy.rsi.enabled) {
        const period = this.config.strategy.rsi.period;
        const recentPrices = db
          .prepare(`SELECT mid_price FROM quotes ORDER BY timestamp DESC LIMIT ?`)
          .all(period + 10) as { mid_price: number }[];

        if (recentPrices.length >= period + 1) {
          const prices = recentPrices.reverse().map((r) => r.mid_price);
          rsi = calculateRSI(prices, period);
        }
      }

      // Calculate momentum if enabled
      let momentum: number | null = null;
      if (this.config.strategy.momentum.enabled) {
        const windowSeconds = this.config.strategy.momentum.window_seconds;
        const windowStart = Date.now() - windowSeconds * 1000;

        const recentPrices = db
          .prepare(`SELECT mid_price FROM quotes WHERE timestamp >= ? ORDER BY timestamp ASC`)
          .all(windowStart) as { mid_price: number }[];

        if (recentPrices.length >= 2) {
          const prices = recentPrices.map((r) => r.mid_price);
          momentum = calculateMomentum(prices);
        }
      }

      return {
        price: quote.mid_price,
        ema: ema.ema_value,
        volatility: volatility.volatility,
        spreadPct: quote.spread_pct,
        rsi,
        momentum,
      };
    } catch (error) {
      logger.error({ error }, 'Failed to load market state');
      return null;
    }
  }

  /**
   * Store algorithm execution in database
   */
  private storeAlgorithmExecution(output: AlgorithmOutput): void {
    const db = getDatabase();

    try {
      const stmt = db.prepare(`
        INSERT INTO algorithm_executions (
          timestamp, loop_interval_ms,
          price, ema, delta, volatility, spread_pct, rsi, momentum,
          position, target_position,
          signal_mr, signal_rsi, signal_mom,
          pressure_u, pressure_u_adj, intensity, direction,
          rate_lambda, n_orders, flow_f, slice_notional,
          orders_executed, total_volume
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const delta = (output.inputs.EMA - output.inputs.P) / output.inputs.EMA;

      stmt.run(
        Date.now(),
        output.inputs.T_loop * 1000,
        output.inputs.P,
        output.inputs.EMA,
        delta,
        output.inputs.σ,
        output.inputs.S * 100,
        output.inputs.RSI || null,
        output.inputs.m || null,
        output.inputs.x,
        output.inputs.x_target,
        output.signals.mr,
        output.signals.rsi_term || null,
        output.signals.mom_term || null,
        output.pressure.u,
        output.pressure.u_adj,
        output.intensity.I,
        output.intensity.dir,
        output.rate.λ,
        output.rate.n_orders,
        output.size.F,
        output.size.slice_notional,
        output.execution.orders.length,
        output.execution.orders.reduce((sum, o) => sum + o.notional_usdc, 0)
      );
    } catch (error) {
      logger.error({ error }, 'Failed to store algorithm execution');
    }
  }

  /**
   * Check risk limits
   */
  private checkRiskLimits(output: AlgorithmOutput): boolean {
    // Check max position
    if (Math.abs(output.inputs.x) >= this.config.risk.max_position_sol) {
      logger.warn({ position: output.inputs.x }, 'Max position limit reached');
      return false;
    }

    // Check max exposure
    const positionSummary = this.positionManager.getPositionSummary(output.inputs.P);
    if (positionSummary.totalCost >= this.config.risk.max_exposure_usdc) {
      logger.warn({ exposure: positionSummary.totalCost }, 'Max exposure limit reached');
      return false;
    }

    // Check circuit breakers
    // Additional circuit breaker checks can be added here

    return true;
  }

  /**
   * Update state
   */
  private updateState(update: {
    position: number;
    exposure: number;
    lastExecutionTime: number;
    algorithmOutput: AlgorithmOutput;
  }): void {
    try {
      const state = loadState();

      state.position = {
        ...(state.position || {}),
        x: update.position,
        x_target: update.algorithmOutput.inputs.x_target,
      };

      state.last_execution = {
        timestamp: update.lastExecutionTime,
        u_adj: update.algorithmOutput.pressure.u_adj,
        intensity: update.algorithmOutput.intensity.I,
        rate: update.algorithmOutput.rate.λ,
        flow: update.algorithmOutput.size.F,
        direction: update.algorithmOutput.intensity.dir,
        orders_executed: update.algorithmOutput.execution.orders.length,
      };

      state.updated_at = Date.now();

      saveState(state);
    } catch (error) {
      logger.error({ error }, 'Failed to update state');
    }
  }

  /**
   * Log event to database
   */
  private logEvent(
    eventType: string,
    severity: string,
    message: string,
    data?: Record<string, unknown>
  ): void {
    try {
      const db = getDatabase();

      const stmt = db.prepare(`
        INSERT INTO events (timestamp, event_type, severity, message, service, data)
        VALUES (?, ?, ?, ?, ?, ?)
      `);

      stmt.run(
        Date.now(),
        eventType,
        severity,
        message,
        'trading-runner',
        data ? JSON.stringify(data) : null
      );
    } catch (error) {
      logger.error({ error }, 'Failed to log event to database');
    }
  }
}

// ============================================================================
// Main execution when run directly
// ============================================================================

function main() {
  logger.info('Starting Trading Runner Service');

  const service = new TradingRunnerService();

  // Handle graceful shutdown
  const shutdown = () => {
    logger.info('Received shutdown signal');
    service.stop();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  // Check auto-start config
  const config = loadConfig();

  // Set global service instance for API access
  serviceInstance = service;

  // Keep process alive by setting up an interval (even if trading doesn't auto-start)
  // This prevents the process from exiting while waiting for manual start
  const keepAliveInterval = setInterval(() => {
    // This is just a heartbeat to keep the process alive
    // The trading loop will run separately if started
  }, 30000); // 30 seconds

  // Make sure we clean up the keepAlive interval on shutdown
  const originalShutdown = process.listeners('SIGINT')[0] as () => void;
  process.removeAllListeners('SIGINT');
  process.removeAllListeners('SIGTERM');
  process.on('SIGINT', () => {
    clearInterval(keepAliveInterval);
    originalShutdown();
  });
  process.on('SIGTERM', () => {
    clearInterval(keepAliveInterval);
    originalShutdown();
  });

  if (config.services.trading_runner.auto_start) {
    // Start service
    service.start();

    // Log event
    const db = getDatabase();
    const stmt = db.prepare(`
      INSERT INTO events (timestamp, event_type, severity, message, service)
      VALUES (?, ?, ?, ?, ?)
    `);
    stmt.run(Date.now(), 'SERVICE_START', 'INFO', 'Trading Runner Service started', 'trading-runner');
  } else {
    logger.warn('Auto-start disabled, service will not start automatically');
    logger.info('Call service.start() to begin trading');
    logger.info('Service initialized and waiting for start command');
  }
}

// Global service instance (for API access)
let serviceInstance: TradingRunnerService | null = null;

export function getServiceInstance(): TradingRunnerService | null {
  return serviceInstance;
}

// Run if executed directly
if (import.meta.url === `file://${__filename}`) {
  main();
}

export { TradingRunnerService };
