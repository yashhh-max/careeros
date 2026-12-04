import { StudentMemory } from '../shared/types';
import {
  acceptAcknowledgedMemory,
  getErrorMessage,
  getMemory,
  isApiError,
  isCorruptedSessionError,
  recoverMemory,
} from './api';

export type StartupPhase = 'loading' | 'ready' | 'corrupted' | 'unavailable';
export type RecoveryConfirmStep = 'prompt' | 'confirm';
export type StartupPendingAction = 'load' | 'recover' | null;

export interface StartupState {
  phase: StartupPhase;
  memory: StudentMemory | null;
  pendingAction: StartupPendingAction;
  confirmStep: RecoveryConfirmStep;
  statusMessage: string;
  errorMessage: string;
  stateGeneration: number;
}

export const INITIAL_STARTUP_STATE: StartupState = {
  phase: 'loading',
  memory: null,
  pendingAction: null,
  confirmStep: 'prompt',
  statusMessage: '',
  errorMessage: '',
  stateGeneration: 0,
};

export type StartupAction =
  | { type: 'LOAD_START' }
  | { type: 'LOAD_SUCCESS'; memory: StudentMemory }
  | { type: 'LOAD_CORRUPTED'; statusMessage?: string }
  | { type: 'LOAD_UNAVAILABLE'; errorMessage: string }
  | { type: 'ENTER_RECOVERY_CONFIRM' }
  | { type: 'CANCEL_RECOVERY_CONFIRM' }
  | { type: 'RECOVER_START' }
  | { type: 'RECOVER_SUCCESS'; memory: StudentMemory; quarantined: boolean }
  | { type: 'RECOVER_FAILURE'; errorMessage: string }
  | { type: 'MEMORY_UPDATED'; memory: StudentMemory };

/**
 * Maps session load failures to safe, non-leaking student-facing messages.
 */
export function formatSessionLoadError(err: unknown): string {
  if (isApiError(err)) {
    if (err.code === 'MEMORY_STORAGE_READ_ERROR') {
      return 'Session storage could not be read and was not overwritten. Please check storage availability or try again later.';
    }
    if (err.code === 'SERVICE_UNAVAILABLE') {
      return 'CareerOS service is temporarily unavailable. Please try again in a moment.';
    }
    if (err.code === 'RATE_LIMITED') {
      return err.retryAfterSeconds
        ? `Too many requests. Please wait ${err.retryAfterSeconds} seconds and try again.`
        : 'Too many requests. Please wait a moment and try again.';
    }
    if (err.code === 'CONNECTION_ERROR') {
      return 'Unable to reach CareerOS server. Check your connection and try again.';
    }
  }
  return getErrorMessage(err, 'Failed to load CareerOS session. Please try again.');
}

/**
 * Maps POST /api/memory/recover failures (409, 429, 503, network, etc.) to safe
 * messages without leaking raw server paths, session IDs, or stack traces.
 */
export function formatSessionRecoveryError(err: unknown): string {
  if (isApiError(err)) {
    if (err.code === 'SESSION_NOT_CORRUPTED' || err.code === 'REVISION_CONFLICT' || err.status === 409) {
      return 'Your saved session is readable now or was updated elsewhere. Retry loading your session to continue.';
    }
    if (err.code === 'RATE_LIMITED' || err.status === 429) {
      return err.retryAfterSeconds
        ? `Too many recovery attempts. Please wait ${err.retryAfterSeconds} seconds before trying again.`
        : 'Too many recovery attempts. Please wait a moment before trying again.';
    }
    if (err.code === 'MEMORY_STORAGE_READ_ERROR' || err.code === 'SERVICE_UNAVAILABLE' || err.status === 503 || err.status === 502 || err.status === 504) {
      return 'Session storage is temporarily unavailable, so recovery could not finish. Your saved session was preserved. Please try again shortly.';
    }
    if (err.code === 'MEMORY_STORAGE_CORRUPTED') {
      return 'Session recovery could not be completed right now. Please try again or retry loading your session.';
    }
    if (err.code === 'CONNECTION_ERROR') {
      return 'Unable to reach CareerOS server. Check your connection and try again.';
    }
    if (err.status === 401 || err.status === 403) {
      return 'Your browser session could not be verified. Retry loading your session to continue.';
    }
  }
  return 'Session recovery could not be completed right now. Please try again or retry loading your session.';
}

