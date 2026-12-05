import React, { useState } from 'react';
import { Trash2 } from 'lucide-react';
import { StudentMemory } from '../shared/types';
import { resetMemory } from '../lib/api';

interface Props {
  memory: StudentMemory;
  onUpdate: (m: StudentMemory) => void;
}

export const SettingsPage: React.FC<Props> = ({ memory, onUpdate }) => {
  const [confirming, setConfirming] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [error, setError] = useState('');

  const handleReset = async () => {
    if (resetting) return;
    setResetting(true);
    setError('');
    try {
      const fresh = await resetMemory(memory.generation);
      onUpdate(fresh);
      setConfirming(false);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Failed to reset CareerOS data. Your acknowledged state was preserved.'
      );
    } finally {
      setResetting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold leading-tight tracking-tight text-slate-900 dark:text-white sm:text-3xl">Settings & Privacy</h1>
        <p className="mt-1.5 max-w-2xl text-[15px] leading-relaxed text-slate-600 dark:text-slate-400">
          Manage your isolated guest session and CareerOS memory.
        </p>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="text-sm font-semibold text-slate-900 dark:text-white">Session ID</div>
        <p className="mt-1 font-mono text-xs text-slate-500 dark:text-slate-400">{memory.sessionId}</p>
        <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
          Persistence: Server-side isolated session store (.data/sessions) synced with your browser session. No login required.
        </p>

        <div className="mt-5 border-t border-slate-100 pt-4 dark:border-slate-800">
          {!confirming ? (
            <button
              type="button"
              onClick={() => {
                setError('');
                setConfirming(true);
              }}
              className="inline-flex items-center gap-2 rounded-full border border-red-300 px-4 py-2 text-sm font-medium text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:text-red-400 dark:hover:bg-red-950/30"
            >
              <Trash2 className="h-4 w-4" /> Reset All CareerOS Data
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleReset}
                disabled={resetting}
                className="rounded-full bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-60"
              >
                {resetting ? 'Resetting...' : 'Confirm Delete & Reset'}
              </button>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                disabled={resetting}
                className="rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100 disabled:opacity-60 dark:text-slate-400 dark:hover:bg-slate-800"
              >
                Cancel
              </button>
            </div>
          )}

          {error && (
            <p role="alert" aria-live="assertive" className="mt-3 text-xs font-medium text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
