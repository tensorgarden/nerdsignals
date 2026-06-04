/**
 * Express API Server
 * REST API and WebSocket server for NerdSignals
 */

import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import { createServer, type Server } from 'http';
import { fileURLToPath } from 'url';

import { loadConfig } from '../lib/config-loader.js';
import { initializeDatabase, closeDatabase } from '../lib/database.js';
import { initializeLogger, getLogger } from '../lib/logger.js';
import { loadState, updateServiceHealth } from '../lib/state-manager.js';
import type { Config } from '../types/config.js';
import type { ApiError } from '../types/api.js';

// Import route handlers
import { createMarketRouter } from './routes/market.js';
import { createPositionsRouter } from './routes/positions.js';
import { createTradesRouter } from './routes/trades.js';
import { createConfigRouter } from './routes/config.js';
import { createControlRouter } from './routes/control.js';
import { createStateRouter } from './routes/state.js';
import { createWalletRouter } from './routes/wallet.js';
import { createFilesystemRouter } from './routes/filesystem.js';
import { createErrorRouter } from './routes/errors.js';
import { createAuditRouter } from './routes/audit.js';
import { createSupervisorRouter } from './routes/supervisor.js';
import databaseRouter from './routes/database.js';
import { initializeWebSocket, getWebSocketServer } from './websocket.js';
import { startMarketBroadcaster, stopMarketBroadcaster } from './market-broadcaster.js';
import { startErrorMonitoring, stopErrorMonitoring } from '../services/error-monitor.js';
import { startSupervisor, stopSupervisor } from '../services/supervisor-controller.js';
import { startDatabaseMonitor, stopDatabaseMonitor } from './database-monitor.js';

const __filename = fileURLToPath(import.meta.url);

const logger = getLogger('api-server');

let app: Express;
let server: Server;
let config: Config;
let isShuttingDown = false;

/**
 * Error handling middleware
 */
function errorHandler(
  err: Error,
  req: Request,
  res: Response,
  _next: NextFunction
): void {
  logger.error({ err, path: req.path, method: req.method }, 'API error');

  const error: ApiError = {
    error: err.message || 'Internal server error',
    code: 'INTERNAL_ERROR',
    timestamp: Date.now(),
  };

  res.status(500).json(error);
}

/**
 * 404 handler
 */
function notFoundHandler(req: Request, res: Response): void {
  const error: ApiError = {
    error: 'Endpoint not found',
    code: 'NOT_FOUND',
    details: {
      path: req.path,
      method: req.method,
    },
    timestamp: Date.now(),
  };

  res.status(404).json(error);
}

/**
 * Request logging middleware
 */
function requestLogger(req: Request, res: Response, next: NextFunction): void {
  const start = Date.now();

  res.on('finish', () => {
    const duration = Date.now() - start;
    logger.info(
      {
        method: req.method,
        path: req.path,
        status: res.statusCode,
        duration,
        ip: req.ip,
      },
      'API request'
    );
  });

  next();
}

/**
 * Health check middleware
 */
function healthCheckMiddleware(_req: Request, res: Response, next: NextFunction): void {
  if (isShuttingDown) {
    res.status(503).json({
      error: 'Server is shutting down',
      code: 'SHUTTING_DOWN',
      timestamp: Date.now(),
    });
    return;
  }
  next();
}

/**
 * Initialize Express app
 */