export function startupReducer(state: StartupState, action: StartupAction): StartupState {
  switch (action.type) {
    case 'LOAD_START':
      return {
        ...state,
        pendingAction: 'load',
        errorMessage: '',
        statusMessage: state.phase === 'loading' ? '' : 'Checking saved session...',
      };
    case 'LOAD_SUCCESS': {
      const sessionChanged = state.memory !== null && state.memory.sessionId !== action.memory.sessionId;
      return {
        phase: 'ready',
        memory: action.memory,
        pendingAction: null,
        confirmStep: 'prompt',
        statusMessage: '',
        errorMessage: '',
        stateGeneration: sessionChanged ? state.stateGeneration + 1 : state.stateGeneration,
      };
    }
    case 'LOAD_CORRUPTED':
      return {
        phase: 'corrupted',
        memory: null,
        pendingAction: null,
        confirmStep: 'prompt',
        statusMessage: action.statusMessage ?? '',
        errorMessage: '',
        stateGeneration: state.memory !== null ? state.stateGeneration + 1 : state.stateGeneration,
      };
    case 'LOAD_UNAVAILABLE':
      return {
        phase: 'unavailable',
        memory: null,
        pendingAction: null,
        confirmStep: 'prompt',
        statusMessage: '',
        errorMessage: action.errorMessage,
        stateGeneration: state.memory !== null ? state.stateGeneration + 1 : state.stateGeneration,
      };
    case 'ENTER_RECOVERY_CONFIRM':
      if (state.phase !== 'corrupted' || state.pendingAction !== null) {
        return state;
      }
      return {
        ...state,
        confirmStep: 'confirm',
        errorMessage: '',
        statusMessage: 'Please confirm that you want to quarantine the damaged session and start fresh.',
      };
    case 'CANCEL_RECOVERY_CONFIRM':
      if (state.phase !== 'corrupted' || state.pendingAction !== null) {
        return state;
      }
      return {
        ...state,
        confirmStep: 'prompt',
        errorMessage: '',
        statusMessage: 'Recovery confirmation cancelled. Your damaged session remains untouched.',
      };
    case 'RECOVER_START':
      if (state.phase !== 'corrupted' || state.confirmStep !== 'confirm' || state.pendingAction !== null) {
        return state;
      }
      return {
        ...state,
        pendingAction: 'recover',
        errorMessage: '',
        statusMessage: 'Quarantining damaged session and starting a fresh session...',
      };
    case 'RECOVER_SUCCESS':
      return {
        phase: 'ready',
        memory: action.memory,
        pendingAction: null,
        confirmStep: 'prompt',
        statusMessage: action.quarantined
          ? 'Damaged session quarantined. Fresh session is ready.'
          : 'Fresh session is ready.',
        errorMessage: '',
        stateGeneration: state.stateGeneration + 1,
      };
    case 'RECOVER_FAILURE':
      return {
        ...state,
        phase: 'corrupted',
        memory: null,
        pendingAction: null,
        statusMessage: '',
        errorMessage: action.errorMessage,
      };
    case 'MEMORY_UPDATED': {
      if (state.phase !== 'ready') {
        return state;
      }
      const sessionChanged = state.memory !== null && state.memory.sessionId !== action.memory.sessionId;
      return {
        ...state,
        memory: action.memory,
        stateGeneration: sessionChanged ? state.stateGeneration + 1 : state.stateGeneration,
      };
    }
    default:
      return state;
  }
}

export interface StartupController {
  loadSession: () => Promise<StudentMemory | null>;
  requestConfirm: () => void;
  cancelConfirm: () => void;
  confirmRecover: () => Promise<StudentMemory | null>;
  cancelPending: () => void;
}

export interface StartupControllerDeps {
  getState: () => StartupState;
  dispatch: (action: StartupAction) => void;
  onRecovered?: (memory: StudentMemory) => void;
}

/**
 * Coordinates startup session reads and user-confirmed recovery with
 * synchronous duplicate-submission prevention and monotonic request ordering.
 */
export function createStartupController({
  getState,
  dispatch,
  onRecovered,
}: StartupControllerDeps): StartupController {
  let inFlightAction: StartupPendingAction = null;
  let requestSeq = 0;

  return {
    async loadSession() {
      if (inFlightAction !== null) {
        return null;
      }
      const wasCorrupted = getState().phase === 'corrupted';
      inFlightAction = 'load';
      const seq = ++requestSeq;
      dispatch({ type: 'LOAD_START' });

      try {
        const loaded = await getMemory();
        if (seq !== requestSeq) {
          return null;
        }
        const accepted = acceptAcknowledgedMemory(loaded);
        if (!accepted) {
          return null;
        }
        dispatch({ type: 'LOAD_SUCCESS', memory: accepted });
        return accepted;
      } catch (err) {
        if (seq !== requestSeq) {
          return null;
        }
        if (isCorruptedSessionError(err)) {
          dispatch({
            type: 'LOAD_CORRUPTED',
            statusMessage: wasCorrupted
              ? 'Saved session is still damaged and was preserved untouched.'
              : '',
          });
        } else {
          dispatch({
            type: 'LOAD_UNAVAILABLE',
            errorMessage: formatSessionLoadError(err),
          });
        }
        return null;
      } finally {
        if (seq === requestSeq) {
          inFlightAction = null;
        }
      }
    },

    requestConfirm() {
      if (inFlightAction !== null) {
        return;
      }
      dispatch({ type: 'ENTER_RECOVERY_CONFIRM' });
    },

    cancelConfirm() {
      if (inFlightAction !== null) {
        return;
      }
      dispatch({ type: 'CANCEL_RECOVERY_CONFIRM' });
    },

    async confirmRecover() {
      const current = getState();
      if (
        inFlightAction !== null ||
        current.phase !== 'corrupted' ||
        current.confirmStep !== 'confirm'
      ) {
        return null;
      }

      inFlightAction = 'recover';
      const seq = ++requestSeq;
      dispatch({ type: 'RECOVER_START' });

      try {
        const res = await recoverMemory();
        if (seq !== requestSeq) {
          return null;
        }
        const accepted = acceptAcknowledgedMemory(res.memory) ?? res.memory;
        onRecovered?.(accepted);
        dispatch({
          type: 'RECOVER_SUCCESS',
          memory: accepted,
          quarantined: res.quarantined,
        });
        return accepted;
      } catch (err) {
        if (seq !== requestSeq) {
          return null;
        }
        dispatch({
          type: 'RECOVER_FAILURE',
          errorMessage: formatSessionRecoveryError(err),
        });
        return null;
      } finally {
        if (seq === requestSeq) {
          inFlightAction = null;
        }
      }
    },

    cancelPending() {
      requestSeq += 1;
      inFlightAction = null;
    },
  };
}
