import { useEffect, useState } from 'react';
import { toast } from 'react-hot-toast';
import { ExecutionPanel } from '@/components/ExecutionPanel';
import { JiraIntegration } from '@/components/JiraIntegration';
import { LogsViewer } from '@/components/LogsViewer';
import { ScriptEditor } from '@/components/ScriptEditor';
import { TestCaseInput } from '@/components/TestCaseInput';
import { TestStatusSummary } from '@/components/TestStatusSummary';
import { Card, LINK, Note } from '@/components/ui';
import { useEnvironments } from '@/hooks/useEnvironments';
import { useReviews } from '@/hooks/useReviews';
import { useTestAgent } from '@/hooks/useTestAgent';
import { apiService } from '@/utils/api-client';
import { describeHealedPass } from '@/utils/outcome';

/** Generates and runs one script from steps written by hand. It does not belong to a Jira test case, so it cannot be published. */
export const PlainSteps = () => {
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

      setScript(response.code, response.fileName, response.version, response.gherkin);

      appendLog(`[SUCCESS] Test script generated: ${response.fileName} (v${response.version})`);
      if (response.gherkin) {
        appendLog(`[INFO] Gherkin BDD format created (${response.gherkin.length} chars)`);
      } else {
        appendLog(`[WARNING] Gherkin format not generated`);
      }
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
        appendLog('[HEALING] The healed script is awaiting review under Self-Healing');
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
    <>
      <Note>Use this for a quick script without a Jira test case. It is not linked to Jira and cannot be published to GitHub.</Note>
      {error && <Note kind="error">{error}</Note>}
      {/* These older parts only have dark colours */}
      <div data-theme="dark" className="grid items-start gap-6 rounded-xl bg-gray-900 p-4 text-gray-200 xl:grid-cols-[24rem_1fr]">
        <div className="flex flex-col gap-6">
          <Card title="Steps from a Jira issue"><JiraIntegration /></Card>
          <Card title="Steps and start page"><TestCaseInput onGenerate={handleGenerateTest} isLoading={isLoading} /></Card>
          <Card title="Run"><ExecutionPanel onExecute={handleExecuteTest} onRetry={handleRetryTest} isLoading={isLoading} /></Card>
        </div>
        <div className="flex min-w-0 flex-col gap-6">
          <Card title="Files" flush><div className="h-[30rem]"><ScriptEditor isLoading={isLoading} /></div></Card>
          <Card title="Log" flush action={reportUrl ? <a href={reportUrl} target="_blank" rel="noreferrer" className={LINK}>Open report</a> : undefined}>
            <TestStatusSummary isLoading={isLoading} />
            <div className="h-80"><LogsViewer isLoading={isLoading} /></div>
          </Card>
        </div>
      </div>
    </>
  );
};
