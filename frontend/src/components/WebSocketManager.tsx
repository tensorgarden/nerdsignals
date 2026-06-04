/**
 * WebSocket Manager Component
 * Centralized WebSocket connection management and message handling
 */

import { useEffect, useCallback } from 'react';
import { useWebSocket } from '@/hooks/useWebSocket';
import { useWSStore } from '@/stores/wsStore';
import type { WebSocketMessage } from '@/types/api';

export function WebSocketManager() {
  const { setConnected, setLatestQuote, setLatestPosition, setLatestAlgorithmExecution, incrementQuoteUpdateCount, incrementTradeExecutedCount } = useWSStore();

  const handleMessage = useCallback((message: WebSocketMessage) => {
    switch (message.type) {
      case 'quote_update':
        if (message.data?.quote) {
          setLatestQuote(message.data.quote);
          incrementQuoteUpdateCount();
        }
        break;

      case 'position_update':
        if (message.data?.position) {
          setLatestPosition(message.data.position);
        }
        break;

      case 'trade_executed':
        incrementTradeExecutedCount();
        if (message.data?.position) {
          setLatestPosition(message.data.position);
        }
        break;

      case 'algorithm_execution':
        if (message.data?.execution) {
          setLatestAlgorithmExecution(message.data.execution);
        }
        break;

      case 'state_change':
        // State change handled by other components
        break;

      case 'health_update':
        // Health update handled by other components
        break;

      case 'database_operation':
        // Database operations handled by Database page component
        // No action needed in global manager
        break;

      case 'error':
        console.error('WebSocket Error:', message.data);
        break;

      case 'ping':
      case 'pong':
        // Keep-alive messages, no action needed
        break;

      default:
        console.warn('Unknown WebSocket message type:', message.type);
    }
  }, [setLatestQuote, incrementQuoteUpdateCount, setLatestPosition, incrementTradeExecutedCount, setLatestAlgorithmExecution]);

  const handleOpen = useCallback(() => {
    setConnected(true);
  }, [setConnected]);

  const handleClose = useCallback(() => {
    setConnected(false);
  }, [setConnected]);

  const handleError = useCallback((error: Event) => {
    console.error('WebSocket connection error:', error);
    setConnected(false);
  }, [setConnected]);

  const { isConnected } = useWebSocket({
    url: '/ws',
    onMessage: handleMessage,
    onOpen: handleOpen,
    onClose: handleClose,
    onError: handleError,
  });

  // Update connection status whenever it changes
  useEffect(() => {
    setConnected(isConnected);
  }, [isConnected, setConnected]);

  // This component doesn't render anything
  return null;
}
