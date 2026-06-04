/**
 * API Type Definitions for Frontend
 * Mirrors backend API types with frontend-specific extensions
 */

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
// Market Data Types
// ============================================================================

export interface Quote {
  id: number;
  timestamp: number;
  priceBid: number;
  priceAsk: number;
  priceMid: number;
  spreadBps: number;
}

export interface EMARecord {
  id: number;
  timestamp: number;
  emaValue: number;
}

export interface VolatilityRecord {
  id: number;
  timestamp: number;
  volatility: number;
}

export interface RSIRecord {
  id: number;
  timestamp: number;
  rsi: number;
}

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
  from?: number;
  to?: number;
  limit?: number;
}

export interface MarketHistory {
  quotes: Quote[];
  ema: EMARecord[];
  volatility: VolatilityRecord[];
  rsi: RSIRecord[];
}

// ============================================================================
// Position Types
// ============================================================================

export interface Lot {
  id: number;
  openedFillId: number;
  openedAt: number;
  costBasis: number;
  qtyOriginal: number;
  qtyRemaining: number;
  avgCostPerBase: number;
  status: string;
  closedAt?: number;
  createdAt: number;
}

export interface PositionSummary {
  openLots: number;
  totalQty: number;
  totalCost: number;
  avgCost: number;
  bestCost: number;
  worstCost: number;
  currentPrice: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
}

export interface TradePerformance {
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  totalPnl: number;
  avgWin: number;
  avgLoss: number;
  profitFactor: number;
  largestWin: number;
  largestLoss: number;
}

export interface PositionResponse {
  summary: PositionSummary;
  openLots: Lot[];
  performance: TradePerformance;
  timestamp: number;
}

export interface LotDetails extends Lot {
  currentPrice: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
}

// ============================================================================
// Trade Types
// ============================================================================

export interface Fill {
  id: number;
  timestamp: number;
  txSignature: string;
  side: 'BUY' | 'SELL';
  qty: number;
  price: number;
  notional: number;
  fee: number;
  slippageBps: number;
}

export interface TradesQueryParams {
  page?: number;
  limit?: number;
  side?: 'BUY' | 'SELL' | 'ALL';
  from?: number;
  to?: number;
}

export interface Realization {
  id: number;
  lotId: number;
  qtySold: number;
  realizedPnl: number;
  realizedPnlPct: number;
}

export interface FillWithDetails extends Fill {
  realizations?: Realization[];
}

export interface TradesSummary {
  totalTrades: number;
  totalBuys: number;
  totalSells: number;
  totalVolume: number;
  totalFees: number;
  avgSlippageBps: number;
  performance: TradePerformance;
}

// ============================================================================
// Configuration Types
// ============================================================================

export interface AlgorithmConfig {
  signal_weights: {
    w_mr: number;
    w_rsi: number;
    w_mom: number;
    w_q: number;
  };
  transformation: {
    k: number;
    a_rsi: number;
    a_s: number;
  };
  intensity: {
    beta: number;
    theta: number;
  };
  cascading: {
    lambda_min: number;
    lambda_max: number;
    p: number;
    F_max: number;
    gamma: number;
    e0: number;
  };
}

export interface StrategyConfig {
  ema: {
    window_seconds: number;
  };
  volatility: {
    window_seconds: number;
  };
  rsi: {
    period: number;
    enabled: boolean;
  };
}

export interface ExecutionConfig {
  slippage_tolerance_bps: number;
  max_retries: number;
  confirmation_timeout_ms: number;
}

export interface RiskConfig {
  max_position_sol: number;
  max_exposure_usdc: number;
  min_trade_size_usdc: number;
  max_trade_size_usdc: number;
}

export interface SystemConfig {
  algorithm: AlgorithmConfig;
  strategy: StrategyConfig;
  execution: ExecutionConfig;
  risk: RiskConfig;
}

export interface ConfigUpdateRequest {
  section: 'algorithm' | 'strategy' | 'execution' | 'risk' | 'services';
  updates: Record<string, any>;
  reason?: string;
}

// ============================================================================
// Control Types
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

export interface ControlStatus {
  isPaused: boolean;
  lastPausedAt?: number;
  lastResumedAt?: number;
  currentTarget: number;
}

// ============================================================================
// State Types
// ============================================================================

