/**
 * Dashboard Page
 * Main dashboard with all cards and chart
 */

import { MarketCard } from '@/components/dashboard/MarketCard';
import { PositionCard } from '@/components/dashboard/PositionCard';
import { PerformanceCard } from '@/components/dashboard/PerformanceCard';
import { ControlPanel } from '@/components/dashboard/ControlPanel';
import { PriceChart } from '@/components/charts/PriceChart';

export function Dashboard() {
  return (
    <div className="h-screen flex flex-col overflow-hidden">
      {/* Page Title */}
      <div className="flex-none px-4 py-2 border-b border-gray-200 dark:border-gray-700">
        <h1 className="text-lg font-bold text-gray-900 dark:text-white">Dashboard</h1>
      </div>

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto">
        <div className="h-full flex flex-col px-4 pt-4 pb-4 gap-4">
          {/* Top Section: Four Equal Cards in a Grid */}
          <div className="flex-none">
            <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-4 gap-4">
              <div>
                <PositionCard />
              </div>
              <div>
                <PerformanceCard />
              </div>
              <div>
                <ControlPanel />
              </div>
              <div>
                <MarketCard />
              </div>
            </div>
          </div>

          {/* Chart Section - Fills Remaining Space */}
          <div className="flex-1 min-h-0">
            <PriceChart />
          </div>
        </div>
      </div>
    </div>
  );
}
