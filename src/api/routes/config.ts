/**
 * Configuration Routes
 * Endpoints for viewing and updating configuration
 */

import { Router, type Request, type Response } from 'express';
import { readFileSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import { loadConfig, reloadConfig } from '../../lib/config-loader.js';
import { getLogger } from '../../lib/logger.js';
import { ConfigSchema, type Config } from '../../types/config.js';
import type { ApiResponse, ConfigUpdateRequest, ConfigUpdateResponse, ConfigValidationError } from '../../types/api.js';
import { getDatabase } from '../../lib/database.js';

const logger = getLogger('api:config');

export function createConfigRouter(): Router {
  const router = Router();

  /**
   * GET /api/config
   * Get current configuration
   */
  router.get('/', (_req: Request, res: Response) => {
    try {
      const config = loadConfig();

      logger.info('Configuration retrieved via API');

      const response: ApiResponse<Config> = {
        success: true,
        data: config,
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Failed to retrieve configuration';
      logger.error({ error, errorMessage }, 'Failed to get configuration');

      // Log error to database
      try {
        const db = getDatabase();
        db.prepare(`
          INSERT INTO events (timestamp, event_type, severity, message, data, service, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
          Date.now(),
          'config_get_error',
          'ERROR',
          'Failed to retrieve configuration',
          JSON.stringify({ error: errorMessage }),
          'api:config',
          Date.now()
        );
      } catch (dbError) {
        logger.error({ dbError }, 'Failed to log config get error to database');
      }

      res.status(500).json({
        success: false,
        error: errorMessage,
        timestamp: Date.now(),
      });
    }
  });

  /**
   * GET /api/config/code
   * Get raw configuration file contents (JS code)
   */
  router.get('/code', (_req: Request, res: Response) => {
    try {
      const configPath = resolve(process.cwd(), 'config/config.json');
      const configText = readFileSync(configPath, 'utf8');

      logger.info('Raw configuration code retrieved via API');

      res.json({
        success: true,
        data: {
          code: configText,
          path: configPath,
        },
        timestamp: Date.now(),
      });
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Failed to read configuration file';
      logger.error({ error, errorMessage }, 'Failed to read configuration file');

      // Log error to database
      try {
        const db = getDatabase();
        db.prepare(`
          INSERT INTO events (timestamp, event_type, severity, message, data, service, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
          Date.now(),
          'config_code_get_error',
          'ERROR',
          'Failed to read configuration file',
          JSON.stringify({ error: errorMessage }),
          'api:config',
          Date.now()
        );
      } catch (dbError) {
        logger.error({ dbError }, 'Failed to log config code get error to database');
      }

      res.status(500).json({
        success: false,
        error: errorMessage,
        timestamp: Date.now(),
      });
    }
  });

  /**
   * GET /api/config/algorithm
   * Get algorithm configuration
   */
  router.get('/algorithm', (_req: Request, res: Response) => {
    try {
      const config = loadConfig();

      const response: ApiResponse<Config['algorithm']> = {
        success: true,
        data: config.algorithm,
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to get algorithm config');
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve algorithm configuration',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * GET /api/config/strategy
   * Get strategy configuration
   */
  router.get('/strategy', (_req: Request, res: Response) => {
    try {
      const config = loadConfig();

      const response: ApiResponse<Config['strategy']> = {
        success: true,
        data: config.strategy,
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to get strategy config');
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve strategy configuration',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * GET /api/config/execution
   * Get execution configuration
   */
  router.get('/execution', (_req: Request, res: Response) => {
    try {
      const config = loadConfig();

      const response: ApiResponse<Config['execution']> = {
        success: true,
        data: config.execution,
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to get execution config');
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve execution configuration',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * GET /api/config/risk
   * Get risk management configuration
   */
  router.get('/risk', (_req: Request, res: Response) => {
    try {
      const config = loadConfig();

      const response: ApiResponse<Config['risk']> = {
        success: true,
        data: config.risk,
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to get risk config');
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve risk configuration',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * PUT /api/config
   * Update configuration (full or partial)
   * WARNING: This updates the config file on disk
   */
  router.put('/', (req: Request, res: Response) => {
    try {
      const updates: ConfigUpdateRequest = req.body;

      if (!updates || !updates.section || !updates.updates) {
        logger.warn({ body: req.body }, 'Invalid config update request - missing section or updates');
        res.status(400).json({
          success: false,
          error: 'Request body must include section and updates',
          timestamp: Date.now(),
        });
        return;
      }

      // Validate section
      if (!['algorithm', 'strategy', 'execution', 'risk', 'services'].includes(updates.section)) {
        logger.warn({ section: updates.section }, 'Invalid config section provided');
        res.status(400).json({
          success: false,
          error: 'Invalid section. Must be: algorithm, strategy, execution, risk, or services',
          timestamp: Date.now(),
        });
        return;
      }

      // Load current config
      const currentConfig = loadConfig();
      const configPath = resolve(process.cwd(), 'config/config.json');

      // Create backup before making changes
      const backupPath = resolve(process.cwd(), `config/config.backup.${Date.now()}.json`);
      try {
        const currentConfigText = readFileSync(configPath, 'utf8');
        writeFileSync(backupPath, currentConfigText, 'utf8');
        logger.info({ backupPath }, 'Created configuration backup');
      } catch (backupError) {
        logger.error({ error: backupError }, 'Failed to create config backup');
        res.status(500).json({
          success: false,
          error: 'Failed to create configuration backup',
          timestamp: Date.now(),
        });
        return;
      }

      // Apply updates to the section
      const updatedConfig = {
        ...currentConfig,
        [updates.section]: {
          ...(currentConfig as any)[updates.section],
          ...updates.updates,
        },
      };

      // Validate updated configuration with Zod
      const validationResult = ConfigSchema.safeParse(updatedConfig);

      if (!validationResult.success) {
        const errors: ConfigValidationError[] = validationResult.error.errors.map((err) => ({
          field: err.path.join('.'),
          message: err.message,
          value: err.code,
        }));

        logger.warn({ errors, section: updates.section }, 'Configuration validation failed');

        // Log validation error to database
        try {
          const db = getDatabase();
          db.prepare(`
            INSERT INTO events (timestamp, event_type, severity, message, data, service, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `).run(
            Date.now(),
            'config_validation_error',
            'WARN',
            'Configuration validation failed',
            JSON.stringify({ section: updates.section, errors }),
            'api:config',
            Date.now()
          );
        } catch (dbError) {
          logger.error({ dbError }, 'Failed to log config validation error to database');
        }

        res.status(400).json({
          success: false,
          error: 'Configuration validation failed',
          errors,
          timestamp: Date.now(),
        });
        return;
      }

      // Write updated config to disk
      try {
        writeFileSync(configPath, JSON.stringify(updatedConfig, null, 2), 'utf-8');
        logger.info({ path: configPath }, 'Configuration file written successfully');
      } catch (writeError) {
        const errorMessage = writeError instanceof Error ? writeError.message : 'Failed to write configuration';
        logger.error({ error: writeError, errorMessage }, 'Failed to write configuration file');

        // Log error to database
        try {
          const db = getDatabase();
          db.prepare(`
            INSERT INTO events (timestamp, event_type, severity, message, data, service, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
          `).run(
            Date.now(),
            'config_write_error',
            'ERROR',
            'Failed to write configuration file',
            JSON.stringify({ error: errorMessage, section: updates.section }),
            'api:config',
            Date.now()
          );
        } catch (dbError) {
          logger.error({ dbError }, 'Failed to log config write error to database');
        }

        res.status(500).json({
          success: false,
          error: errorMessage,
          timestamp: Date.now(),
        });
        return;
      }

      // Reload configuration
      try {
        reloadConfig();
        logger.info('Configuration reloaded successfully');
      } catch (reloadError) {
        logger.error({ error: reloadError }, 'Failed to reload configuration');
        // Continue anyway - file was updated
      }

      // Log successful update to database
      try {
        const db = getDatabase();
        db.prepare(`
          INSERT INTO events (timestamp, event_type, severity, message, data, service, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
          Date.now(),
          'config_updated',
          'INFO',
          'Configuration updated successfully',
          JSON.stringify({
            section: updates.section,
            updates: updates.updates,
            backup_path: backupPath,
          }),
          'api:config',
          Date.now()
        );
      } catch (dbError) {
        logger.error({ dbError }, 'Failed to log config update to database');
      }

      logger.info(
        { section: updates.section, updates: updates.updates, backupPath },
        'Configuration updated successfully'
      );

      const response: ConfigUpdateResponse = {
        success: true,
        updated: {
          section: updates.section,
          ...(updatedConfig as any)[updates.section],
        },
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      const errorMessage = error instanceof Error ? error.message : 'Failed to update configuration';
      logger.error({ error, errorMessage }, 'Failed to update configuration');

      // Log error to database
      try {
        const db = getDatabase();
        db.prepare(`
          INSERT INTO events (timestamp, event_type, severity, message, data, service, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(
          Date.now(),
          'config_update_error',
          'ERROR',
          'Failed to update configuration',
          JSON.stringify({ error: errorMessage }),
          'api:config',
          Date.now()
        );
      } catch (dbError) {
        logger.error({ dbError }, 'Failed to log config update error to database');
      }

      res.status(500).json({
        success: false,
        error: errorMessage,
        timestamp: Date.now(),
      });
    }
  });

  /**
   * PUT /api/config/:section
   * Update specific configuration section
   */
  router.put('/:section', (req: Request, res: Response) => {
    try {
      const section = req.params.section as string;
      const updates = req.body;

      if (!updates || Object.keys(updates).length === 0) {
        res.status(400).json({
          success: false,
          error: 'Request body must include updates',
          timestamp: Date.now(),
        });
        return;
      }

      // Validate section
      if (!['algorithm', 'strategy', 'execution', 'risk', 'services'].includes(section)) {
        res.status(400).json({
          success: false,
          error: 'Invalid section. Must be: algorithm, strategy, execution, risk, or services',
          timestamp: Date.now(),
        });
        return;
      }

      // Load current config
      const currentConfig = loadConfig();

      // Apply updates to the section
      const updatedConfig = {
        ...currentConfig,
        [section]: {
          ...(currentConfig as any)[section],
          ...updates,
        },
      };

      // Validate updated configuration with Zod
      const validationResult = ConfigSchema.safeParse(updatedConfig);

      if (!validationResult.success) {
        const errors: ConfigValidationError[] = validationResult.error.errors.map((err) => ({
          field: err.path.join('.'),
          message: err.message,
          value: err.code,
        }));

        res.status(400).json({
          success: false,
          error: 'Configuration validation failed',
          errors,
          timestamp: Date.now(),
        });
        return;
      }

      // Write updated config to disk
      const configPath = resolve(process.cwd(), 'config/config.json');
      writeFileSync(configPath, JSON.stringify(updatedConfig, null, 2), 'utf-8');

      // Reload configuration
      reloadConfig();

      logger.info({ section, updates }, 'Configuration section updated');

      const response: ConfigUpdateResponse = {
        success: true,
        updated: (updatedConfig as any)[section],
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to update configuration section');
      res.status(500).json({
        success: false,
        error: 'Failed to update configuration section',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * POST /api/config/reload
   * Reload configuration from disk
   */
  router.post('/reload', (_req: Request, res: Response) => {
    try {
      const config = reloadConfig();

      logger.info('Configuration reloaded from disk');

      const response: ApiResponse<Config> = {
        success: true,
        data: config,
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to reload configuration');
      res.status(500).json({
        success: false,
        error: 'Failed to reload configuration',
        timestamp: Date.now(),
      });
    }
  });

  return router;
}
