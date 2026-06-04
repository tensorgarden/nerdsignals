/**
 * Mathematical Cascading Algorithm
 * Main entry point for the algorithm
 */

import { type AlgorithmConfig } from '../types/config.js';
import { type AlgorithmInputs, type AlgorithmOutput, type OrderExecution } from '../types/algorithm.js';
import { computeSignals, validateSignals } from './signals.js';
import { computePressure, computeIntensity, validateIntensity } from './intensity.js';
import {
  computeCascadingRate,
  computeCascadingSize,
  validateCascading,
} from './cascading.js';
import { getLogger } from '../lib/logger.js';

const logger = getLogger('algorithm');

/**
 * Execute the mathematical cascading algorithm
 *
 * @param inputs - Market and position inputs
 * @param config - Algorithm configuration
 * @returns Algorithm output with execution plan
 */
export function executeAlgorithm(
  inputs: AlgorithmInputs,
  config: AlgorithmConfig
): AlgorithmOutput {
  logger.debug({ inputs }, 'Executing algorithm');

  // Step 1: Compute signal components
  const signals = computeSignals(inputs, config);

  if (!validateSignals(signals)) {
    logger.error({ signals }, 'Invalid signal components');
    throw new Error('Invalid signal components computed');
  }

  // Step 2: Compute pressure
  const pressure = computePressure(signals, inputs.S * 100, config);

  // Step 3: Compute intensity
  const intensity = computeIntensity(pressure, config);

  if (!validateIntensity(intensity)) {
    logger.error({ intensity }, 'Invalid intensity result');
    throw new Error('Invalid intensity computed');
  }

  // Step 4: Compute cascading rate
  const rate = computeCascadingRate(intensity, inputs.T_loop, config);

  // Step 5: Compute cascading size
  const size = computeCascadingSize(inputs, intensity, rate, config);

  if (!validateCascading(rate, size)) {
    logger.error({ rate, size }, 'Invalid cascading results');
    throw new Error('Invalid cascading parameters computed');
  }

  // Step 6: Generate execution plan
  const should_execute = intensity.dir !== 0 && rate.n_orders > 0 && size.slice_notional > 0;

  const orders: OrderExecution[] = [];

  if (should_execute) {
    const side = intensity.dir > 0 ? 'BUY' : 'SELL';

    for (let i = 0; i < rate.n_orders; i++) {
      orders.push({
        side,
        notional_usdc: size.slice_notional,
        expected_qty_sol:
          side === 'BUY' ? size.slice_notional / inputs.P : undefined,
      });
    }
  }

  const output: AlgorithmOutput = {
    inputs,
    signals,
    pressure,
    intensity,
    rate,
    size,
    execution: {
      should_execute,
      orders,
    },
  };

  logger.debug({ output }, 'Algorithm execution complete');

  return output;
}

/**
 * Validate algorithm inputs
 */
export function validateInputs(inputs: AlgorithmInputs): boolean {
  // Check all inputs are finite numbers
  const { P, EMA, σ, S, x, x_target, T_loop } = inputs;

  if (!Number.isFinite(P) || P <= 0) {
    logger.error({ P }, 'Invalid price');
    return false;
  }

  if (!Number.isFinite(EMA) || EMA <= 0) {
    logger.error({ EMA }, 'Invalid EMA');
    return false;
  }

  if (!Number.isFinite(σ) || σ < 0) {
    logger.error({ σ }, 'Invalid volatility');
    return false;
  }

  if (!Number.isFinite(S) || S < 0) {
    logger.error({ S }, 'Invalid spread');
    return false;
  }

  if (!Number.isFinite(x)) {
    logger.error({ x }, 'Invalid position');
    return false;
  }

  if (!Number.isFinite(x_target)) {
    logger.error({ x_target }, 'Invalid target position');
    return false;
  }

  if (!Number.isFinite(T_loop) || T_loop <= 0) {
    logger.error({ T_loop }, 'Invalid loop interval');
    return false;
  }

  // Optional inputs
  if (inputs.RSI !== undefined && (!Number.isFinite(inputs.RSI) || inputs.RSI < 0 || inputs.RSI > 100)) {
    logger.error({ RSI: inputs.RSI }, 'Invalid RSI');
    return false;
  }

  if (inputs.m !== undefined && (!Number.isFinite(inputs.m) || inputs.m < -1 || inputs.m > 1)) {
    logger.error({ m: inputs.m }, 'Invalid momentum');
    return false;
  }

  return true;
}

/**
 * Create algorithm inputs from market state
 */
export function createAlgorithmInputs(params: {
  price: number;
  ema: number;
  volatility: number;
  spreadPct: number;
  position: number;
  targetPosition: number;
  loopIntervalSeconds: number;
  rsi?: number;
  momentum?: number;
}): AlgorithmInputs {
  return {
    P: params.price,
    EMA: params.ema,
    σ: params.volatility,
    S: params.spreadPct / 100, // Convert to fraction
    RSI: params.rsi,
    m: params.momentum,
    x: params.position,
    x_target: params.targetPosition,
    T_loop: params.loopIntervalSeconds,
  };
}
