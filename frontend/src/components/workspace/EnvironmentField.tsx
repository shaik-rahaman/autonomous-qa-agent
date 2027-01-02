import { Select, Status } from '@/components/ui';
import { Environment } from '@/hooks/useEnvironments';

export const ENVIRONMENT_STATUS: Record<NonNullable<Environment['status']>, { label: string; color: string }> = {
  ready: { label: 'Ready', color: 'text-green-400' },
  incomplete: { label: 'Sign-in data missing', color: 'text-yellow-400' },
  'not-set-up': { label: 'Not set up', color: 'text-gray-400' },
};

/** What is wrong with an environment and which settings fix it. Names only, never a value. */
export function explainEnvironment({ baseUrl, problem, missing = [] }: Environment): string | undefined {
  if (!missing.length) return problem;
  const settings = `${missing.join(', ')} in backend/.env, then restart the backend`;
  if (baseUrl) return `Scripts that sign in cannot run yet. Set ${settings}`;
  // An address that is there but wrong has to be corrected as well
  return missing.some((name) => name.endsWith('_BASE_URL')) ? `Set ${settings}` : `${problem}. Also set ${settings}`;
}

export const EnvironmentSelect = ({ environments, value, onChange }: { environments: Environment[]; value: string; onChange: (name: string) => void }) => (
  <Select label="Environment" value={value} onChange={(e) => onChange(e.target.value)}>
    <option value="">Choose an environment</option>
    {environments.map(({ name, baseUrl }) => <option key={name} value={name} disabled={!baseUrl}>{name}{!baseUrl && ' (not set up)'}</option>)}
  </Select>
);

export const EnvironmentNotes = ({ environments }: { environments: Environment[] }) => {
  const affected = environments.filter((environment) => explainEnvironment(environment));
  if (!affected.length) return null;
  return (
    <ul className="mt-4 flex flex-col gap-1.5 text-xs text-gray-400">
      {affected.map((environment) => (
        <li key={environment.name} className="break-words"><span className="mr-2 font-medium text-gray-200">{environment.name}</span><Status {...ENVIRONMENT_STATUS[environment.status || 'not-set-up']} /> <span className="ml-2">{explainEnvironment(environment)}</span></li>
      ))}
    </ul>
  );
};
