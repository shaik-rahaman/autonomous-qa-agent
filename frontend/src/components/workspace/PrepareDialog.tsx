import { useEffect, useRef, useState } from 'react';
import { toast } from 'react-hot-toast';
import { Button, INPUT, LINK, Note } from '@/components/ui';
import { navigate } from '@/hooks/useRoute';
import { useTestAgent } from '@/hooks/useTestAgent';
import { TestCase } from '@/hooks/useWorkspace';

const EXAMPLE = '1. Open the login page\n2. Enter the username and password\n3. Click Login\n\nExpected: The dashboard is shown';
const ACTION = /^\s*(?:\d+[.)]|[-*+•])\s+(?!expected\b.*:)\S/gim;

/** Lines that Jira test cases use for steps. What counts in the end is the issue, which the backend reads again. */
export const countSteps = (text: string) => text.match(ACTION)?.length || 0;

/** Lets a person turn an issue without steps into a test case. Nothing is made up, and Jira is not changed from here. */
export const PrepareDialog = ({ testCase, canRun, onClose }: { testCase?: TestCase; canRun: boolean; onClose: () => void }) => {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState('');
  useEffect(() => {
    setDraft('');
    if (testCase && !dialog.current?.open) dialog.current?.showModal();
    if (!testCase) dialog.current?.close();
  }, [testCase]);

  const steps = countSteps(draft);
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(draft);
      toast.success('Copied. Paste it into the description in Jira');
    } catch {
      toast.error('The browser did not allow copying. Select the text and copy it');
    }
  };
  const handleTry = () => {
    useTestAgent.getState().setTestSteps(draft);
    onClose();
    navigate('generation', 'steps');
  };

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="prepare-title" className="w-full max-w-2xl rounded-2xl border border-gray-700 bg-gray-800 p-0 backdrop:bg-black/60">
      {testCase && (
        <div className="flex flex-col gap-4 p-6 text-sm text-gray-200">
          <div className="flex items-start gap-4">
            <div className="min-w-0 flex-1">
              <h2 id="prepare-title" className="text-lg font-semibold text-gray-50">Prepare {testCase.key} for automation</h2>
              <p className="text-gray-300">{testCase.summary}</p>
            </div>
            <button type="button" onClick={onClose} className={LINK}>Close</button>
          </div>
          <Note kind="warning">{testCase.problem || 'It has no test steps'}. A script needs the exact steps, and the app does not make them up.</Note>
          {testCase.description && <section><h3 className="font-medium text-gray-50">Description in Jira</h3><p className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap text-gray-300">{testCase.description}</p></section>}
          <label className="flex flex-col gap-1.5 font-medium text-gray-200">
            Test steps
            <textarea aria-label="Test steps" value={draft} onChange={(e) => setDraft(e.target.value)} rows={7} placeholder={EXAMPLE} className={`${INPUT} font-mono`} />
            <span role="status" className="text-xs font-normal text-gray-400">{steps ? `${steps} ${steps === 1 ? 'step' : 'steps'} found` : 'Write one step per line, starting with a number or a dash. Start results with “Expected:”'}</span>
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <Button onClick={handleCopy} disabled={!steps}>Copy steps</Button>
            {testCase.url && <a href={testCase.url} target="_blank" rel="noreferrer" className={LINK}>Open {testCase.key} in Jira</a>}
            {canRun && <Button kind="secondary" onClick={handleTry} disabled={!steps}>Try them without Jira</Button>}
          </div>
          <p className="text-xs text-gray-400">Add the steps to the description in Jira, then choose “Read Jira again”. The issue can then be selected, traced and published. A script tried without Jira cannot be published.</p>
        </div>
      )}
    </dialog>
  );
};
