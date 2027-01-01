import { useState, useEffect } from 'react';
import { Toaster, toast } from 'react-hot-toast';
import { useEnvironments } from '@/hooks/useEnvironments';
import { Permission, useCan, useSession } from '@/hooks/useSession';
import { useReviews } from '@/hooks/useReviews';
import { useTestAgent } from '@/hooks/useTestAgent';
import { apiService } from '@/utils/api-client';
import { describeHealedPass } from '@/utils/outcome';
import { MCPStatusIndicator } from '@/components/MCPStatusIndicator';
import { JiraConnectionStatus } from '@/components/JiraConnectionStatus';
import { TestCaseInput } from '@/components/TestCaseInput';
import { ScriptEditor } from '@/components/ScriptEditor';
import { ExecutionPanel } from '@/components/ExecutionPanel';
import { LogsViewer } from '@/components/LogsViewer';
import { JiraIntegration } from '@/components/JiraIntegration';
import { TestStatusSummary } from '@/components/TestStatusSummary';
import { TestReportHeader } from '@/components/TestReportHeader';
import { ExecuteScriptPanel } from '@/components/ExecuteScriptPanel';
import { SelfHealingLab } from '@/components/SelfHealingLab';
import { AccountMenu } from '@/components/account/AccountMenu';
import { AdministrationPanel } from '@/components/account/AdministrationPanel';
import { TestCaseSelector } from '@/components/workspace/TestCaseSelector';

type TabType = 'logs' | 'report';
type FeatureType = 'jira' | 'execute-script' | 'healing-lab' | 'administration';

const FEATURES: { feature: FeatureType; label: string; permission: Permission }[] = [
  { feature: 'jira', label: '🔗 Jira Integration', permission: 'view' },
  { feature: 'execute-script', label: '▶️ Execute Script', permission: 'run-pasted-scripts' },
  { feature: 'healing-lab', label: '🧪 Healing Lab', permission: 'run-pasted-scripts' },
  { feature: 'administration', label: 'Administration', permission: 'administer' },
];

