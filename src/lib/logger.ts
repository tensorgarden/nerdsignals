/**
 * Structured Logging with Pino
 */

import pino from 'pino';
import { type Config } from '../types/config.js';

let logger: pino.Logger = pino({
  level: 'info',
  transport: {
    target: 'pino-pretty',
    options: {
      colorize: true,
      translateTime: 'HH:MM:ss',
      ignore: 'pid,hostname',
      singleLine: true,
      messageFormat: '{service} | {msg}',
    },
  },
});

export function initializeLogger(config: Config): pino.Logger {
  const options: pino.LoggerOptions = {
    level: config.logging.level,
    formatters: {
      level: (label) => {
        return { level: label.toUpperCase() };
      },
    },
  };

  if (config.logging.pretty_print) {
    logger = pino({
      ...options,
      transport: {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'HH:MM:ss',
          ignore: 'pid,hostname',
          singleLine: true,
          messageFormat: '{service} | {msg}',
        },
      },
    });
  } else {
    logger = pino(options);
  }

  return logger;
}

export function getLogger(service?: string): pino.Logger {
  if (service) {
    return logger.child({ service });
  }

  return logger;
}

/**
 * Create a new logger instance with optional service name
 * Compatible with new launcher system
 */
export function createLogger(options?: { service?: string }): pino.Logger {
  if (options?.service) {
    return logger.child({ service: options.service });
  }

  return logger;
}

export { logger };
