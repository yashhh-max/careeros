import { Suspense, lazy, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { Loader2, Menu, RefreshCw } from 'lucide-react';
import { StudentMemory } from './shared/types';
import { acceptAcknowledgedMemory, clearObsoleteBackup } from './lib/api';
import {
  createStartupController,
  INITIAL_STARTUP_STATE,
  StartupAction,
  StartupState,
  startupReducer,
} from './lib/sessionStartup';
import { calculateReadiness } from './lib/readiness';
import { NavTab, Sidebar } from './components/Sidebar';
import { SessionRecoveryScreen } from './components/SessionRecoveryScreen';

const OverviewPage = lazy(() => import('./pages/OverviewPage').then((m) => ({ default: m.OverviewPage })));
const DiscoverPage = lazy(() => import('./pages/DiscoverPage').then((m) => ({ default: m.DiscoverPage })));
const RoadmapPage = lazy(() => import('./pages/RoadmapPage').then((m) => ({ default: m.RoadmapPage })));
const LearningPage = lazy(() => import('./pages/LearningPage').then((m) => ({ default: m.LearningPage })));
const ProjectsPage = lazy(() => import('./pages/ProjectsPage').then((m) => ({ default: m.ProjectsPage })));
const OpportunitiesPage = lazy(() =>
  import('./pages/OpportunitiesPage').then((m) => ({ default: m.OpportunitiesPage })),
);
const ProfilePage = lazy(() => import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage })));
const JobsPage = lazy(() => import('./pages/JobsPage').then((m) => ({ default: m.JobsPage })));
const CopilotPage = lazy(() => import('./pages/CopilotPage').then((m) => ({ default: m.CopilotPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));

export interface AppHeaderProps {
  selectedCareer: string;
  dailyMinutes: number;
  readinessTotal: number;
  onOpenMobile: () => void;
}

export function AppHeader({
  selectedCareer,
  dailyMinutes,
  readinessTotal,
  onOpenMobile,
}: AppHeaderProps) {
  return (
    <header className="sticky top-0 z-20 flex h-14 items-center justify-between gap-3 border-b border-slate-200/70 bg-white/75 px-4 backdrop-blur-xl backdrop-saturate-150 dark:border-slate-800/80 dark:bg-slate-950/70 lg:px-10">
      <div className="flex min-w-0 items-center gap-3">
        <button
          onClick={onOpenMobile}
          className="rounded-full p-1.5 text-slate-600 transition hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800"
          aria-label="Open navigation"
        >
          <Menu className="h-5 w-5" />
        </button>
        <span className="hidden text-[13px] font-semibold tracking-tight text-slate-900 dark:text-white sm:inline">
          CareerOS
        </span>
        <span aria-hidden="true" className="hidden h-3.5 w-px bg-slate-300 dark:bg-slate-700 sm:inline" />
        <div className="truncate text-[13px] font-medium text-slate-500 dark:text-slate-400">
          {selectedCareer || 'Exploring Careers'}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-3 text-xs">
        <span className="hidden font-mono text-slate-600 dark:text-slate-300 sm:inline">{dailyMinutes} min/day</span>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-indigo-50 px-3 py-1 font-medium text-indigo-700 dark:bg-indigo-950/50 dark:text-indigo-300">
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-teal-500" />
          Readiness {readinessTotal}%
        </span>
      </div>
    </header>
  );
}

export interface AppProps {
  initialStartupState?: StartupState;
}

export function App({ initialStartupState }: AppProps = {}) {
  const [startup, baseDispatch] = useReducer(
    startupReducer,
    initialStartupState ?? INITIAL_STARTUP_STATE
  );
  const startupRef = useRef<StartupState>(startup);
  startupRef.current = startup;

  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [dark, setDark] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const mainContentRef = useRef<HTMLElement>(null);
  const prevPhaseRef = useRef<StartupState['phase']>(startup.phase);

  const dispatch = useCallback((action: StartupAction) => {
    const next = startupReducer(startupRef.current, action);
    startupRef.current = next;
    baseDispatch(action);
  }, []);

  const handleRecovered = useCallback(() => {
    setActiveTab('overview');
    setMobileOpen(false);
  }, []);

  const controller = useMemo(
    () =>
      createStartupController({
        getState: () => startupRef.current,
        dispatch,
        onRecovered: handleRecovered,
      }),
    [dispatch, handleRecovered]
  );

  const handleMemoryUpdate = useCallback(
    (candidate: StudentMemory) => {
      const accepted = acceptAcknowledgedMemory(candidate);
      if (accepted) {
        dispatch({ type: 'MEMORY_UPDATED', memory: accepted });
      }
    },
    [dispatch]
  );

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  useEffect(() => {
    clearObsoleteBackup();
    if (initialStartupState) {
      return;
    }
    void controller.loadSession();
    return () => {
      controller.cancelPending();
    };
  }, [controller, initialStartupState]);

  useEffect(() => {
    if (prevPhaseRef.current === 'corrupted' && startup.phase === 'ready') {
      mainContentRef.current?.focus();
    }
    prevPhaseRef.current = startup.phase;
  }, [startup.phase]);

  if (startup.phase === 'corrupted') {
    return (
      <SessionRecoveryScreen
        confirmStep={startup.confirmStep}
        pendingAction={startup.pendingAction}
        statusMessage={startup.statusMessage}
        errorMessage={startup.errorMessage}
        onRequestConfirm={() => controller.requestConfirm()}
        onCancelConfirm={() => controller.cancelConfirm()}
        onConfirmRecover={() => void controller.confirmRecover()}
        onRetryRead={() => void controller.loadSession()}
      />
    );
  }

  if (startup.phase === 'unavailable') {
    const isRetrying = startup.pendingAction === 'load';
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 text-center text-slate-900 dark:bg-slate-950 dark:text-slate-100">
        <main
          id="main-content"
          tabIndex={-1}
          aria-labelledby="unavailable-heading"
          className="w-full max-w-md rounded-3xl border border-slate-200 bg-white p-8 focus:outline-none dark:border-slate-800 dark:bg-slate-900"
        >
          <h1 id="unavailable-heading" className="text-2xl font-semibold tracking-tight text-red-600 dark:text-red-400">
            Session Storage Unavailable
          </h1>
          <p role="alert" aria-live="assertive" className="mt-3 text-sm leading-relaxed text-slate-600 dark:text-slate-300">
            {startup.errorMessage}
          </p>
          <div role="status" aria-live="polite" className="mt-3 min-h-4 text-xs text-slate-500 dark:text-slate-400">
            {startup.statusMessage}
          </div>
          <button
            type="button"
            onClick={() => void controller.loadSession()}
            disabled={isRetrying}
            aria-busy={isRetrying}
            className="mt-6 inline-flex items-center gap-2 rounded-full bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2 dark:focus-visible:ring-indigo-400 dark:focus-visible:ring-offset-slate-900"
          >
            {isRetrying ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            )}
            {isRetrying ? 'Retrying...' : 'Retry'}
          </button>
        </main>
      </div>
    );
  }

  if (startup.phase === 'loading' || !startup.memory) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 dark:bg-slate-950">
        <div
          role="status"
          aria-live="polite"
          className="flex items-center gap-3 rounded-full border border-slate-200 bg-white/85 px-5 py-3 text-sm text-slate-600 backdrop-blur dark:border-slate-800 dark:bg-slate-900/80 dark:text-slate-300"
        >
          <Loader2 className="h-5 w-5 animate-spin text-indigo-600" aria-hidden="true" />
          <span>Loading CareerOS session...</span>
        </div>
      </div>
    );
  }

  const memory = startup.memory;
  const readiness = calculateReadiness(memory);

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-full focus:bg-indigo-600 focus:px-5 focus:py-2.5 focus:text-sm focus:font-medium focus:text-white focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:ring-offset-2"
      >
        Skip to main content
      </a>
      <Sidebar
        activeTab={activeTab}
        onSelect={setActiveTab}
        dark={dark}
        onToggleDark={() => setDark((d) => !d)}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />

      <div className="flex flex-1 flex-col min-w-0">
        <AppHeader
          selectedCareer={memory.profile.selectedCareer}
          dailyMinutes={memory.profile.dailyMinutes}
          readinessTotal={readiness.total}
          onOpenMobile={() => setMobileOpen(true)}
        />

        {startup.statusMessage && (
          <div role="status" aria-live="polite" className="sr-only">
            {startup.statusMessage}
          </div>
        )}

        <main
          ref={mainContentRef}
          id="main-content"
          tabIndex={-1}
          className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 focus:outline-none sm:px-6 lg:px-10 lg:py-10"
        >
          <Suspense
            fallback={
              <div className="flex min-h-[40vh] items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
              </div>
            }
          >
            <div key={startup.stateGeneration}>
              {activeTab === 'overview' && <OverviewPage memory={memory} onNavigate={setActiveTab} />}
              {activeTab === 'discover' && (
                <DiscoverPage memory={memory} onUpdate={handleMemoryUpdate} onGoRoadmap={() => setActiveTab('roadmap')} />
              )}
              {activeTab === 'roadmap' && <RoadmapPage memory={memory} onUpdate={handleMemoryUpdate} />}
              {activeTab === 'learning' && <LearningPage memory={memory} onUpdate={handleMemoryUpdate} />}
              {activeTab === 'projects' && <ProjectsPage memory={memory} onUpdate={handleMemoryUpdate} />}
              {activeTab === 'opportunities' && <OpportunitiesPage memory={memory} onUpdate={handleMemoryUpdate} />}
              {activeTab === 'profile' && <ProfilePage memory={memory} onUpdate={handleMemoryUpdate} />}
              {activeTab === 'jobs' && <JobsPage memory={memory} onUpdate={handleMemoryUpdate} />}
              {activeTab === 'copilot' && <CopilotPage memory={memory} onUpdate={handleMemoryUpdate} />}
              {activeTab === 'settings' && <SettingsPage memory={memory} onUpdate={handleMemoryUpdate} />}
            </div>
          </Suspense>
        </main>
      </div>
    </div>
  );
}

export default App;
