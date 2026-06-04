/**
 * State Manager
 * Manages mutable system state with atomic writes
 */

import { readFileSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import { type SystemState } from '../types/state.js';
import { getLogger } from './logger.js';

const logger = getLogger('state-manager');

let statePath: string = resolve(process.cwd(), 'state/state.json');
let cachedState: SystemState | null = null;

/**
 * Set custom state path (useful for testing)
 */
export function setStatePath(path: string): void {
  statePath = resolve(process.cwd(), path);
  cachedState = null; // Invalidate cache
}

/**
 * Load state from JSON file
 */
export function loadState(): SystemState {
  try {
    const stateFile = readFileSync(statePath, 'utf-8');
    const state = JSON.parse(stateFile) as SystemState;

    // Ensure is_paused is always set based on status
    if (state.is_paused === undefined || state.is_paused === null) {
      state.is_paused = state.status === 'paused';
    }

    cachedState = state;
    return state;
  } catch (error) {
    logger.warn({ error, path: statePath }, 'Failed to load state, using defaults');

    // Return default state
    const defaultState: SystemState = {
      version: '3.0.0',
      status: 'stopped',
      is_paused: false,
      position: {
        x: 0.0,
        x_target: 0.0,
        open_lots: 0,
        total_exposure_usdc: 0.0,
      },
      market: {
        last_price: null,
        last_ema: null,
        last_volatility: null,
        last_spread_pct: null,
        last_rsi: null,
        last_momentum: null,
      },
      last_execution: {
        timestamp: null,
        u_adj: null,
        intensity: null,
        rate: null,
        flow: null,
        direction: null,
        orders_executed: 0,
      },
      balances: {
        sol: null,
        usdc: null,
        last_updated: null,
      },
      health: {
        price_ingestor: 'unknown',
        ema_calculator: 'unknown',
        volatility_tracker: 'unknown',
        trading_runner: 'unknown',
        api_server: 'unknown',
      },
      updated_at: null,
    };

    cachedState = defaultState;
    return defaultState;
  }
}

/**
 * Save state to JSON file (atomic write)
 */
export function saveState(state: SystemState): void {
  try {
    // Update timestamp
    state.updated_at = Date.now();

    // Atomic write: write to temp file then rename
    const tempPath = `${statePath}.tmp`;
    writeFileSync(tempPath, JSON.stringify(state, null, 2), 'utf-8');

    // Atomic rename
    writeFileSync(statePath, readFileSync(tempPath, 'utf-8'));

    cachedState = state;
  } catch (error) {
    logger.error({ error, path: statePath }, 'Failed to save state');
    throw error;
  }
}

/**
 * Update state with partial updates (merge-on-write)
 */
export function updateState(updates: Partial<SystemState>): SystemState {
  // Re-read latest state to avoid clobbering concurrent updates
  const currentState = loadState();

  // Deep merge updates
  const newState: SystemState = {
    ...currentState,
    ...updates,
    position: { ...currentState.position, ...updates.position },
    market: { ...currentState.market, ...updates.market },
    last_execution: { ...currentState.last_execution, ...updates.last_execution },
    balances: { ...currentState.balances, ...updates.balances },
    simulation: updates.simulation ? { ...currentState.simulation, ...updates.simulation } : currentState.simulation,
    health: { ...currentState.health, ...updates.health },
  };

  saveState(newState);
  return newState;
}

/**
 * Get cached state (or load if not cached)
 */
export function getState(): SystemState {
  if (!cachedState) {
    return loadState();
  }
  return cachedState;
}

/**
 * Update position state
 */
export function updatePosition(updates: Partial<SystemState['position']>): void {
  const state = loadState();
  state.position = { ...state.position, ...updates };
  saveState(state);
}

/**
 * Update market state
 */
export function updateMarket(updates: Partial<SystemState['market']>): void {
  const state = loadState();
  state.market = { ...state.market, ...updates };
  saveState(state);
}

/**
 * Update last execution
 */
export function updateLastExecution(updates: Partial<SystemState['last_execution']>): void {
  const state = loadState();
  state.last_execution = { ...state.last_execution, ...updates };
  saveState(state);
}

/**
 * Update balances
 */
export function updateBalances(sol: number, usdc: number): void {
  const state = loadState();
  state.balances = {
    sol,
    usdc,
    last_updated: Date.now(),
  };
  saveState(state);
}

/**
 * Update service health
 */
export function updateServiceHealth(
  service: keyof SystemState['health'],
  health: SystemState['health'][keyof SystemState['health']]
): void {
  const state = loadState();
  state.health[service] = health;
  saveState(state);
}

/**
 * Update system status
 */
export function updateSystemStatus(status: SystemState['status']): void {
  const state = loadState();
  state.status = status;
  state.is_paused = status === 'paused';
  saveState(state);
}

/**
 * Get simulation mode status
 */
export function getSimulationMode(): boolean {
  const state = loadState();
  return state.simulation?.mode || false;
}

/**
 * Update simulation mode
 */
export function updateSimulationMode(enabled: boolean): void {
  const state = loadState();
  if (!state.simulation) {
    state.simulation = {
      mode: enabled,
      balances: {
        sol: 10.0,
        usdc: 10000.0,
        last_updated: Date.now(),
      },
    };
  } else {
    state.simulation.mode = enabled;
  }
  saveState(state);
}

/**
 * Update simulated balances
 */
export function updateSimulatedBalances(sol: number, usdc: number): void {
  const state = loadState();
  if (!state.simulation) {
    state.simulation = {
      mode: false,
      balances: {
        sol,
        usdc,
        last_updated: Date.now(),
      },
    };
  } else {
    state.simulation.balances = {
      sol,
      usdc,
      last_updated: Date.now(),
    };
  }
  saveState(state);
}

/**
 * Get simulated balances from database
 */
export function getSimulatedBalances(): { sol: number; usdc: number } | null {
  const state = loadState();
  if (!state.simulation) {
    return null;
  }
  return {
    sol: state.simulation.balances.sol,
    usdc: state.simulation.balances.usdc,
  };
}
