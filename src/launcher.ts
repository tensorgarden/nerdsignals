#!/usr/bin/env node
/**
 * NerdSignals - Unified Service Launcher
 *
 * Single launcher that orchestrates all services with comprehensive
 * health monitoring, logging, and error handling.
 */

import { spawn, ChildProcess } from 'child_process';
import { createLogger } from './lib/logger.js';
import { createErrorHandler, setupGlobalErrorHandlers, ErrorCategory, ErrorSeverity } from './lib/error-handler.js';
import { createOperationLogger, OperationType } from './lib/operation-logger.js';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);

const logger = createLogger({ service: 'launcher' });
const errorHandler = createErrorHandler('launcher');
const opLogger = createOperationLogger('launcher');

// Setup global error handlers
setupGlobalErrorHandlers('launcher');

interface ServiceConfig {
  name: string;
  script: string;
  enabled: boolean;
  critical: boolean; // If true, launcher exits if this service fails
  restartOnFail: boolean;
  maxRestarts: number;
  restartDelay: number; // ms
  healthCheckInterval?: number; // ms
  startupDelay?: number; // ms to wait before starting next service
}

interface ServiceState {
  process: ChildProcess | null;
  restartCount: number;
  lastStart: number;
  lastRestart: number;
  status: 'starting' | 'running' | 'stopped' | 'failed' | 'restarting';
  pid?: number;
  errors: Array<{ timestamp: number; message: string }>;
}

const SERVICES: ServiceConfig[] = [
  {
    name: 'wallet-balance-tracker',
    script: 'src/services/wallet-balance-tracker.ts',
    enabled: true,
    critical: false,
    restartOnFail: true,
    maxRestarts: 10,
    restartDelay: 5000,
    healthCheckInterval: 30000,
    startupDelay: 1000
  },
  {
    name: 'price-ingestor',
    script: 'src/services/price-ingestor.ts',
    enabled: true,
    critical: true,
    restartOnFail: true,
    maxRestarts: 10,
    restartDelay: 5000,
    healthCheckInterval: 30000,
    startupDelay: 2000
  },
  {
    name: 'enhanced-price-logger',
    script: 'src/services/enhanced-price-logger-service.ts',
    enabled: true, // ENABLED - provides fallback pricing via CoinGecko and Binance
    critical: false, // Not critical if price-ingestor is also running
    restartOnFail: true,
    maxRestarts: 10,
    restartDelay: 5000,
    healthCheckInterval: 30000,
    startupDelay: 2000
  },
  {
    name: 'price-analyzer',
    script: 'src/services/price-analyzer-service.ts',
    enabled: true, // ENABLED - analyzes pricing data from enhanced logger
    critical: false,
    restartOnFail: true,
    maxRestarts: 10,
    restartDelay: 5000,
    healthCheckInterval: 30000,
    startupDelay: 3000
  },
  {
    name: 'ema-calculator',
    script: 'src/services/ema-calculator.ts',
    enabled: true,
    critical: false,
    restartOnFail: true,
    maxRestarts: 10,
    restartDelay: 5000,
    healthCheckInterval: 30000,
    startupDelay: 3000
  },
  {
    name: 'volatility-tracker',
    script: 'src/services/volatility-tracker.ts',
    enabled: true,
    critical: false,
    restartOnFail: true,
    maxRestarts: 10,
    restartDelay: 5000,
    healthCheckInterval: 30000,
    startupDelay: 3000
  },
  {
    name: 'rsi-calculator',
    script: 'src/services/rsi-calculator.ts',
    enabled: true,
    critical: false,
    restartOnFail: true,
    maxRestarts: 10,
    restartDelay: 5000,
    healthCheckInterval: 30000,
    startupDelay: 3000
  },
  {
    name: 'trading-runner',
    script: 'src/services/trading-runner.ts',
    enabled: true,
    critical: true,
    restartOnFail: true,
    maxRestarts: 5,
    restartDelay: 10000,
    healthCheckInterval: 60000,
    startupDelay: 5000
  },
  {
    name: 'api-server',
    script: 'src/api/server.ts',
    enabled: true,
    critical: true,
    restartOnFail: true,
    maxRestarts: 10,
    restartDelay: 5000,
    healthCheckInterval: 30000,
    startupDelay: 2000
  }
];

