/**
 * WebSocket Store
 * WebSocket connection state management
 */

import { create } from 'zustand';
import type { Quote, PositionSummary, AlgorithmExecution } from '@/types/api';

interface WSState {
  // Connection status
  isConnected: boolean;
  setConnected: (connected: boolean) => void;

  // Latest data from WebSocket
  latestQuote: Quote | null;
  setLatestQuote: (quote: Quote) => void;

  latestPosition: PositionSummary | null;
  setLatestPosition: (position: PositionSummary) => void;

  latestAlgorithmExecution: AlgorithmExecution | null;
  setLatestAlgorithmExecution: (execution: AlgorithmExecution) => void;

  // Event counters
  quoteUpdateCount: number;
  tradeExecutedCount: number;
  incrementQuoteUpdateCount: () => void;
  incrementTradeExecutedCount: () => void;
}

export const useWSStore = create<WSState>((set) => ({
  // Connection status
  isConnected: false,
  setConnected: (connected) => set({ isConnected: connected }),

  // Latest data
  latestQuote: null,
  setLatestQuote: (quote) => set({ latestQuote: quote }),

  latestPosition: null,
  setLatestPosition: (position) => set({ latestPosition: position }),

  latestAlgorithmExecution: null,
  setLatestAlgorithmExecution: (execution) =>
    set({ latestAlgorithmExecution: execution }),

  // Event counters
  quoteUpdateCount: 0,
  tradeExecutedCount: 0,
  incrementQuoteUpdateCount: () =>
    set((state) => ({ quoteUpdateCount: state.quoteUpdateCount + 1 })),
  incrementTradeExecutedCount: () =>
    set((state) => ({ tradeExecutedCount: state.tradeExecutedCount + 1 })),
}));
