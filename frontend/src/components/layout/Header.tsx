/**
 * Header Component
 * Top navigation with title and WebSocket status indicator
 */

import { SunIcon, MoonIcon } from '@heroicons/react/24/outline';
import { Badge } from '@/components/common/Badge';
import { useWSStore } from '@/stores/wsStore';
import { useUIStore } from '@/stores/uiStore';

export function Header() {
  const isConnected = useWSStore((state) => state.isConnected);
  const theme = useUIStore((state) => state.theme);
  const toggleTheme = useUIStore((state) => state.toggleTheme);

  return (
    <header className="bg-white dark:bg-gray-800 border-b border-gray-200 dark:border-gray-700 shadow-sm">
      <div className="flex items-center justify-between px-6 py-4">
        <div className="flex items-center space-x-4">
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">NerdSignals</h1>
          <span className="text-sm text-gray-500 dark:text-gray-400">Trading Dashboard</span>
        </div>

        <div className="flex items-center space-x-4">
          {/* Dark Mode Toggle */}
          <button
            onClick={toggleTheme}
            className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors"
            aria-label="Toggle dark mode"
          >
            {theme === 'light' ? (
              <MoonIcon className="w-5 h-5 text-gray-600 dark:text-gray-300" />
            ) : (
              <SunIcon className="w-5 h-5 text-gray-300" />
            )}
          </button>

          {/* WebSocket Status */}
          <div className="flex items-center space-x-2">
            <span className="text-sm text-gray-600 dark:text-gray-400">WebSocket:</span>
            {isConnected ? (
              <Badge variant="success" size="sm">
                Connected
              </Badge>
            ) : (
              <Badge variant="danger" size="sm">
                Disconnected
              </Badge>
            )}
          </div>

          {/* Connection indicator dot */}
          <div className="flex items-center space-x-2">
            <div className={`w-2 h-2 rounded-full ${isConnected ? 'bg-green-500' : 'bg-red-500'} ${isConnected ? 'animate-pulse' : ''}`} />
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {isConnected ? 'Live' : 'Offline'}
            </span>
          </div>
        </div>
      </div>
    </header>
  );
}