class ServiceLauncher {
  private services: Map<string, ServiceState>;
  private healthCheckIntervals: Map<string, NodeJS.Timeout>;
  private isShuttingDown: boolean;

  constructor() {
    this.services = new Map();
    this.healthCheckIntervals = new Map();
    this.isShuttingDown = false;

    // Initialize service states
    for (const config of SERVICES) {
      this.services.set(config.name, {
        process: null,
        restartCount: 0,
        lastStart: 0,
        lastRestart: 0,
        status: 'stopped',
        errors: []
      });
    }
  }

  /**
   * Start all enabled services
   */
  async startAll(): Promise<void> {
    const opId = opLogger.start(OperationType.SERVICE_START, {
      totalServices: SERVICES.filter(s => s.enabled).length
    });

    try {
      logger.info('NerdSignals - Starting All Services');

      for (const config of SERVICES) {
        if (!config.enabled) {
          logger.info(`Skipping disabled service: ${config.name}`);
          continue;
        }

        try {
          await this.startService(config);

          // Wait for startup delay before starting next service
          if (config.startupDelay) {
            logger.debug(`Waiting ${config.startupDelay}ms before starting next service...`);
            await this.sleep(config.startupDelay);
          }
        } catch (error) {
          errorHandler.handle(
            error as Error,
            ErrorCategory.SERVICE_START,
            config.critical ? ErrorSeverity.CRITICAL : ErrorSeverity.ERROR,
            { service: config.name, critical: config.critical }
          );

          if (config.critical) {
            throw new Error(`Critical service ${config.name} failed to start`);
          }
        }
      }

      logger.info('All services started successfully');

      opLogger.success(opId, {
        runningServices: Array.from(this.services.values()).filter(s => s.status === 'running').length
      });

      // Setup health checks
      this.setupHealthChecks();

      // Log service status every 60 seconds
      this.startStatusLogger();

    } catch (error) {
      opLogger.failure(opId, error);
      throw error;
    }
  }

  /**
   * Start a single service
   */
  private async startService(config: ServiceConfig): Promise<void> {
    const state = this.services.get(config.name);
    if (!state) {
      throw new Error(`Service state not found: ${config.name}`);
    }

    const opId = opLogger.start(OperationType.SERVICE_START, {
      service: config.name,
      script: config.script
    });

    try {
      logger.info(`Starting service: ${config.name}`);
      state.status = 'starting';
      state.lastStart = Date.now();

      // Resolve script path
      const scriptPath = path.resolve(process.cwd(), config.script);
      logger.debug({ scriptPath }, `Resolved script path for ${config.name}`);

      // Spawn the service process using tsx
      // Use 'inherit' for stdio to let services output directly to console
      const serviceProcess = spawn('npx', ['tsx', scriptPath], {
        stdio: ['ignore', 'inherit', 'inherit'],
        env: {
          ...process.env,
          SERVICE_NAME: config.name,
          LAUNCHED_BY: 'unified-launcher'
        },
        detached: false
      });

      state.process = serviceProcess;
      state.pid = serviceProcess.pid;

      logger.info({
        service: config.name,
        pid: serviceProcess.pid
      }, `Service ${config.name} started with PID ${serviceProcess.pid}`);

      // Handle process exit
      serviceProcess.on('exit', (code: number | null, signal: string | null) => {
        this.handleServiceExit(config, state, code, signal);
      });

      // Handle process error
      serviceProcess.on('error', (error: Error) => {
        logger.error({ service: config.name, error }, `Service ${config.name} encountered an error`);
        errorHandler.handle(
          error,
          ErrorCategory.SERVICE_START,
          ErrorSeverity.ERROR,
          { service: config.name }
        );
      });

      // Give the service a moment to start
      await this.sleep(1000);

      // Check if process is still running
      if (serviceProcess.killed || serviceProcess.exitCode !== null) {
        throw new Error(`Service ${config.name} exited immediately after start`);
      }

      state.status = 'running';
      opLogger.success(opId, { pid: serviceProcess.pid });

    } catch (error) {
      state.status = 'failed';
      opLogger.failure(opId, error);
      throw error;
    }
  }