export default function App() {
  const permissions = useSession((state) => state.user?.permissions) || [];
  const canRun = useCan('run-tests');
  const [activeTab, setActiveTab] = useState<TabType>('logs');
  const [activeFeature, setActiveFeature] = useState<FeatureType>('jira');
  const [pollInterval, setPollInterval] = useState<ReturnType<typeof setInterval> | null>(null);

  const {
    testSteps,
    testUrl,
    script,
    isLoading,
    setIsLoading,
    error,
    setError,
    setScript,
    setExecutionStatus,
    setExecutionId,
    appendLog,
    setExecutionResults,
    executionId,
    clearLogs,
    reportUrl,
    setReportUrl,
    setHealed,
    setReview,
    setReused,
    setRetryCount,
    setHealedSteps,
    setHealingDetails,
    setTimeline,
  } = useTestAgent();

  // Cleanup poll interval on unmount
  useEffect(() => {
    return () => {
      if (pollInterval) clearInterval(pollInterval);
    };
  }, [pollInterval]);

  const handleGenerateTest = async () => {
    if (!testSteps.trim() || !testUrl.trim()) {
      toast.error('Please enter test steps and URL');
      return;
    }

    setIsLoading(true);
    setError(null);
    clearLogs();

    try {
      appendLog('[INFO] Generating test script with Gherkin BDD...');
      const response = await apiService.generateTest({
        testSteps,
        url: testUrl,
      });

      // Debug logging for API response
      console.log('🔍 API Response Full:', response);
      console.log('🔍 API Response Debug:', {
        hasGherkin: !!response.gherkin,
        gherkinLength: response.gherkin?.length || 0,
        hasScript: !!response.code,
        scriptLength: response.code?.length || 0,
        fileName: response.fileName,
        version: response.version,
      });

      setScript(response.code, response.fileName, response.version, response.gherkin);
      
      console.log('🔍 After setScript, state should have gherkin:', {
        gherkin: response.gherkin?.substring(0, 50) || 'EMPTY',
      });

      appendLog(`[SUCCESS] Test script generated: ${response.fileName} (v${response.version})`);
      if (response.gherkin) {
        appendLog(`[INFO] Gherkin BDD format created (${response.gherkin.length} chars)`);
      } else {
        appendLog(`[WARNING] Gherkin format not generated`);
      }
      setActiveTab('logs');
      toast.success('Test script generated with Gherkin!');
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : 'Failed to generate test';
      setError(errorMsg);
      appendLog(`[ERROR] ${errorMsg}`);
      toast.error(errorMsg);
    } finally {
      setIsLoading(false);
    }
  };

  const pollExecutionResult = (id: string) => {
    let pollCount = 0;
    const maxPolls = 120; // 2 minutes max
    let isCompleted = false;

    const poll = async () => {
      // Stop polling if test has already completed
      if (isCompleted) return;

      try {
        pollCount++;
        const result = await apiService.getExecutionResult(id);

        appendLog(`[POLL] Status: ${result.status}`);

        if (result.status === 'passed' || result.status === 'failed' || result.status === 'error') {
          isCompleted = true;
          setExecutionStatus(result.status);
          setExecutionResults(result.results);
          
          // Set healing information
          if (result.healed !== undefined) {
            setHealed(result.healed);
            appendLog(`[HEALING] Self-healing ${result.healed ? 'APPLIED' : 'NOT APPLIED'}`);
          }
          
          if (result.reused !== undefined) {
            setReused(result.reused);
            if (result.reused) {
              appendLog(`[REUSE] Previously healed selector was reused`);
            }
          }
          
          if (result.retryCount !== undefined) {
            setRetryCount(result.retryCount);
            appendLog(`[RETRIES] Retry count: ${result.retryCount}`);
          }
          
          if (result.healedSteps && result.healedSteps.length > 0) {
            setHealedSteps(result.healedSteps);
            appendLog(`[HEALING] ${result.healedSteps.length} steps were healed`);
          }
          
          if (result.healingDetails) {
            setHealingDetails(result.healingDetails);
            appendLog(`[HEALING] Healed with selector: ${result.healingDetails.newSelector}`);
          }
          
          if (result.timeline && result.timeline.length > 0) {
            setTimeline(result.timeline);
            appendLog(`[INFO] Timeline with ${result.timeline.length} events captured`);
          }
          
          setReview(result.outcome, result.reviewId);
          const healedPass = describeHealedPass(result);
          appendLog(`[COMPLETE] Test ${healedPass?.label || result.status} - Duration: ${result.duration}ms`);

          // Set report URL if provided by backend
          if (result.reportUrl) {
            setReportUrl(result.reportUrl);
            appendLog(`[INFO] Report available at: ${result.reportUrl}`);
          }

          // Stop polling and clear interval
          if (pollInterval) clearInterval(pollInterval);
          setPollInterval(null);

          // Auto-switch to report tab when test completes
          setActiveTab('report');

          if (result.status === 'passed') {
            toast.success(healedPass?.label || 'Test passed!');
          } else {
            toast.error(`Test failed: ${result.errors.join(', ')}`);
            appendLog(`[ERRORS] ${result.errors.join('\n')}`);
          }

          setIsLoading(false);
        } else if (pollCount > maxPolls) {
          isCompleted = true;
          setExecutionStatus('error');
          appendLog('[ERROR] Execution timeout (exceeded 2 minutes)');
          if (pollInterval) clearInterval(pollInterval);
          setPollInterval(null);
          setIsLoading(false);
          toast.error('Test execution timeout');
        }
      } catch (err) {
        const errorMsg = err instanceof Error ? err.message : 'Failed to fetch result';
        appendLog(`[ERROR] ${errorMsg}`);
      }
    };

    // Initial poll
    poll();

    // Set interval for subsequent polls - increased from 1000ms to 2000ms to reduce server load
    const interval = setInterval(poll, 2000);
    setPollInterval(interval);
  };

  const handleExecuteTest = async () => {
    if (!script) {
      toast.error('Please generate a test script first');
      return;
    }

    // Use the actual generated file name from the test agent state
    const { scriptFileName } = useTestAgent.getState();
    
    if (!scriptFileName) {
      toast.error('Test file name not found. Please regenerate the test.');
      return;
    }

    setIsLoading(true);
    setError(null);
    clearLogs();
    setExecutionStatus('running');
    
    // Reset healing information
    setHealed(false);
    setReview();
    setReused(false);
    setRetryCount(0);
    setHealedSteps([]);
    setHealingDetails(null);
    setTimeline([]);
    
    setActiveTab('logs');

    try {
      appendLog('[INFO] Executing test...');
      const response = await apiService.executeTest({
        fileName: scriptFileName, // Use actual generated file name
        url: testUrl.trim() || undefined,
        environment: useEnvironments.getState().selected || undefined,
      });

      setExecutionId(response.id);
      appendLog(`[INFO] Execution ID: ${response.id}`);
      appendLog(`[INFO] Test File: ${scriptFileName}`);
      if (response.reviewId) {
        appendLog('[HEALING] The healed script is awaiting review under Select Test Cases');
        void useReviews.getState().load();
      }

      // Start polling for results
      pollExecutionResult(response.id);
    } catch (err) {
      const errorMsg = err instanceof Error ? err.message : 'Failed to execute test';
      setError(errorMsg);
      setExecutionStatus('error');
      appendLog(`[ERROR] ${errorMsg}`);
      toast.error(errorMsg);
      setIsLoading(false);
    }
  };

  const handleRetryTest = async () => {
    if (!executionId) {
      toast.error('No previous execution found');
      return;
    }
    await handleExecuteTest();
  };

  return (
    <div className="w-screen h-screen flex flex-col bg-gray-900 text-gray-200 overflow-hidden">
      <Toaster position="top-right" />

      {/* Enhanced Top Header */}
      <header className="bg-gray-800 border-b border-gray-700 px-7 py-5 flex items-center justify-between gap-4 flex-shrink-0 shadow-lg">
        <div className="flex items-center gap-4">
          {/* Logo and Title */}
          <div className="flex items-center gap-4">
            <div className="w-10 h-10 bg-gradient-to-br from-blue-600 to-blue-700 rounded-xl flex items-center justify-center font-bold text-white shadow-lg">
              <span className="text-lg">⚡</span>
            </div>
            <div className="flex flex-col">
              <h1 className="text-xl font-bold text-white tracking-tight">Autonomous QA Agent</h1>
              <p className="text-xs text-gray-400 font-medium">Enterprise Test Orchestration Platform</p>
            </div>
          </div>
        </div>

        {/* Feature Selector Menu */}
        <div className="flex items-center gap-3">
          {FEATURES.filter(({ permission }) => permissions.includes(permission)).map(({ feature, label }) => (
            <button
              key={feature}
              onClick={() => {
                setActiveFeature(feature);
                setActiveTab('logs');
              }}
              className={`px-4 py-2 rounded-lg font-bold text-sm transition-all duration-200 ${
                activeFeature === feature
                  ? 'bg-blue-600 text-white shadow-lg'
                  : 'bg-gray-700 text-gray-300 hover:bg-gray-600'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Status Indicators */}
        <div className="flex items-center gap-3">
          <JiraConnectionStatus />
          <MCPStatusIndicator />
          <AccountMenu />
        </div>
      </header>

      {/* Main Content Area - 3-Column Layout */}
      <div className="flex-1 flex overflow-hidden gap-4 p-6" style={{ backgroundColor: '#111827' }}>
        {/* LEFT COLUMN: Feature-Specific Controls */}
        <div className={`w-96 flex flex-col gap-5 overflow-y-auto pr-3 scrollbar-thin scrollbar-thumb-gray-700 scrollbar-track-transparent ${activeTab === 'report' || activeFeature === 'administration' ? 'hidden' : ''}`}>
          {/* Show Jira Integration controls only for Jira feature */}
          {activeFeature === 'jira' && (
            <>
              {/* Test Case Selection Card */}
              <div className="bg-gray-800 rounded-2xl shadow-md border border-gray-700 p-5 flex-shrink-0">
                <h2 className="text-base font-bold text-white">Select Test Cases</h2>
                <p className="text-xs text-gray-400 font-medium mt-0.5 mb-4">Choose from your Jira projects</p>
                <TestCaseSelector />
              </div>

              {canRun && <>
              {/* Jira Integration Card */}
              <div className="bg-gradient-to-br from-purple-900/40 to-purple-800/20 rounded-2xl shadow-md border-2 border-purple-500/40 p-5 flex-shrink-0 min-h-0">
                <div className="flex items-start gap-3 mb-4">
                  <div className="w-6 h-6 rounded-lg bg-purple-600/30 flex items-center justify-center text-purple-300 text-lg font-bold flex-shrink-0">🔗</div>
                  <div className="flex-1 min-w-0">
                    <h2 className="text-base font-bold text-white tracking-wide break-words">Jira Integration</h2>
                    <p className="text-xs text-purple-300/60 font-medium mt-0.5 break-words">Fetch & transform issues</p>
                  </div>
                </div>
                <div className="border-t border-purple-500/30 pt-4 overflow-hidden">
                  <JiraIntegration />
                </div>
              </div>

              {/* Test Input Card */}
              <div className="bg-gray-800 rounded-2xl shadow-md border border-gray-700 p-5 flex-shrink-0">
                <div className="flex items-center gap-2 mb-5">
                  <div className="w-5 h-5 rounded-lg bg-blue-600/20 flex items-center justify-center text-blue-400">📝</div>
                  <div className="flex-1 min-w-0">
                    <h2 className="text-base font-bold text-white break-words">Test Input</h2>
                    <p className="text-xs text-gray-400 font-medium mt-0.5 break-words">Define test steps & URL</p>
                  </div>
                </div>
                <TestCaseInput onGenerate={handleGenerateTest} isLoading={isLoading} />
              </div>

              {/* Execution Control Card */}
              <div className="bg-gradient-to-br from-green-900/40 to-green-800/20 rounded-2xl shadow-md border-2 border-green-500/40 p-5 flex-shrink-0">
                <div className="flex items-center gap-2 mb-4">
                  <div className="w-6 h-6 rounded-lg bg-green-600/30 flex items-center justify-center text-green-300 text-lg flex-shrink-0">▶️</div>
                  <div className="flex-1 min-w-0">
                    <h2 className="text-base font-bold text-white break-words">Execute Test</h2>
                    <p className="text-xs text-green-300/60 font-medium mt-0.5 break-words">Run & monitor execution</p>
                  </div>
                </div>
                <div className="border-t border-green-500/30 pt-4">
                  <ExecutionPanel
                    onExecute={handleExecuteTest}
                    onRetry={handleRetryTest}
                    isLoading={isLoading}
                  />
                </div>
              </div>
              </>}
            </>
          )}

          {/* Show Execute Script panel for execute-script feature */}
          {activeFeature === 'execute-script' && (
            <div className="bg-gray-800 rounded-2xl shadow-md border border-gray-700 p-5 flex-shrink-0">
              <div className="flex items-center gap-2 mb-5">
                <div className="w-5 h-5 rounded-lg bg-green-600/20 flex items-center justify-center text-green-400">▶️</div>
                <h2 className="text-base font-bold text-white">Execute Existing Script</h2>
              </div>
              {/* Mini info message */}
              <p className="text-xs text-gray-400 mb-4">Paste any Playwright script and execute it with self-healing support</p>
            </div>
          )}

          {/* Show Healing Lab info for healing-lab feature */}
          {activeFeature === 'healing-lab' && (
            <div className="bg-gray-800 rounded-2xl shadow-md border border-gray-700 p-5 flex-shrink-0">
              <div className="flex items-center gap-2 mb-5">
                <div className="w-5 h-5 rounded-lg bg-purple-600/20 flex items-center justify-center text-purple-400">🧪</div>
                <h2 className="text-base font-bold text-white">Self-Healing Lab</h2>
              </div>
              <p className="text-xs text-gray-400 mb-4">Test and debug self-healing capabilities by injecting intentional failures</p>
              <div className="space-y-2 text-xs text-gray-500">
                <p>✓ Strict Mode violations</p>
                <p>✓ Element Not Found errors</p>
                <p>✓ Timeout issues</p>
              </div>
            </div>
          )}
        </div>

        {/* CENTER COLUMN: Feature-Specific Content Panel */}
        <div className={`flex-1 flex flex-col gap-6 min-w-0 ${activeTab === 'report' ? 'hidden' : ''}`}>
          {/* Jira Feature: Show Script Editor */}
          {activeFeature === 'jira' && (
            <div className="bg-gray-800 rounded-2xl shadow-md border border-gray-700 overflow-hidden flex flex-col flex-1 min-h-0">
              <div className="bg-gray-900/80 border-b border-gray-700 px-6 py-3 flex-shrink-0">
                <h2 className="text-sm font-bold text-white">Code</h2>
              </div>
              <ScriptEditor isLoading={isLoading} />
            </div>
          )}

          {/* Execute Script Feature: Show Execute Script Panel */}
          {activeFeature === 'execute-script' && (
            <div className="bg-gray-800 rounded-2xl shadow-md border border-gray-700 overflow-hidden flex flex-col flex-1 min-h-0 p-6">
              <ExecuteScriptPanel />
            </div>
          )}

          {activeFeature === 'administration' && <AdministrationPanel />}

          {/* Healing Lab Feature: Show Healing Lab Panel */}
          {activeFeature === 'healing-lab' && (
            <div className="bg-gray-800 rounded-2xl shadow-md border border-gray-700 overflow-hidden flex flex-col flex-1 min-h-0 p-6">
              <SelfHealingLab />
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: Results & Status - Show for Jira feature */}
        {activeFeature === 'jira' && (
          <div className="w-96 flex-shrink-0 flex flex-col gap-4 overflow-y-auto scrollbar-thin scrollbar-thumb-gray-700 scrollbar-track-transparent pl-3 max-w-96 min-w-96">
            {/* Tabs Navigation */}
            <div className="bg-gray-800 rounded-2xl shadow-md border border-gray-700 overflow-hidden flex-shrink-0 w-96">
              <div className="flex gap-2 p-2 bg-gray-900/50">
                {(['logs', 'report'] as const).map((tab) => (
                  <button
                    key={tab}
                    onClick={() => setActiveTab(tab as TabType)}
                    className={`flex-1 px-3 py-2.5 text-sm font-bold rounded-lg transition-all duration-200 whitespace-nowrap text-center ${
                      activeTab === tab
                        ? 'bg-blue-600 text-white shadow-lg'
                        : 'bg-transparent text-gray-400 hover:text-gray-300 hover:bg-gray-800'
                    }`}
                    title={`View ${tab}`}
                  >
                    {activeTab === tab && <span className="mr-1">●</span>}
                    {tab === 'logs' && '📋 Logs'}
                    {tab === 'report' && '📊 Report'}
                  </button>
                ))}
              </div>
            </div>

            {/* Content Display */}
            <div className="bg-gray-800 rounded-2xl shadow-md border border-gray-700 overflow-hidden flex flex-col flex-1 min-h-0 w-full">
              <div className="flex flex-col flex-1 min-h-0 overflow-y-auto w-full">
                {activeTab === 'logs' && <LogsViewer isLoading={isLoading} />}
                {activeTab === 'report' && (
                  <div className="flex flex-col w-full h-full overflow-hidden">
                    <TestStatusSummary isLoading={isLoading} />
                    <TestReportHeader
                      isLoading={isLoading}
                      onFullscreen={() => (reportUrl ? window.open(reportUrl, '_blank') : toast.error('No report available yet'))}
                    />
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Error Bar */}
      {error && (
        <div className="bg-red-900/30 border-t border-red-700 px-7 py-3 text-red-300 text-sm font-medium backdrop-blur-sm">
          <div className="flex items-center gap-2">
            <span>⚠️</span>
            {error}
          </div>
        </div>
      )}
    </div>
  );
}
