import React, { useEffect, useRef } from 'react';
import { AlertTriangle, Loader2, RefreshCw, RotateCcw } from 'lucide-react';
import { RecoveryConfirmStep, StartupPendingAction } from '../lib/sessionStartup';

export interface SessionRecoveryScreenProps {
  confirmStep: RecoveryConfirmStep;
  pendingAction: StartupPendingAction;
  statusMessage: string;
  errorMessage: string;
  onRequestConfirm: () => void;
  onCancelConfirm: () => void;
  onConfirmRecover: () => void;
  onRetryRead: () => void;
}

const FOCUS_RING_CLASS =
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2 dark:focus-visible:ring-indigo-400 dark:focus-visible:ring-offset-slate-900';

export const SessionRecoveryScreen: React.FC<SessionRecoveryScreenProps> = ({
  confirmStep,
  pendingAction,
  statusMessage,
  errorMessage,
  onRequestConfirm,
  onCancelConfirm,
  onConfirmRecover,
  onRetryRead,
}) => {
  const startButtonRef = useRef<HTMLButtonElement>(null);
  const confirmRegionRef = useRef<HTMLElement>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const prevStepRef = useRef<RecoveryConfirmStep>(confirmStep);
  const prevErrorRef = useRef<string>(errorMessage);

  const isBusy = pendingAction !== null;
  const isRetrying = pendingAction === 'load';
  const isRecovering = pendingAction === 'recover';

  useEffect(() => {
    if (prevStepRef.current !== confirmStep) {
      if (confirmStep === 'confirm') {
        confirmRegionRef.current?.focus();
      } else {
        startButtonRef.current?.focus();
      }
      prevStepRef.current = confirmStep;
    }
  }, [confirmStep]);

  useEffect(() => {
    if (errorMessage && errorMessage !== prevErrorRef.current) {
      errorRef.current?.focus();
    }
    prevErrorRef.current = errorMessage;
  }, [errorMessage]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <main
        id="main-content"
        tabIndex={-1}
        aria-labelledby="recovery-heading"
        className="w-full max-w-lg rounded-3xl border border-slate-200 bg-white p-6 shadow-[0_24px_60px_-32px_rgba(0,0,0,0.3)] focus:outline-none dark:border-slate-800 dark:bg-slate-900 sm:p-8"
      >
        <div className="flex items-start gap-3">
          <div className="rounded-2xl bg-amber-50 p-2.5 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300">
            <AlertTriangle className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <h1 id="recovery-heading" className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-white">
              Saved Session Damaged
            </h1>
            <p className="mt-1.5 text-sm text-slate-700 dark:text-slate-300">
              Your saved CareerOS session data is damaged and could not be loaded. Your original session file was preserved and has not been automatically reset.
            </p>
          </div>
        </div>

        <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-700 dark:border-slate-800 dark:bg-slate-950/60 dark:text-slate-300">
          <p className="font-semibold text-slate-900 dark:text-white">What happens if you recover:</p>
          <ul className="mt-2 list-disc space-y-1.5 pl-4">
            <li>Continuing starts a fresh, empty CareerOS session so you can keep working.</li>
            <li>The original damaged session file is quarantined server-side instead of being overwritten in place.</li>
            <li>
              <strong>Render ephemeral storage notice:</strong> Server-side quarantine is subject to Render ephemeral storage and will not survive container restarts, sleeps, or redeploys.
            </li>
          </ul>
        </div>

        <div role="status" aria-live="polite" className="mt-4 min-h-5 text-xs font-medium text-slate-700 dark:text-slate-300">
          {statusMessage}
        </div>

        {errorMessage && (
          <div
            ref={errorRef}
            tabIndex={-1}
            role="alert"
            aria-live="assertive"
            className="mt-3 rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-medium text-red-700 focus:outline-none dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
          >
            {errorMessage}
          </div>
        )}

        {confirmStep === 'prompt' ? (
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              ref={startButtonRef}
              type="button"
              onClick={onRequestConfirm}
              disabled={isBusy}
              className={`inline-flex items-center gap-2 rounded-full bg-amber-700 px-4 py-2 text-sm font-medium text-white hover:bg-amber-800 disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS_RING_CLASS}`}
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Recover Damaged Session
            </button>
            <button
              type="button"
              onClick={onRetryRead}
              disabled={isBusy}
              aria-busy={isRetrying}
              className={`inline-flex items-center gap-2 rounded-full border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 ${FOCUS_RING_CLASS}`}
            >
              {isRetrying ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
              )}
              {isRetrying ? 'Retrying...' : 'Retry Loading Session'}
            </button>
          </div>
        ) : (
          <section
            ref={confirmRegionRef}
            tabIndex={-1}
            role="region"
            aria-labelledby="recovery-confirm-heading"
            aria-describedby="recovery-confirm-description"
            className={`mt-5 rounded-xl border border-red-200 bg-red-50/70 p-4 dark:border-red-900/60 dark:bg-red-950/30 ${FOCUS_RING_CLASS}`}
          >
            <h2 id="recovery-confirm-heading" className="text-sm font-semibold text-red-900 dark:text-red-200">
              Confirm Fresh Session &amp; Server-Side Quarantine
            </h2>
            <p id="recovery-confirm-description" className="mt-1.5 text-xs leading-relaxed text-red-800 dark:text-red-300">
              Are you sure? Continuing starts a fresh empty session and quarantines the damaged session file server-side (subject to Render ephemeral storage). Your damaged session progress will not be restored into the new session.
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={onConfirmRecover}
                disabled={isBusy}
                aria-busy={isRecovering}
                className={`inline-flex items-center gap-2 rounded-full bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-60 ${FOCUS_RING_CLASS}`}
              >
                {isRecovering && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                {isRecovering ? 'Recovering Session...' : 'Confirm Fresh Session'}
              </button>
              <button
                type="button"
                onClick={onCancelConfirm}
                disabled={isBusy}
                className={`rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700 ${FOCUS_RING_CLASS}`}
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={onRetryRead}
                disabled={isBusy}
                aria-busy={isRetrying}
                className={`inline-flex items-center gap-2 rounded-lg px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-60 dark:text-slate-300 dark:hover:bg-slate-800 ${FOCUS_RING_CLASS}`}
              >
                {isRetrying ? 'Retrying...' : 'Retry Loading Session'}
              </button>
            </div>
          </section>
        )}
      </main>
    </div>
  );
};