  /**
   * Handle service exit
   */
  private handleServiceExit(
    config: ServiceConfig,
    state: ServiceState,
    code: number | null,
    signal: string | null
  ): void {
    const opId = opLogger.start(OperationType.SERVICE_STOP, {
      service: config.name,
      exitCode: code,
      signal: signal
    });

    logger.warn({
      service: config.name,
      exitCode: code,
      signal: signal,
      restartCount: state.restartCount
    }, `Service ${config.name} exited (code: ${code}, signal: ${signal})`);

    state.process = null;
    state.pid = undefined;

    // If we're shutting down, don't restart
    if (this.isShuttingDown) {
      state.status = 'stopped';
      opLogger.success(opId, { reason: 'graceful-shutdown' });
      return;
    }

    // Check if we should restart
    if (config.restartOnFail && state.restartCount < config.maxRestarts) {
      state.status = 'restarting';
      state.restartCount++;
      state.lastRestart = Date.now();

      logger.info({
        service: config.name,
        restartCount: state.restartCount,
        maxRestarts: config.maxRestarts,
        delay: config.restartDelay
      }, `Restarting service ${config.name} in ${config.restartDelay}ms (attempt ${state.restartCount}/${config.maxRestarts})`);

      setTimeout(() => {
        this.startService(config).catch(error => {
          errorHandler.handle(
            error as Error,
            ErrorCategory.SERVICE_START,
            config.critical ? ErrorSeverity.CRITICAL : ErrorSeverity.ERROR,
            { service: config.name, restartAttempt: state.restartCount }
          );

          if (config.critical) {
            logger.fatal(`Critical service ${config.name} failed to restart. Shutting down...`);
            this.shutdown();
          }
        });
      }, config.restartDelay);

      opLogger.success(opId, { action: 'restart-scheduled' });
    } else {
      state.status = 'failed';

      const errorMsg = `Service ${config.name} has failed and exceeded max restarts (${config.maxRestarts})`;
      logger.error(errorMsg);

      errorHandler.handle(
        new Error(errorMsg),
        ErrorCategory.SERVICE_CRASH,
        config.critical ? ErrorSeverity.CRITICAL : ErrorSeverity.ERROR,
        { service: config.name, restartCount: state.restartCount }
      );

      if (config.critical) {
        logger.fatal(`Critical service ${config.name} failed permanently. Shutting down...`);
        opLogger.failure(opId, new Error(errorMsg));
        this.shutdown();
      } else {
        opLogger.failure(opId, new Error(errorMsg));
      }
    }
  }

  /**
   * Setup health checks for all services
   */
  private setupHealthChecks(): void {
    for (const config of SERVICES) {
      if (!config.enabled || !config.healthCheckInterval) {
        continue;
      }

      const interval = setInterval(() => {
        this.checkServiceHealth(config);
      }, config.healthCheckInterval);

      this.healthCheckIntervals.set(config.name, interval);
    }

    logger.info('Health checks configured for all services');
  }

  /**
   * Check health of a single service
   */
  private checkServiceHealth(config: ServiceConfig): void {
    const state = this.services.get(config.name);
    if (!state) return;

    const opId = opLogger.start(OperationType.SERVICE_HEALTH_CHECK, {
      service: config.name
    });

    const process = state.process;

    if (!process || process.killed || process.exitCode !== null) {
      logger.debug({ service: config.name }, `Health check failed: service is not running`);
      opLogger.failure(opId, new Error('Service not running'));

      // Only log as error if service was expected to be running (status was 'running' before)
      if (state.status === 'running') {
        errorHandler.handle(
          new Error(`Service ${config.name} stopped unexpectedly`),
          ErrorCategory.SERVICE_HEALTH,
          ErrorSeverity.WARNING,
          { service: config.name, status: state.status }
        );
      }
    } else {
      // Check if process is responsive (still has PID)
      try {
        process.kill(0); // Signal 0 checks if process exists without killing it
        opLogger.success(opId, { pid: process.pid, uptime: Date.now() - state.lastStart });
      } catch (error) {
        logger.error({ service: config.name, error }, `Health check failed: process not responding`);
        opLogger.failure(opId, error);

        errorHandler.handle(
          error as Error,
          ErrorCategory.SERVICE_HEALTH,
          ErrorSeverity.WARNING,
          { service: config.name }
        );
      }
    }
  }