function initializeApp(): Express {
  const app = express();

  // Security middleware
  app.use(helmet());
  app.use(cors({
    origin: config.api.cors_origins,
    credentials: true,
  }));

  // Rate limiting
  const limiter = rateLimit({
    windowMs: config.api.rate_limiting.window_ms,
    max: config.api.rate_limiting.max_requests,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => {
      res.status(429).json({
        error: 'Too many requests',
        code: 'RATE_LIMIT_EXCEEDED',
        timestamp: Date.now(),
      });
    },
  });

  app.use(limiter);

  // Body parsing
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  // Custom middleware
  app.use(requestLogger);
  app.use(healthCheckMiddleware);

  // Health check endpoint
  app.get('/health', (_req, res) => {
    const state = loadState();
    res.json({
      status: 'healthy',
      services: state.health,
      timestamp: Date.now(),
    });
  });

  // API routes
  app.use('/api/market', createMarketRouter());
  app.use('/api/positions', createPositionsRouter());
  app.use('/api/trades', createTradesRouter());
  app.use('/api/config', createConfigRouter());
  app.use('/api/control', createControlRouter());
  app.use('/api/state', createStateRouter());
  app.use('/api/wallet', createWalletRouter());
  app.use('/api/filesystem', createFilesystemRouter());
  app.use('/api/errors', createErrorRouter());
  app.use('/api/audit', createAuditRouter());
  app.use('/api/supervisor', createSupervisorRouter());
  app.use('/api/database', databaseRouter);

  // Error handlers (must be last)
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

/**
 * Start API server
 */
async function start(): Promise<void> {
  try {
    logger.info('Starting API server...');

    // Load configuration
    config = loadConfig();

    // Initialize logger
    initializeLogger(config);

    // Initialize database
    initializeDatabase(config);

    // Initialize Express app
    app = initializeApp();

    // Create HTTP server
    server = createServer(app);

    // Initialize WebSocket server
    initializeWebSocket(server, config);

    // Start market data broadcaster (polls DB and broadcasts via WebSocket)
    startMarketBroadcaster(1000); // Broadcast every 1 second

    // Start database monitor (watches for DB changes and broadcasts them)
    startDatabaseMonitor(500); // Check every 500ms

    // Start error monitoring
    startErrorMonitoring();

    // Start supervisor controller (manages health monitor lifecycle)
    // The supervisor will start the health monitor and keep it running
    await startSupervisor({
      checkInterval: 30000, // Check health monitor every 30 seconds
      inactivityThreshold: 60000, // Restart if no updates for 60 seconds
      maxRestartAttempts: 5,
      restartCooldown: 30000,
    });

    // Start listening
    const port = config.api.port;
    const host = config.api.host;

    await new Promise<void>((resolve) => {
      server.listen(port, host, () => {
        logger.info({ host, port }, 'API server started');
        resolve();
      });
    });

    // Update health status
    updateServiceHealth('api_server', 'healthy');

    // Setup graceful shutdown
    setupGracefulShutdown();

  } catch (error) {
    logger.fatal({ error }, 'Failed to start API server');
    updateServiceHealth('api_server', 'unhealthy');
    process.exit(1);
  }
}

/**
 * Stop API server
 */
async function stop(): Promise<void> {
  if (isShuttingDown) {
    return;
  }

  isShuttingDown = true;
  logger.info('Stopping API server...');

  try {
    // Stop supervisor (which will stop health monitor)
    await stopSupervisor();

    // Stop error monitoring
    stopErrorMonitoring();

    // Stop database monitor
    stopDatabaseMonitor();

    // Stop market broadcaster
    stopMarketBroadcaster();

    // Close WebSocket server
    const wss = getWebSocketServer();
    if (wss) {
      logger.info('Closing WebSocket connections...');
      wss.clients.forEach((client) => {
        client.close(1000, 'Server shutting down');
      });
      wss.close();
    }

    // Close HTTP server
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err) {
            reject(err);
          } else {
            resolve();
          }
        });
      });
    }

    // Close database
    closeDatabase();

    // Update health status
    updateServiceHealth('api_server', 'unknown');

    logger.info('API server stopped successfully');
  } catch (error) {
    logger.error({ error }, 'Error during API server shutdown');
    throw error;
  }
}

/**
 * Setup graceful shutdown handlers
 */
function setupGracefulShutdown(): void {
  const signals: NodeJS.Signals[] = ['SIGTERM', 'SIGINT'];

  signals.forEach((signal) => {
    process.on(signal, async () => {
      logger.info({ signal }, 'Received shutdown signal');
      try {
        await stop();
        process.exit(0);
      } catch (error) {
        logger.fatal({ error }, 'Error during shutdown');
        process.exit(1);
      }
    });
  });

  process.on('uncaughtException', (error) => {
    logger.fatal({ error }, 'Uncaught exception');
    stop().finally(() => process.exit(1));
  });

  process.on('unhandledRejection', (reason) => {
    logger.fatal({ reason }, 'Unhandled rejection');
    stop().finally(() => process.exit(1));
  });
}

/**
 * Export server instance and control functions
 */
export { app, server, start, stop };

// Start server if run directly
if (import.meta.url === `file://${__filename}`) {
  start();
}
