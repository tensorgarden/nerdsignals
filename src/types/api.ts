/**
 * API Type Definitions
 * Types for REST API requests and responses
 */

import type { Quote, EMARecord, VolatilityRecord, RSIRecord } from './market.js';
import type { Fill, Lot, PositionSummary, TradePerformance } from './trade.js';
import type { SystemState, SystemStatus } from './state.js';

// ============================================================================
// Response Wrappers
// ============================================================================

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  timestamp: number;
}

export interface PaginatedResponse<T> {
  success: boolean;
  data: T[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  timestamp: number;
}

// ============================================================================
// Market Data Endpoints
// ============================================================================

export interface LatestMarketData {
  quote: Quote | null;
  ema: EMARecord | null;
  volatility: VolatilityRecord | null;
  rsi: RSIRecord | null;
  momentum: number | null;
  delta: number | null;
  timestamp: number;
}

export interface MarketHistoryParams {
  from?: number; // Unix timestamp
  to?: number; // Unix timestamp
  limit?: number;
}

export interface MarketHistory {
  quotes: Quote[];
  ema: EMARecord[];
  volatility: VolatilityRecord[];
  rsi: RSIRecord[];
}

// ============================================================================
// Position Endpoints
// ============================================================================

export interface PositionResponse {
  summary: PositionSummary;
  openLots: Lot[];
  performance: TradePerformance;
  timestamp: number;
}

export interface LotDetails extends Lot {
  currentPrice?: number;
  unrealizedPnl?: number;
  unrealizedPnlPct?: number;
}

// ============================================================================
// Trade Endpoints
// ============================================================================

export interface TradesQueryParams {
  page?: number;
  limit?: number;
  side?: 'BUY' | 'SELL' | 'ALL';
  from?: number; // Unix timestamp
  to?: number; // Unix timestamp
}

export interface FillWithDetails extends Fill {
  realizations?: Array<{
    id: number;
    lotId: number;
    qtySold: number;
    realizedPnl: number;
    realizedPnlPct: number;
  }>;
}

export interface TradesSummary {
  totalTrades: number;
  totalBuys: number;
  totalSells: number;
  totalVolume: number;
  totalPnl: number;
  avgTradeSize: number;
}

// ============================================================================
// Configuration Endpoints
// ============================================================================

export interface ConfigUpdateRequest {
  section: 'algorithm' | 'execution' | 'risk' | 'services';
  updates: Record<string, any>;
}

export interface ConfigValidationError {
  field: string;
  message: string;
  value?: any;
}

export interface ConfigUpdateResponse {
  success: boolean;
  updated: Record<string, any>;
  errors?: ConfigValidationError[];
  timestamp: number;
}

// ============================================================================
// Control Endpoints
// ============================================================================

export interface PauseRequest {
  reason?: string;
}

export interface ResumeRequest {
  reason?: string;
}

export interface StopRequest {
  reason?: string;
}

export interface SetTargetRequest {
  x_target: number;
  reason?: string;
}

export interface ControlResponse {
  success: boolean;
  action: 'pause' | 'resume' | 'set_target' | 'stop';
  previous_status?: SystemStatus;
  new_status: SystemStatus;
  details?: Record<string, any>;
  timestamp: number;
}

// ============================================================================
// State Endpoints
// ============================================================================

export interface SystemStateResponse extends SystemState {
  uptime?: number;
  memory?: {
    heapUsed: number;
    heapTotal: number;
    external: number;
    rss: number;
  };
}

export interface HealthCheckResponse {
  status: 'healthy' | 'degraded' | 'unhealthy';
  services: Record<string, {
    status: 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
    lastUpdate?: number;
    message?: string;
  }>;
  timestamp: number;
  performance?: {
    uptime: number;
    memory: {
      heapUsed: number;
      heapTotal: number;
      heapUsedPercent: number;
      rss: number;
    };
    cpu?: NodeJS.CpuUsage;
  };
}

// ============================================================================
// Algorithm Execution Endpoints
// ============================================================================

export interface AlgorithmExecution {
  id?: number;
  timestamp: number;
  price: number;
  ema: number;
  delta: number;
  volatility: number;
  spreadPct: number;
  rsi: number | null;
  momentum: number | null;
  u_adj: number;
  intensity: number;
  rate: number;
  flow: number;
  direction: number;
  n_orders: number;
  orders_executed: number;
  createdAt?: number;
}

export interface AlgorithmHistoryParams {
  from?: number;
  to?: number;
  limit?: number;
}

// ============================================================================
// WebSocket Events
// ============================================================================

export type WebSocketEventType =
  | 'quote_update'
  | 'trade_executed'
  | 'position_update'
  | 'algorithm_execution'
  | 'state_change'
  | 'health_update'
  | 'database_operation'
  | 'error';

export interface WebSocketEvent<T = any> {
  type: WebSocketEventType;
  data: T;
  timestamp: number;
}

export interface QuoteUpdateEvent {
  quote: Quote;
  ema?: number;
  volatility?: number;
}

export interface TradeExecutedEvent {
  fill: Fill;
  position: PositionSummary;
  pnl?: number;
}

export interface PositionUpdateEvent {
  position: PositionSummary;
  openLots: number;
  exposure: number;
}

export interface AlgorithmExecutionEvent {
  execution: AlgorithmExecution;
  ordersGenerated: number;
  ordersExecuted: number;
}

export interface StateChangeEvent {
  previous: SystemStatus;
  current: SystemStatus;
  reason?: string;
}

export interface HealthUpdateEvent {
  service: string;
  status: 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
  message?: string;
}

// ============================================================================
// Error Responses
// ============================================================================

export interface ApiError {
  error: string;
  code?: string;
  details?: any;
  timestamp: number;
}

export interface ValidationError {
  field: string;
  message: string;
  value?: any;
}

export interface ErrorResponse {
  success: false;
  error: string;
  code?: string;
  details?: any;
  validationErrors?: ValidationError[];
  timestamp: number;
}
