import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Loader2, Menu } from 'lucide-react';
import { StudentMemory } from './shared/types';
import { acceptAcknowledgedMemory, clearObsoleteBackup, getMemory } from './lib/api';
import { calculateReadiness } from './lib/readiness';
import { NavTab, Sidebar } from './components/Sidebar';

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
    <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200 bg-white/90 px-4 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90 lg:px-8">
      <div className="flex items-center gap-3">
        <button
          onClick={onOpenMobile}
          className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800"
          aria-label="Open navigation"
        >
          <Menu className="h-5 w-5" />
        </button>
        <div className="text-sm font-medium text-slate-600 dark:text-slate-300">
          {selectedCareer || 'Exploring Careers'}
        </div>
      </div>
      <div className="flex items-center gap-4 text-xs">
        <span className="hidden font-mono text-slate-600 dark:text-slate-300 sm:inline">{dailyMinutes} min/day</span>
        <span className="rounded-full bg-teal-50 px-3 py-1 font-mono font-semibold text-teal-700 dark:bg-teal-950/50 dark:text-teal-300">
          Readiness {readinessTotal}%
        </span>
      </div>
    </header>
  );
}

export function App() {
  const [memory, setMemory] = useState<StudentMemory | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [dark, setDark] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [error, setError] = useState('');

  const handleMemoryUpdate = useCallback((candidate: StudentMemory) => {
    const accepted = acceptAcknowledgedMemory(candidate);
    if (accepted) {
      setMemory(accepted);
    }
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  useEffect(() => {
    clearObsoleteBackup();
    let cancelled = false;
    getMemory()
      .then((loaded) => {
        if (!cancelled) {
          handleMemoryUpdate(loaded);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Failed to load CareerOS');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [handleMemoryUpdate]);

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center p-6 text-center">
        <div className="max-w-md rounded-xl border border-red-200 bg-white p-6 dark:border-red-900 dark:bg-slate-900">
          <h1 className="text-lg font-bold text-red-600">Connection Error</h1>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">{error}</p>
          <button
            onClick={() => window.location.reload()}
            className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white"
          >
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (!memory) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-7 w-7 animate-spin text-indigo-600" />
      </div>
    );
  }

  const readiness = calculateReadiness(memory);

  return (
    <div className="flex min-h-screen bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-lg focus:bg-indigo-600 focus:px-4 focus:py-2 focus:text-sm focus:font-medium focus:text-white focus:outline-none focus:ring-2 focus:ring-indigo-400 focus:ring-offset-2"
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

        <main id="main-content" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 p-4 focus:outline-none lg:p-8">
          <Suspense
            fallback={
              <div className="flex min-h-[40vh] items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-indigo-600" />
              </div>
            }
          >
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
          </Suspense>
        </main>
      </div>
    </div>
  );
}

export default App;
