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

  const handleReset = async () => {
    const fresh = await resetMemory();
    onUpdate(fresh);
    setConfirming(false);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Settings & Privacy</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Manage your isolated guest session and CareerOS memory.
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div className="text-sm font-semibold text-slate-900 dark:text-white">Session ID</div>
        <p className="mt-1 font-mono text-xs text-slate-500">{memory.sessionId}</p>
        <p className="mt-2 text-xs text-slate-500">
          Persistence: Server-side isolated session store (.data/sessions) synced with your browser session. No login required.
        </p>

        <div className="mt-5 border-t border-slate-100 pt-4 dark:border-slate-800">
          {!confirming ? (
            <button
              onClick={() => setConfirming(true)}
              className="inline-flex items-center gap-2 rounded-lg border border-red-300 px-4 py-2 text-sm font-medium text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:hover:bg-red-950/30"
            >
              <Trash2 className="h-4 w-4" /> Reset All CareerOS Data
            </button>
          ) : (
            <div className="flex items-center gap-3">
              <button
                onClick={handleReset}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700"
              >
                Confirm Delete & Reset
              </button>
              <button
                onClick={() => setConfirming(false)}
                className="rounded-lg px-3 py-2 text-sm text-slate-600 hover:bg-slate-100 dark:text-slate-400"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
