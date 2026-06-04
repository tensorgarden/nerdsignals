/**
 * Control Routes
 * Endpoints for controlling the trading system (pause, resume, set target, start/stop service)
 */

import { Router, type Request, type Response } from 'express';
import { loadState, updateSystemStatus, updatePosition, getState } from '../../lib/state-manager.js';
import { getDatabase } from '../../lib/database.js';
import { getLogger } from '../../lib/logger.js';
import { createErrorHandler, ErrorCategory, ErrorSeverity } from '../../lib/error-handler.js';
import type { PauseRequest, ResumeRequest, StopRequest, SetTargetRequest, ControlResponse } from '../../types/api.js';

const logger = getLogger('api:control');
const errorHandler = createErrorHandler('api:control');

// Global reference to the trading service (will be set by the API server)
let tradingServiceInstance: any = null;

export function setTradingServiceInstance(instance: any): void {
  tradingServiceInstance = instance;
  logger.info('Trading service instance registered with control router');
}

export function createControlRouter(): Router {
  const router = Router();

  /**
   * POST /api/control/pause
   * Pause the trading system
   */
  router.post('/pause', (req: Request, res: Response): void => {
    try {
      const request: PauseRequest = req.body || {};
      const state = loadState();

      const previousStatus = state.status;

      // Check if already paused
      if (previousStatus === 'paused') {
        res.status(400).json({
          success: false,
          error: 'System is already paused',
          timestamp: Date.now(),
        });
        return;
      }

      // Update status to paused
      updateSystemStatus('paused');

      // Log event
      const db = getDatabase();
      db.prepare(`
        INSERT INTO events (timestamp, event_type, severity, message, data, service, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        Date.now(),
        'system_paused',
        'INFO',
        'System paused',
        JSON.stringify({ reason: request.reason || 'Manual pause via API', previous_status: previousStatus }),
        'api:control',
        Date.now()
      );

      logger.info({ reason: request.reason, previousStatus }, 'System paused via API');

      const response: ControlResponse = {
        success: true,
        action: 'pause',
        previous_status: previousStatus,
        new_status: 'paused',
        details: {
          reason: request.reason || 'Manual pause via API',
        },
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to pause system');
      res.status(500).json({
        success: false,
        error: 'Failed to pause system',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * POST /api/control/resume
   * Resume the trading system
   */
  router.post('/resume', (req: Request, res: Response): void => {
    try {
      const request: ResumeRequest = req.body || {};
      const state = loadState();

      const previousStatus = state.status;

      // Check if not paused
      if (previousStatus !== 'paused') {
        res.status(400).json({
          success: false,
          error: 'System is not paused',
          timestamp: Date.now(),
        });
        return;
      }

      // Update status to running
      updateSystemStatus('running');

      // Log event
      const db = getDatabase();
      db.prepare(`
        INSERT INTO events (timestamp, event_type, severity, message, data, service, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        Date.now(),
        'system_resumed',
        'INFO',
        'System resumed',
        JSON.stringify({ reason: request.reason || 'Manual resume via API', previous_status: previousStatus }),
        'api:control',
        Date.now()
      );

      logger.info({ reason: request.reason, previousStatus }, 'System resumed via API');

      const response: ControlResponse = {
        success: true,
        action: 'resume',
        previous_status: previousStatus,
        new_status: 'running',
        details: {
          reason: request.reason || 'Manual resume via API',
        },
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to resume system');
      res.status(500).json({
        success: false,
        error: 'Failed to resume system',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * POST /api/control/stop
   * Stop the trading system (sets x_target to 0 to exit all positions)
   */
  router.post('/stop', (req: Request, res: Response): void => {
    try {
      const request: StopRequest = req.body || {};
      const state = loadState();

      const previousStatus = state.status;

      // Set x_target to 0 (exit all positions)
      updatePosition({ x_target: 0.0 });

      // Update status to running so it can execute exits
      if (previousStatus === 'paused') {
        updateSystemStatus('running');
      }

      // Log event
      const db = getDatabase();
      db.prepare(`
        INSERT INTO events (timestamp, event_type, severity, message, data, service, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        Date.now(),
        'system_stop_initiated',
        'WARN',
        'System stop initiated',
        JSON.stringify({
          reason: request.reason || 'Manual stop via API (exit all positions)',
          previous_status: previousStatus,
          x_target_set_to: 0,
        }),
        'api:control',
        Date.now()
      );

      logger.info({ reason: request.reason, previousStatus }, 'Stop initiated - x_target set to 0');

      const response: ControlResponse = {
        success: true,
        action: 'stop',
        previous_status: previousStatus,
        new_status: 'running',
        details: {
          reason: request.reason || 'Manual stop via API',
          message: 'x_target set to 0. System will exit all positions.',
          x_target: 0,
        },
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to initiate stop');
      res.status(500).json({
        success: false,
        error: 'Failed to initiate stop',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * POST /api/control/set-target
   * Set position target (x_target)
   */
  router.post('/set-target', (req: Request, res: Response): void => {
    try {
      const request: SetTargetRequest = req.body;

      if (!request || typeof request.x_target !== 'number') {
        res.status(400).json({
          success: false,
          error: 'Request body must include x_target (number)',
          timestamp: Date.now(),
        });
        return;
      }

      const state = loadState();
      const previousTarget = state.position.x_target;

      // Validate x_target
      if (request.x_target < 0) {
        res.status(400).json({
          success: false,
          error: 'x_target must be >= 0',
          timestamp: Date.now(),
        });
        return;
      }

      // Update target
      updatePosition({ x_target: request.x_target });

      // Log event
      const db = getDatabase();
      db.prepare(`
        INSERT INTO events (timestamp, event_type, severity, message, data, service, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        Date.now(),
        'target_updated',
        'INFO',
        'Target position updated',
        JSON.stringify({
          reason: request.reason || 'Manual target update via API',
          previous_target: previousTarget,
          new_target: request.x_target,
        }),
        'api:control',
        Date.now()
      );

      logger.info(
        { reason: request.reason, previousTarget, newTarget: request.x_target },
        'Position target updated via API'
      );

      const response: ControlResponse = {
        success: true,
        action: 'set_target',
        previous_status: state.status,
        new_status: state.status,
        details: {
          reason: request.reason || 'Manual target update via API',
          previous_target: previousTarget,
          new_target: request.x_target,
          current_position: state.position.x,
        },
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to set target');
      res.status(500).json({
        success: false,
        error: 'Failed to set target',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * GET /api/control/status
   * Get current control status
   */
  router.get('/status', (_req: Request, res: Response): void => {
    try {
      const state = getState();

      const response = {
        success: true,
        data: {
          status: state.status,
          position: state.position,
          last_execution: state.last_execution,
          service_running: tradingServiceInstance?.getStatus?.().running ?? false,
          service_paused: tradingServiceInstance?.getStatus?.().paused ?? false,
        },
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to get control status');
      errorHandler.handle(
        error as Error,
        ErrorCategory.API,
        ErrorSeverity.ERROR,
        { operation: 'getControlStatus' }
      );
      res.status(500).json({
        success: false,
        error: 'Failed to get control status',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * POST /api/control/service/start
   * Start the trading service
   */
  router.post('/service/start', (req: Request, res: Response): void => {
    try {
      if (!tradingServiceInstance) {
        logger.error('Trading service instance not available');
        errorHandler.handle(
          new Error('Trading service not available'),
          ErrorCategory.SERVICE_START,
          ErrorSeverity.ERROR,
          { operation: 'startTradingService' }
        );
        res.status(503).json({
          success: false,
          error: 'Trading service not available',
          timestamp: Date.now(),
        });
        return;
      }

      const status = tradingServiceInstance.getStatus();
      if (status.running) {
        res.status(400).json({
          success: false,
          error: 'Trading service is already running',
          timestamp: Date.now(),
        });
        return;
      }

      tradingServiceInstance.start();

      // Log event
      const db = getDatabase();
      db.prepare(`
        INSERT INTO events (timestamp, event_type, severity, message, data, service, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        Date.now(),
        'service_started',
        'INFO',
        'Trading service started',
        JSON.stringify({ reason: req.body?.reason || 'Manual start via API' }),
        'api:control',
        Date.now()
      );

      logger.info({ reason: req.body?.reason }, 'Trading service started via API');

      res.json({
        success: true,
        action: 'service_start',
        details: {
          message: 'Trading service started successfully',
        },
        timestamp: Date.now(),
      });
    } catch (error) {
      logger.error({ error }, 'Failed to start trading service');
      errorHandler.handle(
        error as Error,
        ErrorCategory.SERVICE_START,
        ErrorSeverity.ERROR,
        { operation: 'startTradingService' }
      );
      res.status(500).json({
        success: false,
        error: 'Failed to start trading service',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * POST /api/control/service/stop
   * Stop the trading service
   */
  router.post('/service/stop', (req: Request, res: Response): void => {
    try {
      if (!tradingServiceInstance) {
        logger.error('Trading service instance not available');
        errorHandler.handle(
          new Error('Trading service not available'),
          ErrorCategory.SERVICE_STOP,
          ErrorSeverity.ERROR,
          { operation: 'stopTradingService' }
        );
        res.status(503).json({
          success: false,
          error: 'Trading service not available',
          timestamp: Date.now(),
        });
        return;
      }

      const status = tradingServiceInstance.getStatus();
      if (!status.running) {
        res.status(400).json({
          success: false,
          error: 'Trading service is not running',
          timestamp: Date.now(),
        });
        return;
      }

      tradingServiceInstance.stop();

      // Log event
      const db = getDatabase();
      db.prepare(`
        INSERT INTO events (timestamp, event_type, severity, message, data, service, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        Date.now(),
        'service_stopped',
        'WARN',
        'Trading service stopped',
        JSON.stringify({ reason: req.body?.reason || 'Manual stop via API' }),
        'api:control',
        Date.now()
      );

      logger.info({ reason: req.body?.reason }, 'Trading service stopped via API');

      res.json({
        success: true,
        action: 'service_stop',
        details: {
          message: 'Trading service stopped successfully',
        },
        timestamp: Date.now(),
      });
    } catch (error) {
      logger.error({ error }, 'Failed to stop trading service');
      errorHandler.handle(
        error as Error,
        ErrorCategory.SERVICE_STOP,
        ErrorSeverity.ERROR,
        { operation: 'stopTradingService' }
      );
      res.status(500).json({
        success: false,
        error: 'Failed to stop trading service',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * POST /api/control/service/pause
   * Pause the trading service (stop executing but keep running)
   */
  router.post('/service/pause', (req: Request, res: Response): void => {
    try {
      if (!tradingServiceInstance) {
        logger.error('Trading service instance not available');
        errorHandler.handle(
          new Error('Trading service not available'),
          ErrorCategory.SERVICE_HEALTH,
          ErrorSeverity.ERROR,
          { operation: 'pauseTradingService' }
        );
        res.status(503).json({
          success: false,
          error: 'Trading service not available',
          timestamp: Date.now(),
        });
        return;
      }

      const status = tradingServiceInstance.getStatus();
      if (status.paused) {
        res.status(400).json({
          success: false,
          error: 'Trading service is already paused',
          timestamp: Date.now(),
        });
        return;
      }

      tradingServiceInstance.pause();

      // Log event
      const db = getDatabase();
      db.prepare(`
        INSERT INTO events (timestamp, event_type, severity, message, data, service, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        Date.now(),
        'service_paused',
        'INFO',
        'Trading service paused',
        JSON.stringify({ reason: req.body?.reason || 'Manual pause via API' }),
        'api:control',
        Date.now()
      );

      logger.info({ reason: req.body?.reason }, 'Trading service paused via API');

      res.json({
        success: true,
        action: 'service_pause',
        details: {
          message: 'Trading service paused successfully',
        },
        timestamp: Date.now(),
      });
    } catch (error) {
      logger.error({ error }, 'Failed to pause trading service');
      errorHandler.handle(
        error as Error,
        ErrorCategory.SERVICE_HEALTH,
        ErrorSeverity.ERROR,
        { operation: 'pauseTradingService' }
      );
      res.status(500).json({
        success: false,
        error: 'Failed to pause trading service',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * POST /api/control/service/resume
   * Resume the trading service
   */
  router.post('/service/resume', (req: Request, res: Response): void => {
    try {
      if (!tradingServiceInstance) {
        logger.error('Trading service instance not available');
        errorHandler.handle(
          new Error('Trading service not available'),
          ErrorCategory.SERVICE_HEALTH,
          ErrorSeverity.ERROR,
          { operation: 'resumeTradingService' }
        );
        res.status(503).json({
          success: false,
          error: 'Trading service not available',
          timestamp: Date.now(),
        });
        return;
      }

      const status = tradingServiceInstance.getStatus();
      if (!status.paused) {
        res.status(400).json({
          success: false,
          error: 'Trading service is not paused',
          timestamp: Date.now(),
        });
        return;
      }

      tradingServiceInstance.resume();

      // Log event
      const db = getDatabase();
      db.prepare(`
        INSERT INTO events (timestamp, event_type, severity, message, data, service, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        Date.now(),
        'service_resumed',
        'INFO',
        'Trading service resumed',
        JSON.stringify({ reason: req.body?.reason || 'Manual resume via API' }),
        'api:control',
        Date.now()
      );

      logger.info({ reason: req.body?.reason }, 'Trading service resumed via API');

      res.json({
        success: true,
        action: 'service_resume',
        details: {
          message: 'Trading service resumed successfully',
        },
        timestamp: Date.now(),
      });
    } catch (error) {
      logger.error({ error }, 'Failed to resume trading service');
      errorHandler.handle(
        error as Error,
        ErrorCategory.SERVICE_HEALTH,
        ErrorSeverity.ERROR,
        { operation: 'resumeTradingService' }
      );
      res.status(500).json({
        success: false,
        error: 'Failed to resume trading service',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * POST /api/control/start-trading
   * Start trading (resume system and ensure it's running)
   * This is the main "Start Trading" action that users should use
   */
  router.post('/start-trading', (req: Request, res: Response): void => {
    try {
      const state = loadState();
      const previousStatus = state.status;

      // If system is already running, return success
      if (previousStatus === 'running') {
        res.json({
          success: true,
          action: 'start_trading',
          previous_status: previousStatus,
          new_status: 'running',
          details: {
            message: 'Trading is already active',
          },
          timestamp: Date.now(),
        });
        return;
      }

      // Update status to running
      updateSystemStatus('running');

      // Log event
      const db = getDatabase();
      db.prepare(`
        INSERT INTO events (timestamp, event_type, severity, message, data, service, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(
        Date.now(),
        'trading_started',
        'INFO',
        'Trading started',
        JSON.stringify({
          reason: req.body?.reason || 'Manual trading start via API',
          previous_status: previousStatus
        }),
        'api:control',
        Date.now()
      );

      logger.info({ reason: req.body?.reason, previousStatus }, 'Trading started via API');

      const response: ControlResponse = {
        success: true,
        action: 'resume',
        previous_status: previousStatus,
        new_status: 'running',
        details: {
          reason: req.body?.reason || 'Manual trading start via API',
          message: 'Trading has been started successfully',
        },
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to start trading');
      res.status(500).json({
        success: false,
        error: 'Failed to start trading',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * GET /api/control/simulation/status
   * Get simulation mode status and balances
   */
  router.get('/simulation/status', (_req: Request, res: Response): void => {
    try {
      const state = getState();
      const db = getDatabase();

      // Ensure the simulated_wallet table exists and has data
      let simulatedBalances: {
        sol_balance: number;
        usdc_balance: number;
        last_updated: number;
      } | undefined;

      try {
        simulatedBalances = db.prepare('SELECT * FROM simulated_wallet WHERE id = 1').get() as {
          sol_balance: number;
          usdc_balance: number;
          last_updated: number;
        } | undefined;

        // If no row exists, create one with default values
        if (!simulatedBalances) {
          const now = Date.now();
          db.prepare(`
            INSERT INTO simulated_wallet (id, sol_balance, usdc_balance, last_updated)
            VALUES (1, 10.0, 10000.0, ?)
          `).run(now);

          simulatedBalances = {
            sol_balance: 10.0,
            usdc_balance: 10000.0,
            last_updated: now,
          };
        }
      } catch (dbError) {
        logger.error({ error: dbError }, 'Database error when querying simulated_wallet');
        // Return default values if database query fails
        simulatedBalances = {
          sol_balance: 10.0,
          usdc_balance: 10000.0,
          last_updated: Date.now(),
        };
      }

      // Get current simulation config from trading service if available
      let simulationConfig = null;
      if (tradingServiceInstance) {
        try {
          const config = tradingServiceInstance.getConfig();
          simulationConfig = config.simulation;
        } catch (e) {
          logger.warn('Could not get simulation config from service');
        }
      }

      res.json({
        success: true,
        enabled: state.simulation?.mode || false,
        active: state.simulation?.mode || false,
        balances: simulatedBalances ? {
          sol: simulatedBalances.sol_balance,
          usdc: simulatedBalances.usdc_balance,
          last_updated: simulatedBalances.last_updated,
        } : null,
        config: simulationConfig,
        timestamp: Date.now(),
      });
    } catch (error) {
      logger.error({ error }, 'Failed to get simulation status');
      res.status(500).json({
        success: false,
        error: 'Failed to get simulation status',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * POST /api/control/simulation/reset-balances
   * Reset simulated wallet balances
   */
  router.post('/simulation/reset-balances', (req: Request, res: Response): void => {
    try {
      const { sol, usdc } = req.body;
      const db = getDatabase();

      // Use provided values or defaults
      const solBalance = typeof sol === 'number' ? sol : 10.0;
      const usdcBalance = typeof usdc === 'number' ? usdc : 10000.0;

      db.prepare(`
        UPDATE simulated_wallet
        SET sol_balance = ?, usdc_balance = ?, last_updated = ?
        WHERE id = 1
      `).run(solBalance, usdcBalance, Date.now());

      // Log event
      db.prepare(`
        INSERT INTO events (timestamp, event_type, severity, message, service, data)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        Date.now(),
        'SIMULATION_BALANCES_RESET',
        'INFO',
        'Simulated wallet balances reset',
        'api-server',
        JSON.stringify({ sol: solBalance, usdc: usdcBalance })
      );

      logger.info({ sol: solBalance, usdc: usdcBalance }, 'Reset simulated balances');

      res.json({
        success: true,
        balances: {
          sol: solBalance,
          usdc: usdcBalance,
        },
        timestamp: Date.now(),
      });
    } catch (error) {
      logger.error({ error }, 'Failed to reset simulated balances');
      res.status(500).json({
        success: false,
        error: 'Failed to reset simulated balances',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * POST /api/control/simulation/toggle
   * Toggle simulation mode on/off (requires service restart to take effect)
   */
  router.post('/simulation/toggle', (req: Request, res: Response): void => {
    try {
      const { enabled } = req.body;

      if (typeof enabled !== 'boolean') {
        res.status(400).json({
          success: false,
          error: 'Request body must include enabled (boolean)',
          timestamp: Date.now(),
        });
        return;
      }

      if (!tradingServiceInstance) {
        res.status(503).json({
          success: false,
          error: 'Trading service not available',
          timestamp: Date.now(),
        });
        return;
      }

      // Toggle simulation mode in the service
      tradingServiceInstance.setSimulationMode(enabled);

      const db = getDatabase();
      db.prepare(`
        INSERT INTO events (timestamp, event_type, severity, message, data, service)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        Date.now(),
        'SIMULATION_MODE_TOGGLED',
        'WARN',
        `Simulation mode ${enabled ? 'enabled' : 'disabled'}`,
        JSON.stringify({ enabled, requires_restart: false }),
        'api:control'
      );

      logger.info({ enabled }, 'Simulation mode toggled');

      res.json({
        success: true,
        enabled,
        message: 'Simulation mode updated',
        timestamp: Date.now(),
      });
    } catch (error) {
      logger.error({ error }, 'Failed to toggle simulation mode');
      res.status(500).json({
        success: false,
        error: 'Failed to toggle simulation mode',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * POST /api/control/simulation/configure
   * Configure simulation settings (wallet balance, trade delay, failure rate, etc.)
   */
  router.post('/simulation/configure', (req: Request, res: Response): void => {
    try {
      const {
        initial_sol_balance,
        initial_usdc_balance,
        trade_delay_ms,
        simulate_transaction_failures,
        failure_rate_pct
      } = req.body;

      // Validate at least one parameter is provided
      if (
        typeof initial_sol_balance !== 'number' &&
        typeof initial_usdc_balance !== 'number' &&
        typeof trade_delay_ms !== 'number' &&
        typeof simulate_transaction_failures !== 'boolean' &&
        typeof failure_rate_pct !== 'number'
      ) {
        res.status(400).json({
          success: false,
          error: 'Request body must include at least one simulation parameter',
          timestamp: Date.now(),
        });
        return;
      }

      if (!tradingServiceInstance) {
        res.status(503).json({
          success: false,
          error: 'Trading service not available',
          timestamp: Date.now(),
        });
        return;
      }

      // Build config update object with only provided parameters
      const configUpdate: any = {};
      if (typeof initial_sol_balance === 'number') configUpdate.initial_sol_balance = initial_sol_balance;
      if (typeof initial_usdc_balance === 'number') configUpdate.initial_usdc_balance = initial_usdc_balance;
      if (typeof trade_delay_ms === 'number') configUpdate.trade_delay_ms = trade_delay_ms;
      if (typeof simulate_transaction_failures === 'boolean') configUpdate.simulate_transaction_failures = simulate_transaction_failures;
      if (typeof failure_rate_pct === 'number') configUpdate.failure_rate_pct = failure_rate_pct;

      // Update simulation configuration in the service
      tradingServiceInstance.updateSimulationConfig(configUpdate);

      const db = getDatabase();
      db.prepare(`
        INSERT INTO events (timestamp, event_type, severity, message, data, service)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        Date.now(),
        'SIMULATION_CONFIG_UPDATED',
        'INFO',
        'Simulation configuration updated',
        JSON.stringify(configUpdate),
        'api:control'
      );

      logger.info(configUpdate, 'Simulation config updated');

      res.json({
        success: true,
        config: configUpdate,
        timestamp: Date.now(),
      });
    } catch (error) {
      logger.error({ error }, 'Failed to configure simulation');
      res.status(500).json({
        success: false,
        error: 'Failed to configure simulation',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * GET /api/control/settings/profiles
   * Get all saved settings profiles
   */
  router.get('/settings/profiles', (_req: Request, res: Response): void => {
    try {
      const db = getDatabase();
      const profiles = db.prepare(`
        SELECT id, profile_name, description, is_active, created_at, updated_at
        FROM settings_profiles
        ORDER BY created_at DESC
      `).all();

      res.json({
        success: true,
        profiles,
        timestamp: Date.now(),
      });
    } catch (error) {
      logger.error({ error }, 'Failed to get settings profiles');
      res.status(500).json({
        success: false,
        error: 'Failed to get settings profiles',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * GET /api/control/settings/profiles/:id
   * Get a specific settings profile by ID
   */
  router.get('/settings/profiles/:id', (req: Request, res: Response): void => {
    try {
      const { id } = req.params;
      const db = getDatabase();

      const profile = db.prepare(`
        SELECT * FROM settings_profiles WHERE id = ?
      `).get(id);

      if (!profile) {
        res.status(404).json({
          success: false,
          error: 'Profile not found',
          timestamp: Date.now(),
        });
        return;
      }

      res.json({
        success: true,
        profile,
        timestamp: Date.now(),
      });
    } catch (error) {
      logger.error({ error }, 'Failed to get settings profile');
      res.status(500).json({
        success: false,
        error: 'Failed to get settings profile',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * POST /api/control/settings/profiles
   * Save current settings as a new profile
   */
  router.post('/settings/profiles', (req: Request, res: Response): void => {
    try {
      const { profile_name, description } = req.body;

      if (!profile_name || typeof profile_name !== 'string') {
        res.status(400).json({
          success: false,
          error: 'profile_name is required and must be a string',
          timestamp: Date.now(),
        });
        return;
      }

      if (!tradingServiceInstance) {
        res.status(503).json({
          success: false,
          error: 'Trading service not available',
          timestamp: Date.now(),
        });
        return;
      }

      // Get current config snapshot
      const currentConfig = tradingServiceInstance.getConfig();
      const configSnapshot = JSON.stringify(currentConfig);

      const db = getDatabase();
      const result = db.prepare(`
        INSERT INTO settings_profiles (profile_name, description, config_snapshot, is_active)
        VALUES (?, ?, ?, 0)
      `).run(profile_name, description || null, configSnapshot);

      db.prepare(`
        INSERT INTO events (timestamp, event_type, severity, message, data, service)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        Date.now(),
        'SETTINGS_PROFILE_CREATED',
        'INFO',
        `Settings profile "${profile_name}" created`,
        JSON.stringify({ profile_name, profile_id: result.lastInsertRowid }),
        'api:control'
      );

      logger.info({ profile_name, profile_id: result.lastInsertRowid }, 'Settings profile created');

      res.json({
        success: true,
        profile_id: result.lastInsertRowid,
        profile_name,
        timestamp: Date.now(),
      });
    } catch (error: any) {
      if (error?.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        res.status(409).json({
          success: false,
          error: 'A profile with this name already exists',
          timestamp: Date.now(),
        });
        return;
      }

      logger.error({ error }, 'Failed to create settings profile');
      res.status(500).json({
        success: false,
        error: 'Failed to create settings profile',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * POST /api/control/settings/profiles/:id/load
   * Load a settings profile and apply it to the system
   */
  router.post('/settings/profiles/:id/load', (req: Request, res: Response): void => {
    try {
      const { id } = req.params;
      const db = getDatabase();

      const profile = db.prepare(`
        SELECT * FROM settings_profiles WHERE id = ?
      `).get(id) as { id: number; profile_name: string; config_snapshot: string } | undefined;

      if (!profile) {
        res.status(404).json({
          success: false,
          error: 'Profile not found',
          timestamp: Date.now(),
        });
        return;
      }

      if (!tradingServiceInstance) {
        res.status(503).json({
          success: false,
          error: 'Trading service not available',
          timestamp: Date.now(),
        });
        return;
      }

      // Parse and apply the config
      const config = JSON.parse(profile.config_snapshot);
      tradingServiceInstance.applyConfig(config);

      // Update active profile
      db.prepare('UPDATE settings_profiles SET is_active = 0').run();
      db.prepare('UPDATE settings_profiles SET is_active = 1, updated_at = ? WHERE id = ?')
        .run(Date.now(), id);

      db.prepare(`
        INSERT INTO events (timestamp, event_type, severity, message, data, service)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        Date.now(),
        'SETTINGS_PROFILE_LOADED',
        'WARN',
        `Settings profile "${profile.profile_name}" loaded`,
        JSON.stringify({ profile_id: id, profile_name: profile.profile_name }),
        'api:control'
      );

      logger.info({ profile_id: id, profile_name: profile.profile_name }, 'Settings profile loaded');

      res.json({
        success: true,
        profile_id: id,
        profile_name: profile.profile_name,
        message: 'Profile loaded successfully',
        timestamp: Date.now(),
      });
    } catch (error) {
      logger.error({ error }, 'Failed to load settings profile');
      res.status(500).json({
        success: false,
        error: 'Failed to load settings profile',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * DELETE /api/control/settings/profiles/:id
   * Delete a settings profile
   */
  router.delete('/settings/profiles/:id', (req: Request, res: Response): void => {
    try {
      const { id } = req.params;
      const db = getDatabase();

      const profile = db.prepare(`
        SELECT profile_name FROM settings_profiles WHERE id = ?
      `).get(id) as { profile_name: string } | undefined;

      if (!profile) {
        res.status(404).json({
          success: false,
          error: 'Profile not found',
          timestamp: Date.now(),
        });
        return;
      }

      db.prepare('DELETE FROM settings_profiles WHERE id = ?').run(id);

      db.prepare(`
        INSERT INTO events (timestamp, event_type, severity, message, data, service)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(
        Date.now(),
        'SETTINGS_PROFILE_DELETED',
        'INFO',
        `Settings profile "${profile.profile_name}" deleted`,
        JSON.stringify({ profile_id: id, profile_name: profile.profile_name }),
        'api:control'
      );

      logger.info({ profile_id: id, profile_name: profile.profile_name }, 'Settings profile deleted');

      res.json({
        success: true,
        message: 'Profile deleted successfully',
        timestamp: Date.now(),
      });
    } catch (error) {
      logger.error({ error }, 'Failed to delete settings profile');
      res.status(500).json({
        success: false,
        error: 'Failed to delete settings profile',
        timestamp: Date.now(),
      });
    }
  });

  return router;
}
