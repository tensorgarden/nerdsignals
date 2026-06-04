/**
 * Signal Computation
 * Converts market inputs into normalized signal components
 */

import { type AlgorithmConfig } from '../types/config.js';
import { type AlgorithmInputs, type SignalComponents } from '../types/algorithm.js';
import { tanh } from '../lib/math-utils.js';

/**
 * Compute signal components from market inputs
 */
export function computeSignals(
  inputs: AlgorithmInputs,
  config: AlgorithmConfig
): SignalComponents {
  const { P, EMA, σ, RSI, m } = inputs;
  const { k, epsilon, a_rsi } = config.transformation;

  // Normalized deviation: Δ = (EMA - P) / EMA
  // Positive when price is below EMA (buy signal)
  const Δ = (EMA - P) / EMA;

  // Volatility-normalized deviation
  const z = Δ / (k * σ + epsilon);

  // Mean-reversion term: tanh(z)
  // Ranges from -1 to +1
  // Positive = buy (price below EMA), Negative = sell (price above EMA)
  const mr = tanh(z);

  // RSI term: tanh(a_rsi * (0.5 - r))
  // Where r = RSI / 100 (scaled to [0, 1])
  // RSI low (oversold) → positive (buy)
  // RSI high (overbought) → negative (sell)
  let rsi_term = 0;
  if (RSI !== undefined) {
    const r = RSI / 100;
    rsi_term = tanh(a_rsi * (0.5 - r));
  }

  // Momentum term (contrarian for mean-reversion)
  // Negative momentum (downtrend) → positive (buy)
  // Positive momentum (uptrend) → negative (sell)
  const mom_term = m !== undefined ? -m : 0;

  // Quality term (placeholder - not used in base implementation)
  const qual_term = 0;

  return {
    Δ,
    z,
    mr,
    rsi_term,
    mom_term,
    qual_term,
  };
}

/**
 * Validate signal components
 */
export function validateSignals(signals: SignalComponents): boolean {
  // Check for NaN or Infinity
  return Object.values(signals).every((val) => Number.isFinite(val));
}
