/**
 * Trades Routes
 * Endpoints for trade history, fills, and realizations
 */

import { Router, type Request, type Response } from 'express';
import { getDatabase } from '../../lib/database.js';
import { getLogger } from '../../lib/logger.js';
import type { PaginatedResponse, ApiResponse, TradesQueryParams, FillWithDetails, TradesSummary } from '../../types/api.js';
import type { Fill, Realization } from '../../types/trade.js';

const logger = getLogger('api:trades');

export function createTradesRouter(): Router {
  const router = Router();

  /**
   * GET /api/trades
   * Get trade history with pagination
   * Query params: page, limit, side, from, to
   */
  router.get('/', (req: Request, res: Response) => {
    try {
      const params: TradesQueryParams = {
        page: req.query.page ? parseInt(req.query.page as string) : 1,
        limit: req.query.limit ? parseInt(req.query.limit as string) : 50,
        side: req.query.side as 'BUY' | 'SELL' | 'ALL' | undefined,
        from: req.query.from ? parseInt(req.query.from as string) : undefined,
        to: req.query.to ? parseInt(req.query.to as string) : undefined,
      };

      // Validate params
      if (params.page && params.page < 1) {
        res.status(400).json({
          success: false,
          error: 'Page must be >= 1',
          timestamp: Date.now(),
        });
        return;
      }

      if (params.limit && (params.limit < 1 || params.limit > 1000)) {
        res.status(400).json({
          success: false,
          error: 'Limit must be between 1 and 1000',
          timestamp: Date.now(),
        });
        return;
      }

      if (params.side && !['BUY', 'SELL', 'ALL'].includes(params.side)) {
        res.status(400).json({
          success: false,
          error: 'Side must be BUY, SELL, or ALL',
          timestamp: Date.now(),
        });
        return;
      }

      const db = getDatabase();

      // Build WHERE clause
      const conditions: string[] = [];
      const queryParams: any[] = [];

      if (params.side && params.side !== 'ALL') {
        conditions.push('side = ?');
        queryParams.push(params.side);
      }

      if (params.from) {
        conditions.push('timestamp >= ?');
        queryParams.push(params.from);
      }

      if (params.to) {
        conditions.push('timestamp <= ?');
        queryParams.push(params.to);
      }

      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

      // Get total count
      const countRow = db
        .prepare(`SELECT COUNT(*) as total FROM fills ${whereClause}`)
        .get(...queryParams) as { total: number };

      const total = countRow.total;
      const totalPages = Math.ceil(total / (params.limit || 50));

      // Get fills with pagination
      const offset = ((params.page || 1) - 1) * (params.limit || 50);
      const fills = db
        .prepare(`
          SELECT
            id,
            signature,
            timestamp,
            side,
            base_qty as baseQty,
            quote_qty as quoteQty,
            price,
            slot,
            fee,
            jupiter_route as jupiterRoute,
            confirmed_at as confirmedAt,
            created_at as createdAt
          FROM fills
          ${whereClause}
          ORDER BY timestamp DESC
          LIMIT ? OFFSET ?
        `)
        .all(...queryParams, params.limit, offset) as Fill[];

      // Get realizations for SELL fills
      const fillsWithDetails: FillWithDetails[] = fills.map((fill) => {
        if (fill.side === 'SELL') {
          const realizations = db
            .prepare(`
              SELECT
                id,
                lot_id as lotId,
                qty_sold as qtySold,
                realized_pnl as realizedPnl,
                realized_pnl_pct as realizedPnlPct
              FROM realizations
              WHERE sell_fill_id = ?
            `)
            .all(fill.id) as any[];

          return {
            ...fill,
            realizations,
          };
        }
        return fill;
      });

      const response: PaginatedResponse<FillWithDetails> = {
        success: true,
        data: fillsWithDetails,
        pagination: {
          page: params.page || 1,
          limit: params.limit || 50,
          total,
          totalPages,
        },
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to get trades');
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve trades',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * GET /api/trades/summary
   * Get trade summary statistics
   */
  router.get('/summary', (_req: Request, res: Response) => {
    try {
      const db = getDatabase();

      const summaryRow = db
        .prepare(`
          SELECT
            COUNT(*) as totalTrades,
            SUM(CASE WHEN side = 'BUY' THEN 1 ELSE 0 END) as totalBuys,
            SUM(CASE WHEN side = 'SELL' THEN 1 ELSE 0 END) as totalSells,
            SUM(quote_qty) as totalVolume,
            AVG(quote_qty) as avgTradeSize
          FROM fills
        `)
        .get() as any;

      // Get total P&L from realizations
      const pnlRow = db
        .prepare('SELECT SUM(realized_pnl) as totalPnl FROM realizations')
        .get() as { totalPnl: number | null };

      const summary: TradesSummary = {
        totalTrades: summaryRow?.totalTrades || 0,
        totalBuys: summaryRow?.totalBuys || 0,
        totalSells: summaryRow?.totalSells || 0,
        totalVolume: summaryRow?.totalVolume || 0,
        totalPnl: pnlRow?.totalPnl || 0,
        avgTradeSize: summaryRow?.avgTradeSize || 0,
      };

      const response: ApiResponse<TradesSummary> = {
        success: true,
        data: summary,
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to get trade summary');
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve trade summary',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * GET /api/trades/:id
   * Get specific trade by ID
   */
  router.get('/:id', (req: Request, res: Response) => {
    try {
      const fillId = parseInt(req.params.id as string);

      if (isNaN(fillId)) {
        res.status(400).json({
          success: false,
          error: 'Invalid fill ID',
          timestamp: Date.now(),
        });
        return;
      }

      const db = getDatabase();

      const fill = db
        .prepare(`
          SELECT
            id,
            signature,
            timestamp,
            side,
            base_qty as baseQty,
            quote_qty as quoteQty,
            price,
            slot,
            fee,
            jupiter_route as jupiterRoute,
            confirmed_at as confirmedAt,
            created_at as createdAt
          FROM fills
          WHERE id = ?
        `)
        .get(fillId) as Fill | undefined;

      if (!fill) {
        res.status(404).json({
          success: false,
          error: 'Trade not found',
          timestamp: Date.now(),
        });
        return;
      }

      // Get realizations if SELL
      let fillWithDetails: FillWithDetails = fill;
      if (fill.side === 'SELL') {
        const realizations = db
          .prepare(`
            SELECT
              id,
              lot_id as lotId,
              qty_sold as qtySold,
              realized_pnl as realizedPnl,
              realized_pnl_pct as realizedPnlPct
            FROM realizations
            WHERE sell_fill_id = ?
          `)
          .all(fill.id) as any[];

        fillWithDetails = {
          ...fill,
          realizations,
        };
      }

      const response: ApiResponse<FillWithDetails> = {
        success: true,
        data: fillWithDetails,
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to get trade');
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve trade',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * GET /api/trades/realizations
   * Get all P&L realizations
   */
  router.get('/realizations/all', (req: Request, res: Response) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string) : 100;

      if (limit < 1 || limit > 1000) {
        res.status(400).json({
          success: false,
          error: 'Limit must be between 1 and 1000',
          timestamp: Date.now(),
        });
        return;
      }

      const db = getDatabase();

      const realizations = db
        .prepare(`
          SELECT
            id,
            sell_fill_id as sellFillId,
            lot_id as lotId,
            qty_sold as qtySold,
            proceeds_quote as proceedsQuote,
            cost_quote as costQuote,
            realized_pnl as realizedPnl,
            realized_pnl_pct as realizedPnlPct,
            hold_duration_seconds as holdDurationSeconds,
            created_at as createdAt
          FROM realizations
          ORDER BY created_at DESC
          LIMIT ?
        `)
        .all(limit) as Realization[];

      const response: ApiResponse<Realization[]> = {
        success: true,
        data: realizations,
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to get realizations');
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve realizations',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * GET /api/trades/recent
   * Get recent trades (shortcut for latest)
   */
  router.get('/recent/latest', (req: Request, res: Response) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string) : 20;

      if (limit < 1 || limit > 100) {
        res.status(400).json({
          success: false,
          error: 'Limit must be between 1 and 100',
          timestamp: Date.now(),
        });
        return;
      }

      const db = getDatabase();

      const fills = db
        .prepare(`
          SELECT
            id,
            signature,
            timestamp,
            side,
            base_qty as baseQty,
            quote_qty as quoteQty,
            price,
            slot,
            fee,
            jupiter_route as jupiterRoute,
            confirmed_at as confirmedAt,
            created_at as createdAt
          FROM fills
          ORDER BY timestamp DESC
          LIMIT ?
        `)
        .all(limit) as Fill[];

      const response: ApiResponse<Fill[]> = {
        success: true,
        data: fills,
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to get recent trades');
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve recent trades',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * GET /api/trades/history
   * Get historical wallet transactions (SOL/USDC swaps)
   * This includes all past transactions, not just those made by the bot
   */
  router.get('/history/wallet', (req: Request, res: Response) => {
    try {
      const limit = req.query.limit ? parseInt(req.query.limit as string) : 30;
      const type = req.query.type as 'buy' | 'sell' | undefined;

      if (limit < 1 || limit > 100) {
        res.status(400).json({
          success: false,
          error: 'Limit must be between 1 and 100',
          timestamp: Date.now(),
        });
        return;
      }

      const db = getDatabase();

      // Check if historical_transactions table exists
      const tableExists = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name='historical_transactions'"
        )
        .get();

      if (!tableExists) {
        res.status(404).json({
          success: false,
          error: 'Historical transactions not yet ingested. Please run the transaction-history-ingestor service.',
          timestamp: Date.now(),
        });
        return;
      }

      // Build query
      let query = `
        SELECT
          signature,
          timestamp,
          type,
          sol_amount as solAmount,
          usdc_amount as usdcAmount,
          price,
          program,
          ingested_at as ingestedAt
        FROM historical_transactions
      `;

      const queryParams: any[] = [];

      if (type) {
        query += ' WHERE type = ?';
        queryParams.push(type);
      }

      query += ' ORDER BY timestamp DESC LIMIT ?';
      queryParams.push(limit);

      const transactions = db.prepare(query).all(...queryParams) as any[];

      const response: ApiResponse<any[]> = {
        success: true,
        data: transactions,
        timestamp: Date.now(),
      };

      res.json(response);
    } catch (error) {
      logger.error({ error }, 'Failed to get historical transactions');
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve historical transactions',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * POST /api/trades/ingest-wallet-lot
   * Ingest the most recent wallet buy transaction as Lot 1 for testing
   */
  router.post('/ingest-wallet-lot', async (_req: Request, res: Response) => {
    try {
      const { WalletLotIngestor } = await import('../../services/wallet-lot-ingestor.js');

      // Get the latest buy transaction
      const latestBuy = WalletLotIngestor.getLatestBuyTransaction();

      if (!latestBuy) {
        res.status(404).json({
          success: false,
          error: 'No buy transactions found in wallet history. Run transaction-history-ingestor first.',
          timestamp: Date.now(),
        });
        return;
      }

      // Ingest as lot
      const result = WalletLotIngestor.ingestTransactionAsLot(latestBuy);

      logger.info({ fillId: result.fillId, lotId: result.lotId }, 'Wallet transaction ingested as lot');

      res.json({
        success: true,
        data: {
          fillId: result.fillId,
          lotId: result.lotId,
          transaction: latestBuy,
          message: 'Wallet transaction successfully ingested as Lot ' + result.lotId,
        },
        timestamp: Date.now(),
      });
    } catch (error: any) {
      logger.error({ error }, 'Failed to ingest wallet transaction as lot');
      res.status(500).json({
        success: false,
        error: error.message || 'Failed to ingest wallet transaction',
        timestamp: Date.now(),
      });
    }
  });

  /**
   * GET /api/trades/wallet-transactions
   * Get all historical wallet transactions
   */
  router.get('/wallet-transactions', async (_req: Request, res: Response) => {
    try {
      const { WalletLotIngestor } = await import('../../services/wallet-lot-ingestor.js');

      const transactions = WalletLotIngestor.getAllTransactions();

      res.json({
        success: true,
        data: transactions,
        timestamp: Date.now(),
      });
    } catch (error) {
      logger.error({ error }, 'Failed to get wallet transactions');
      res.status(500).json({
        success: false,
        error: 'Failed to retrieve wallet transactions',
        timestamp: Date.now(),
      });
    }
  });

  return router;
}
