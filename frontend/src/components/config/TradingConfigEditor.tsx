/**
 * TradingConfigEditor Component
 * Main configuration editor with tabs for different config sections
 */

import { useState, useEffect } from 'react';
import { Card } from '@/components/common/Card';
import { Button } from '@/components/common/Button';
import { Badge } from '@/components/common/Badge';
import { Loading } from '@/components/common/Loading';
import { AlgorithmConfig } from './sections/AlgorithmConfig';
import { StrategyConfig } from './sections/StrategyConfig';
import { ExecutionConfig } from './sections/ExecutionConfig';
import { RiskConfig } from './sections/RiskConfig';
import { SimulationConfig } from './sections/SimulationConfig';
import { CodeViewer } from './CodeViewer';
import { TradingControls } from './TradingControls';

interface Config {
  version: string;
  environment: string;
  algorithm: any;
  strategy: any;
  execution: any;
  risk: any;
  services: any;
  [key: string]: any;
}

type ConfigSection = 'algorithm' | 'strategy' | 'execution' | 'risk' | 'simulation' | 'code' | 'controls';

export function TradingConfigEditor() {
  const [config, setConfig] = useState<Config | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<ConfigSection>('controls');
  const [isDirty, setIsDirty] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);

  // Fetch configuration
  useEffect(() => {
    fetchConfig();
  }, []);

  const fetchConfig = async () => {
    try {
      setIsLoading(true);
      setError(null);

      const response = await fetch('http://localhost:3000/api/config');
      if (!response.ok) {
        throw new Error(`Failed to fetch config: ${response.statusText}`);
      }

      const result = await response.json();
      if (!result.success) {
        throw new Error(result.error || 'Failed to load configuration');
      }

      setConfig(result.data);
      console.info('[TradingConfigEditor] Configuration loaded successfully', result.data);
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Failed to load configuration';
      setError(errorMessage);
      console.error('[TradingConfigEditor] Failed to load config:', err);
    } finally {
      setIsLoading(false);
    }
  };

  const handleSectionUpdate = (section: string, updates: any) => {
    if (!config) return;

    setConfig({
      ...config,
      [section]: {
        ...config[section],
        ...updates,
      },
    });
    setIsDirty(true);
    setSaveSuccess(false);
  };

  const handleSave = async () => {
    if (!config || !isDirty) return;

    try {
      setIsSaving(true);
      setError(null);

      // Get the active section
      const section = activeTab === 'code' ? 'algorithm' : activeTab;
      if (section === 'controls') {
        setError('Cannot save from controls tab');
        return;
      }

      const response = await fetch('http://localhost:3000/api/config', {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          section,
          updates: config[section],
        }),
      });

      if (!response.ok) {
        throw new Error(`Failed to save config: ${response.statusText}`);
      }

      const result = await response.json();
      if (!result.success) {
        throw new Error(result.error || 'Failed to save configuration');
      }

      setIsDirty(false);
      setSaveSuccess(true);
      console.info('[TradingConfigEditor] Configuration saved successfully', result);

      // Auto-hide success message after 3 seconds
      setTimeout(() => setSaveSuccess(false), 3000);

      // Reload config to get latest from server
      await fetchConfig();
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Failed to save configuration';
      setError(errorMessage);
      console.error('[TradingConfigEditor] Failed to save config:', err);
    } finally {
      setIsSaving(false);
    }
  };

  const handleReset = () => {
    fetchConfig();
    setIsDirty(false);
    setSaveSuccess(false);
  };

  if (isLoading) {
    return (
      <Card title="Trading Configuration">
        <Loading />
      </Card>
    );
  }

  if (error && !config) {
    return (
      <Card title="Trading Configuration">
        <div className="text-red-600 dark:text-red-400 text-sm">
          <p className="font-semibold mb-2">Error Loading Configuration</p>
          <p>{error}</p>
          <Button onClick={fetchConfig} variant="secondary" className="mt-4">
            Retry
          </Button>
        </div>
      </Card>
    );
  }

  if (!config) {
    return (
      <Card title="Trading Configuration">
        <div className="text-gray-500 dark:text-gray-400 text-sm">No configuration available</div>
      </Card>
    );
  }

  const tabs: { id: ConfigSection; label: string }[] = [
    { id: 'controls', label: 'Trading Controls' },
    { id: 'simulation', label: 'Simulation' },
    { id: 'algorithm', label: 'Algorithm' },
    { id: 'strategy', label: 'Strategy' },
    { id: 'execution', label: 'Execution' },
    { id: 'risk', label: 'Risk' },
    { id: 'code', label: 'View Code' },
  ];

  return (
    <div className="space-y-4">
      {/* Header with save controls */}
      <Card>
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-xl font-semibold text-gray-900 dark:text-white">Trading Configuration</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
              Version {config.version} • {config.environment}
            </p>
          </div>
          <div className="flex items-center space-x-3">
            {isDirty && (
              <>
                <Badge variant="warning">Unsaved Changes</Badge>
                <Button onClick={handleReset} variant="secondary" size="sm" disabled={isSaving}>
                  Reset
                </Button>
                <Button onClick={handleSave} variant="primary" size="sm" disabled={isSaving}>
                  {isSaving ? 'Saving...' : 'Save Changes'}
                </Button>
              </>
            )}
            {saveSuccess && <Badge variant="success">Saved Successfully</Badge>}
            {!isDirty && !saveSuccess && <Badge variant="default">No Changes</Badge>}
          </div>
        </div>

        {/* Error banner */}
        {error && (
          <div className="mt-4 p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg text-red-700 dark:text-red-400 text-sm">
            <p className="font-semibold">Error:</p>
            <p>{error}</p>
          </div>
        )}
      </Card>

      {/* Tab navigation */}
      <Card>
        <div className="border-b border-gray-200 dark:border-gray-700">
          <nav className="flex space-x-4" aria-label="Config tabs">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                onClick={() => {
                  setActiveTab(tab.id);
                  setError(null);
                }}
                className={`
                  px-4 py-2 text-sm font-medium border-b-2 transition-colors
                  ${
                    activeTab === tab.id
                      ? 'border-blue-500 text-blue-600 dark:text-blue-400'
                      : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 hover:border-gray-300 dark:hover:border-gray-600'
                  }
                `}
              >
                {tab.label}
              </button>
            ))}
          </nav>
        </div>

        {/* Tab content */}
        <div className="mt-6">
          {activeTab === 'controls' && <TradingControls />}

          {activeTab === 'simulation' && <SimulationConfig />}

          {activeTab === 'algorithm' && (
            <AlgorithmConfig
              config={config.algorithm}
              onUpdate={(updates) => handleSectionUpdate('algorithm', updates)}
            />
          )}

          {activeTab === 'strategy' && (
            <StrategyConfig
              config={config.strategy}
              onUpdate={(updates) => handleSectionUpdate('strategy', updates)}
            />
          )}

          {activeTab === 'execution' && (
            <ExecutionConfig
              config={config.execution}
              onUpdate={(updates) => handleSectionUpdate('execution', updates)}
            />
          )}

          {activeTab === 'risk' && (
            <RiskConfig
              config={config.risk}
              onUpdate={(updates) => handleSectionUpdate('risk', updates)}
            />
          )}

          {activeTab === 'code' && <CodeViewer />}
        </div>
      </Card>
    </div>
  );
}
