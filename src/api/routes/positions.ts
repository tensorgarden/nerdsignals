/**
 * Positions Routes
 * Endpoints for position tracking, lots, and P&L
 */

import { Router, type Request, type Response } from 'express';
import { getDatabase } from '../../lib/database.js';
import { getLogger } from '../../lib/logger.js';
import type { ApiResponse, PositionResponse, LotDetails } from '../../types/api.js';
import type { Lot, PositionSummary, TradePerformance } from '../../types/trade.js';

const logger = getLogger('api:positions');

export function createPositionsRouter(): Router {
  const router = Router();

  /**
   * GET /api/positions/summary
   * Get current position summary
   */
  router.get('/summary', (_req: Request, res: Response): void => {
    try {
      const db = getDatabase();

      // Get current price
      const latestQuote = db
        .prepare('SELECT mid_price as midPrice FROM quotes ORDER BY timestamp DESC LIMIT 1')
        .get() as { midPrice: number } | undefined;

      const currentPrice = latestQuote?.midPrice || 0;

      // Get position summary
      const openLots = db
        .prepare(`
          SELECT
            id,
            opened_fill_id as openedFillId,
            opened_at as openedAt,
            cost_basis as costBasis,
            qty_original as qtyOriginal,
            qty_remaining as qtyRemaining,
            avg_cost_per_base as avgCostPerBase,
            status,
            closed_at as closedAt,
            created_at as createdAt
          FROM lots
          WHERE status IN ('OPEN', 'PARTIAL')
          ORDER BY opened_at ASC
        `)
        .all() as Lot[];

      let totalQty = 0;
      let totalCost = 0;
      let bestCost = Infinity;
      let worstCost = 0;

      for (const lot of openLots) {
        totalQty += lot.qtyRemaining;
        const cost = lot.qtyRemaining * lot.avgCostPerBase;
        totalCost += cost;
        bestCost = Math.min(bestCost, lot.avgCostPerBase);
        worstCost = Math.max(worstCost, lot.avgCostPerBase);
      }

      const avgCost = totalQty > 0 ? totalCost / totalQty : 0;
      const unrealizedPnl = totalQty * (currentPrice - avgCost);
      const unrealizedPnlPct = avgCost > 0 ? (unrealizedPnl / totalCost) * 100 : 0;

      const summary: PositionSummary = {
        openLots: openLots.length,
        totalQty,
        totalCost,
        avgCost,
        bestCost: bestCost === Infinity ? 0 : bestCost,
        worstCost,
        currentPrice,
        unrealizedPnl,
        unrealizedPnlPct,
      };

      // Get performance metrics
      const performanceRow = db
        .prepare(`
          SELECT
            COUNT(*) as totalTrades,
            SUM(CASE WHEN realized_pnl > 0 THEN 1 ELSE 0 END) as winningTrades,
            SUM(CASE WHEN realized_pnl < 0 THEN 1 ELSE 0 END) as losingTrades,
            SUM(realized_pnl) as totalPnl,
            AVG(realized_pnl) as avgPnl,
            AVG(CASE WHEN realized_pnl > 0 THEN realized_pnl END) as avgWin,
            AVG(CASE WHEN realized_pnl < 0 THEN realized_pnl END) as avgLoss,
            MAX(realized_pnl) as maxWin,
            MIN(realized_pnl) as maxLoss,
            AVG(hold_duration_seconds) as avgHoldSeconds
          FROM realizations
        `)
        .get() as any;

      const totalWins = performanceRow?.avgWin ? (performanceRow.winningTrades * Math.abs(performanceRow.avgWin)) : 0;
      const totalLosses = performanceRow?.avgLoss ? Math.abs(performanceRow.losingTrades * performanceRow.avgLoss) : 0;

      const performance: TradePerformance = {
        totalTrades: performanceRow?.totalTrades || 0,
        winningTrades: performanceRow?.winningTrades || 0,
        losingTrades: performanceRow?.losingTrades || 0,
        winRate: performanceRow?.totalTrades > 0 ? (performanceRow.winningTrades / performanceRow.totalTrades) * 100 : 0,
        totalPnl: performanceRow?.totalPnl || 0,
        avgPnl: performanceRow?.avgPnl || 0,
        avgWin: performanceRow?.avgWin || 0,
        avgLoss: performanceRow?.avgLoss || 0,
        profitFactor: totalLosses > 0 ? totalWins / totalLosses : 0,
        maxWin: performanceRow?.maxWin || 0,
        maxLoss: performanceRow?.maxLoss || 0,
        avgHoldSeconds: performanceRow?.avgHoldSeconds || 0,
      };

      const data: PositionResponse = {
        summary,
        openLots,
        performance,
        timestamp: Date.now(),
      };

      const response: ApiResponse<PositionResponse> = {
        success: true,
        data,
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to get position summary');
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve position summary',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * GET /api/positions/lots
   * Get all open lots with details
   */
  router.get('/lots', (_req: Request, res: Response): void => {
    try {
      const db = getDatabase();

      // Get current price
      const latestQuote = db
        .prepare('SELECT mid_price as midPrice FROM quotes ORDER BY timestamp DESC LIMIT 1')
        .get() as { midPrice: number } | undefined;

      const currentPrice = latestQuote?.midPrice || 0;

      // Get open lots
      const openLots = db
        .prepare(`
          SELECT
            id,
            opened_fill_id as openedFillId,
            opened_at as openedAt,
            cost_basis as costBasis,
            qty_original as qtyOriginal,
            qty_remaining as qtyRemaining,
            avg_cost_per_base as avgCostPerBase,
            status,
            closed_at as closedAt,
            created_at as createdAt
          FROM lots
          WHERE status IN ('OPEN', 'PARTIAL')
          ORDER BY opened_at ASC
        `)
        .all() as Lot[];

      // Add unrealized P&L to each lot
      const lotsWithDetails: LotDetails[] = openLots.map((lot) => {
        const unrealizedPnl = lot.qtyRemaining * (currentPrice - lot.avgCostPerBase);
        const costBasis = lot.qtyRemaining * lot.avgCostPerBase;
        const unrealizedPnlPct = costBasis > 0 ? (unrealizedPnl / costBasis) * 100 : 0;

        return {
          ...lot,
          currentPrice,
          unrealizedPnl,
          unrealizedPnlPct,
        };
      });

      const response: ApiResponse<LotDetails[]> = {
        success: true,
        data: lotsWithDetails,
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to get lots');
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve lots',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * GET /api/positions/lots/:id
   * Get specific lot by ID
   */
  router.get('/lots/:id', (req: Request, res: Response): void => {
    try {
      const lotId = parseInt(req.params.id as string);

      if (isNaN(lotId)) {
        res.status(400).json({
          success: false,
          error: 'Invalid lot ID',
          timestamp: Date.now(),
        });
        return;
      }

      const db = getDatabase();

      // Get lot
      const lot = db
        .prepare(`
          SELECT
            id,
            opened_fill_id as openedFillId,
            opened_at as openedAt,
            cost_basis as costBasis,
            qty_original as qtyOriginal,
            qty_remaining as qtyRemaining,
            avg_cost_per_base as avgCostPerBase,
            status,
            closed_at as closedAt,
            created_at as createdAt
          FROM lots
          WHERE id = ?
        `)
        .get(lotId) as Lot | undefined;

      if (!lot) {
        res.status(404).json({
          success: false,
          error: 'Lot not found',
          timestamp: Date.now(),
        });
        return;
      }

      // Get current price
      const latestQuote = db
        .prepare('SELECT mid_price as midPrice FROM quotes ORDER BY timestamp DESC LIMIT 1')
        .get() as { midPrice: number } | undefined;

      const currentPrice = latestQuote?.midPrice || 0;

      // Calculate unrealized P&L
      const unrealizedPnl = lot.qtyRemaining * (currentPrice - lot.avgCostPerBase);
      const costBasis = lot.qtyRemaining * lot.avgCostPerBase;
      const unrealizedPnlPct = costBasis > 0 ? (unrealizedPnl / costBasis) * 100 : 0;

      const lotDetails: LotDetails = {
        ...lot,
        currentPrice,
        unrealizedPnl,
        unrealizedPnlPct,
      };

      const response: ApiResponse<LotDetails> = {
        success: true,
        data: lotDetails,
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to get lot');
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve lot',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * GET /api/positions/performance
   * Get trading performance metrics
   */
  router.get('/performance', (_req: Request, res: Response): void => {
    try {
      const db = getDatabase();

      const performanceRow = db
        .prepare(`
          SELECT
            COUNT(*) as totalTrades,
            SUM(CASE WHEN realized_pnl > 0 THEN 1 ELSE 0 END) as winningTrades,
            SUM(CASE WHEN realized_pnl < 0 THEN 1 ELSE 0 END) as losingTrades,
            SUM(realized_pnl) as totalPnl,
            AVG(realized_pnl) as avgPnl,
            AVG(CASE WHEN realized_pnl > 0 THEN realized_pnl END) as avgWin,
            AVG(CASE WHEN realized_pnl < 0 THEN realized_pnl END) as avgLoss,
            MAX(realized_pnl) as maxWin,
            MIN(realized_pnl) as maxLoss,
            AVG(hold_duration_seconds) as avgHoldSeconds
          FROM realizations
        `)
        .get() as any;

      const totalWins = performanceRow?.avgWin ? (performanceRow.winningTrades * Math.abs(performanceRow.avgWin)) : 0;
      const totalLosses = performanceRow?.avgLoss ? Math.abs(performanceRow.losingTrades * performanceRow.avgLoss) : 0;

      const performance: TradePerformance = {
        totalTrades: performanceRow?.totalTrades || 0,
        winningTrades: performanceRow?.winningTrades || 0,
        losingTrades: performanceRow?.losingTrades || 0,
        winRate: performanceRow?.totalTrades > 0 ? (performanceRow.winningTrades / performanceRow.totalTrades) * 100 : 0,
        totalPnl: performanceRow?.totalPnl || 0,
        avgPnl: performanceRow?.avgPnl || 0,
        avgWin: performanceRow?.avgWin || 0,
        avgLoss: performanceRow?.avgLoss || 0,
        profitFactor: totalLosses > 0 ? totalWins / totalLosses : 0,
        maxWin: performanceRow?.maxWin || 0,
        maxLoss: performanceRow?.maxLoss || 0,
        avgHoldSeconds: performanceRow?.avgHoldSeconds || 0,
      };

      const response: ApiResponse<TradePerformance> = {
        success: true,
        data: performance,
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to get performance metrics');
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve performance metrics',
        timestamp: Date.now(),
      });
    }
  });

  return router;
}