export interface SystemState {
  status?: 'stopped' | 'running' | 'paused' | 'error';
  position: {
    x: number;
    x_target: number;
  };
  last_execution?: {
    timestamp: number;
    intensity: number;
    direction: number;
    cascading_rate: number;
    n_orders: number;
    cascading_size: number;
    slice_notional: number;
  };
  balances?: {
    sol: number | null;
    usdc: number | null;
    last_updated: number | null;
  };
  simulation?: {
    mode: boolean;
    balances: {
      sol: number;
      usdc: number;
      last_updated: number;
    };
  };
  health?: {
    [key: string]: 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
  };
  is_paused: boolean;
  paused_at?: number;
  paused_reason?: string;
  updated_at?: number;
}

export interface ServiceHealthDetail {
  status: 'healthy' | 'degraded' | 'unhealthy' | 'unknown';
  lastUpdate?: number;
  timeSinceUpdate?: number;
  errors?: number;
  warnings?: number;
  message?: string;
}

export interface HealthStatus {
  status: 'healthy' | 'degraded' | 'unhealthy';
  services: {
    price_ingestor: ServiceHealthDetail;
    ema_calculator: ServiceHealthDetail;
    volatility_tracker: ServiceHealthDetail;
    trading_runner: ServiceHealthDetail;
    api_server: ServiceHealthDetail;
  };
  timestamp: number;
  performance?: {
    uptime: number;
    memory: {
      heapUsed: number;
      heapTotal: number;
      heapUsedPercent: number;
      rss: number;
    };
    cpu?: {
      user: number;
      system: number;
    };
  };
}

export interface AlgorithmExecution {
  id: number;
  timestamp: number;
  intensity: number;
  direction: number;
  cascadingRate: number;
  cascadingSize: number;
  nOrders: number;
  sliceNotional: number;
  executedOrders: number;
  totalNotional: number;
}

export interface SystemEvent {
  id: number;
  timestamp: number;
  level: 'INFO' | 'WARN' | 'ERROR';
  service: string;
  event: string;
  message: string;
}

// ============================================================================
// WebSocket Event Types
// ============================================================================

export interface WebSocketMessage {
  type: 'quote_update' | 'trade_executed' | 'position_update' | 'algorithm_execution' | 'state_change' | 'health_update' | 'database_operation' | 'error' | 'ping' | 'pong';
  data?: any;
  timestamp: number;
}

export interface QuoteUpdateEvent {
  quote: Quote;
  ema?: EMARecord;
  delta?: number;
}

export interface TradeExecutedEvent {
  fill: Fill;
  position: PositionSummary;
}

export interface PositionUpdateEvent {
  summary: PositionSummary;
  openLots: Lot[];
}

export interface AlgorithmExecutionEvent {
  execution: AlgorithmExecution;
}

export interface StateChangeEvent {
  state: SystemState;
  reason?: string;
}

export interface HealthUpdateEvent {
  health: HealthStatus;
}

export interface ErrorEvent {
  error: string;
  service?: string;
  details?: any;
}

// ============================================================================
// Wallet Types
// ============================================================================

export interface WalletBalance {
  sol: number;
  usdc: number;
  totalValueUSD: number;
  lastUpdate: number;
}

export interface WalletInfo {
  publicKey: string;
  balances: {
    sol: number;
    usdc: number;
  };
  totalValueUSD: number;
  lastUpdate: number;
}

// ============================================================================
// Simulation Types
// ============================================================================

export interface SimulationConfig {
  enabled: boolean;
  initial_sol_balance: number;
  initial_usdc_balance: number;
  use_real_slippage: boolean;
  slippage_bps_override: number | null;
  simulate_transaction_failures: boolean;
  failure_rate_pct: number;
}

export interface SimulatedBalances {
  sol: number;
  usdc: number;
  last_updated: number;
}

export interface SimulationStatus {
  success: boolean;
  enabled: boolean;
  active: boolean;
  balances: {
    sol: number;
    usdc: number;
    last_updated: number;
  } | null;
  timestamp: number;
}

export interface ResetBalancesRequest {
  sol?: number;
  usdc?: number;
}

export interface ResetBalancesResponse {
  success: boolean;
  balances: {
    sol: number;
    usdc: number;
  };
  timestamp: number;
}