  /**
   * Start periodic status logging
   */
  private startStatusLogger(): void {
    setInterval(() => {
      this.logStatus();
    }, 60000); // Every 60 seconds

    // Log immediately
    this.logStatus();
  }

  /**
   * Log current status of all services
   */
  private logStatus(): void {
    // Simplified status logging - just basic health check
    const runningCount = Array.from(this.services.values()).filter(s => s.status === 'running').length;
    logger.info(`All services healthy: ${runningCount}/${SERVICES.filter(s => s.enabled).length} running`);
  }

  /**
   * Stop a specific service
   */
  private stopService(config: ServiceConfig): Promise<void> {
    return new Promise((resolve) => {
      const state = this.services.get(config.name);
      if (!state || !state.process) {
        logger.info({ service: config.name }, `Service ${config.name} is not running`);
        resolve();
        return;
      }

      logger.info({ service: config.name }, `Stopping service ${config.name}...`);

      const process = state.process;

      // Set a timeout to force kill if graceful shutdown fails
      const forceKillTimeout = setTimeout(() => {
        logger.warn({ service: config.name }, `Force killing service ${config.name}`);
        process.kill('SIGKILL');
      }, 10000);

      process.on('exit', () => {
        clearTimeout(forceKillTimeout);
        logger.info({ service: config.name }, `Service ${config.name} stopped`);
        resolve();
      });

      // Try graceful shutdown first
      process.kill('SIGTERM');
    });
  }

  /**
   * Shutdown all services gracefully
   */
  async shutdown(): Promise<void> {
    if (this.isShuttingDown) {
      logger.info('Shutdown already in progress...');
      return;
    }

    this.isShuttingDown = true;

    logger.info('Shutting down all services...');

    // Clear health check intervals
    for (const interval of this.healthCheckIntervals.values()) {
      clearInterval(interval);
    }

    // Stop services in reverse order
    const servicesReversed = [...SERVICES].reverse();

    for (const config of servicesReversed) {
      if (!config.enabled) continue;

      try {
        await this.stopService(config);
      } catch (error) {
        logger.error({ service: config.name, error }, `Error stopping service ${config.name}`);
      }
    }

    logger.info('All services stopped');

    // Exit after a brief delay
    setTimeout(() => {
      process.exit(0);
    }, 1000);
  }

  /**
   * Restart a specific service
   */
  async restartService(serviceName: string): Promise<void> {
    const config = SERVICES.find(s => s.name === serviceName);
    if (!config) {
      throw new Error(`Service not found: ${serviceName}`);
    }

    logger.info(`Restarting service: ${serviceName}`);

    await this.stopService(config);
    await this.sleep(2000);
    await this.startService(config);
  }

  /**
   * Get status of all services
   */
  getStatus(): Record<string, any> {
    const status: Record<string, any> = {};

    for (const config of SERVICES) {
      const state = this.services.get(config.name);
      if (state) {
        status[config.name] = {
          status: state.status,
          pid: state.pid,
          restartCount: state.restartCount,
          uptime: state.lastStart > 0 ? Date.now() - state.lastStart : 0,
          recentErrors: state.errors.slice(-10)
        };
      }
    }

    return status;
  }

  /**
   * Sleep utility
   */
  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

// Main execution
async function main() {
  try {
    logger.info('NerdSignals - Unified Launcher v1.0.0');
    logger.info(`Starting at ${new Date().toISOString()}`);
    logger.info(`Process ID: ${process.pid}`);
    logger.info(`Working Directory: ${process.cwd()}`);

    const launcher = new ServiceLauncher();

    // Handle shutdown signals
    process.on('SIGTERM', () => {
      logger.info('Received SIGTERM signal');
      launcher.shutdown();
    });

    process.on('SIGINT', () => {
      logger.info('Received SIGINT signal (Ctrl+C)');
      launcher.shutdown();
    });

    // Start all services
    await launcher.startAll();

    // Keep the process running
    await new Promise(() => {});

  } catch (error) {
    logger.fatal({ error }, 'Fatal error in launcher');
    errorHandler.handle(
      error as Error,
      ErrorCategory.SYSTEM,
      ErrorSeverity.FATAL,
      { operation: 'main' }
    );
    process.exit(1);
  }
}

// Run if this is the main module
if (import.meta.url === `file://${__filename}`) {
  main();
}

export { ServiceLauncher };
