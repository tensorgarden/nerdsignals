/**
 * Configuration Page
 * Comprehensive trading configuration editor with controls
 */

import { TradingConfigEditor } from '@/components/config/TradingConfigEditor';

export function Configuration() {
  return (
    <div className="h-full overflow-y-auto p-6">
      <div className="space-y-6">
        {/* Page Title */}
        <div>
          <h1 className="text-3xl font-bold text-gray-900 dark:text-white">Trading Configuration</h1>
          <p className="text-gray-600 dark:text-gray-400 mt-1">
            Manage trading controls, algorithm parameters, strategy settings, execution, and risk limits
          </p>
        </div>

        {/* Main Configuration Editor */}
        <TradingConfigEditor />
      </div>
    </div>
  );
}
