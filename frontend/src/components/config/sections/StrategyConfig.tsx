/**
 * StrategyConfig Component
 * Form for editing strategy configuration
 */

import { FormField } from '../FormField';

interface StrategyConfigProps {
  config: {
    ema: {
      window_seconds: number;
      alpha_override: number | null;
    };
    volatility: {
      window_seconds: number;
      min_samples: number;
    };
    rsi: {
      period: number;
      enabled: boolean;
    };
    momentum: {
      window_seconds: number;
      enabled: boolean;
    };
  };
  onUpdate: (updates: any) => void;
}

export function StrategyConfig({ config, onUpdate }: StrategyConfigProps) {
  const handleNestedUpdate = (section: string, field: string, value: any) => {
    onUpdate({
      [section]: {
        ...config[section as keyof typeof config],
        [field]: value,
      },
    });
  };

  return (
    <div className="space-y-8">
      {/* Info banner */}
      <div className="p-4 bg-blue-50 border border-blue-200 rounded-lg text-blue-800 text-sm">
        <p className="font-semibold mb-1">Reverse EMA Mean-Reversion Strategy</p>
        <p>
          Configure EMA calculation, volatility tracking, RSI, and momentum indicators
          used by the trading strategy.
        </p>
      </div>

      {/* EMA Settings */}
      <div>
        <h4 className="text-md font-semibold text-gray-900 mb-4 pb-2 border-b">
          EMA (Exponential Moving Average)
        </h4>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <FormField
            label="Window Duration"
            value={config.ema.window_seconds}
            onChange={(v) => handleNestedUpdate('ema', 'window_seconds', v)}
            step={60}
            min={60}
            unit="seconds"
            description="Time window for EMA calculation (e.g., 1200 = 20 minutes)"
          />
          <FormField
            label="Alpha Override"
            value={config.ema.alpha_override || 0}
            onChange={(v) => handleNestedUpdate('ema', 'alpha_override', v === 0 ? null : v)}
            step={0.01}
            min={0}
            max={1}
            description="Manual alpha value (leave at 0 for auto-calculation)"
          />
        </div>
        <div className="mt-3 p-3 bg-gray-50 rounded text-xs text-gray-600">
          <p className="font-semibold mb-1">Current EMA Period:</p>
          <p>{Math.floor((config.ema?.window_seconds ?? 0) / 60)} minutes</p>
          {config.ema?.alpha_override && (
            <p className="mt-1">Using manual alpha: {(config.ema.alpha_override ?? 0).toFixed(4)}</p>
          )}
        </div>
      </div>

      {/* Volatility Settings */}
      <div>
        <h4 className="text-md font-semibold text-gray-900 mb-4 pb-2 border-b">
          Volatility Tracking
        </h4>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <FormField
            label="Window Duration"
            value={config.volatility.window_seconds}
            onChange={(v) => handleNestedUpdate('volatility', 'window_seconds', v)}
            step={60}
            min={60}
            unit="seconds"
            description="Time window for volatility calculation"
          />
          <FormField
            label="Minimum Samples"
            value={config.volatility.min_samples}
            onChange={(v) => handleNestedUpdate('volatility', 'min_samples', v)}
            step={1}
            min={10}
            description="Minimum number of samples required for volatility calculation"
          />
        </div>
        <div className="mt-3 p-3 bg-gray-50 rounded text-xs text-gray-600">
          <p className="font-semibold mb-1">Current Volatility Period:</p>
          <p>{Math.floor(config.volatility.window_seconds / 60)} minutes ({config.volatility.min_samples} min samples)</p>
        </div>
      </div>

      {/* RSI Settings */}
      <div>
        <h4 className="text-md font-semibold text-gray-900 mb-4 pb-2 border-b">
          RSI (Relative Strength Index)
        </h4>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <FormField
            label="Enabled"
            value={config.rsi.enabled}
            onChange={(v) => handleNestedUpdate('rsi', 'enabled', v)}
            type="boolean"
            description="Enable or disable RSI signal component"
          />
          <FormField
            label="Period"
            value={config.rsi.period}
            onChange={(v) => handleNestedUpdate('rsi', 'period', v)}
            step={1}
            min={2}
            max={50}
            unit="candles"
            description="Number of periods for RSI calculation (typically 14)"
            disabled={!config.rsi.enabled}
          />
        </div>
        {!config.rsi.enabled && (
          <div className="mt-3 p-3 bg-yellow-50 border border-yellow-200 rounded text-xs text-yellow-800">
            <p>RSI is currently disabled. The algorithm will not use RSI signals.</p>
          </div>
        )}
      </div>

      {/* Momentum Settings */}
      <div>
        <h4 className="text-md font-semibold text-gray-900 mb-4 pb-2 border-b">
          Momentum Indicator
        </h4>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <FormField
            label="Enabled"
            value={config.momentum.enabled}
            onChange={(v) => handleNestedUpdate('momentum', 'enabled', v)}
            type="boolean"
            description="Enable or disable momentum signal component"
          />
          <FormField
            label="Window Duration"
            value={config.momentum.window_seconds}
            onChange={(v) => handleNestedUpdate('momentum', 'window_seconds', v)}
            step={60}
            min={60}
            unit="seconds"
            description="Time window for momentum calculation"
            disabled={!config.momentum.enabled}
          />
        </div>
        <div className="mt-3 p-3 bg-gray-50 rounded text-xs text-gray-600">
          {config.momentum.enabled ? (
            <>
              <p className="font-semibold mb-1">Current Momentum Period:</p>
              <p>{Math.floor(config.momentum.window_seconds / 60)} minutes</p>
            </>
          ) : (
            <p className="text-yellow-700">
              Momentum is currently disabled. The algorithm will not use momentum signals.
            </p>
          )}
        </div>
      </div>

      {/* Summary banner */}
      <div className="p-4 bg-green-50 border border-green-200 rounded-lg text-green-800 text-sm">
        <p className="font-semibold mb-2">Active Signal Components:</p>
        <ul className="list-disc list-inside space-y-1">
          <li>Mean Reversion (EMA): Always Active</li>
          <li>RSI: {config.rsi.enabled ? 'Active' : 'Inactive'}</li>
          <li>Momentum: {config.momentum.enabled ? 'Active' : 'Inactive'}</li>
        </ul>
      </div>
    </div>
  );
}
