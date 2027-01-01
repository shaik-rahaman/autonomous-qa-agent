import { useEffect } from 'react';
import { useEnvironments } from '@/hooks/useEnvironments';

interface EnvironmentSelectProps {
  onChange: (name: string) => void;
}

export const EnvironmentSelect = ({ onChange }: EnvironmentSelectProps) => {
  const { environments, selected, error, load } = useEnvironments();
  useEffect(() => void load(), [load]);

  const unavailable = environments.filter((environment) => !environment.baseUrl);
  const baseUrl = environments.find(({ name }) => name === selected)?.baseUrl;

  return (
    <div className="flex flex-col gap-1.5">
      <label className="flex flex-col gap-1.5 text-sm font-bold text-white">
        Environment
        <select
          value={selected}
          onChange={(e) => onChange(e.target.value)}
          className="w-full px-3 py-2.5 bg-gray-900 border border-gray-700 rounded-xl text-sm font-normal text-gray-200 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/40"
        >
          <option value="">Choose an environment</option>
          {environments.map((environment) => (
            <option key={environment.name} value={environment.name} disabled={!environment.baseUrl}>
              {environment.name}
              {!environment.baseUrl && ' (not set up)'}
            </option>
          ))}
        </select>
      </label>
      {baseUrl && <p className="text-xs text-gray-400 break-words">{baseUrl}</p>}
      {unavailable.map(({ name, problem }) => (
        <p key={name} className="text-xs text-yellow-400 break-words">{problem}</p>
      ))}
      {error && (
        <p role="alert" className="text-sm text-red-300 break-words">
          {error}{' '}
          <button onClick={() => void load()} className="font-bold underline">Try again</button>
        </p>
      )}
    </div>
  );
};
