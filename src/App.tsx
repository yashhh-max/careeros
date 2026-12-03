import React, { useEffect, useState } from 'react';
import { Loader2, Menu } from 'lucide-react';
import { StudentMemory } from './shared/types';
import { getMemory } from './lib/api';
import { calculateReadiness } from './lib/readiness';
import { NavTab, Sidebar } from './components/Sidebar';
import { OverviewPage } from './pages/OverviewPage';
import { DiscoverPage } from './pages/DiscoverPage';
import { RoadmapPage } from './pages/RoadmapPage';
import { LearningPage } from './pages/LearningPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { OpportunitiesPage } from './pages/OpportunitiesPage';
import { ProfilePage } from './pages/ProfilePage';
import { JobsPage } from './pages/JobsPage';
import { CopilotPage } from './pages/CopilotPage';
import { SettingsPage } from './pages/SettingsPage';

export function App() {
  const [memory, setMemory] = useState<StudentMemory | null>(null);
  const [activeTab, setActiveTab] = useState<NavTab>('overview');
  const [dark, setDark] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
  }, [dark]);

  useEffect(() => {
    getMemory()
      .then(setMemory)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load CareerOS'));
  }, []);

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
      <Sidebar
        activeTab={activeTab}
        onSelect={setActiveTab}
        dark={dark}
        onToggleDark={() => setDark((d) => !d)}
        mobileOpen={mobileOpen}
        onCloseMobile={() => setMobileOpen(false)}
      />

      <div className="flex flex-1 flex-col min-w-0">
        <header className="sticky top-0 z-20 flex h-16 items-center justify-between border-b border-slate-200 bg-white/90 px-4 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90 lg:px-8">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setMobileOpen(true)}
              className="rounded-md p-1.5 text-slate-600 hover:bg-slate-100 lg:hidden dark:text-slate-300 dark:hover:bg-slate-800"
              aria-label="Open navigation"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="text-sm font-medium text-slate-600 dark:text-slate-300">
              {memory.profile.selectedCareer || 'Exploring Careers'}
            </div>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <span className="hidden font-mono text-slate-500 sm:inline">{memory.profile.dailyMinutes} min/day</span>
            <span className="rounded-full bg-teal-50 px-3 py-1 font-mono font-semibold text-teal-700 dark:bg-teal-950/50 dark:text-teal-300">
              Readiness {readiness.total}%
            </span>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 p-4 lg:p-8">
          {activeTab === 'overview' && <OverviewPage memory={memory} onNavigate={setActiveTab} />}
          {activeTab === 'discover' && (
            <DiscoverPage memory={memory} onUpdate={setMemory} onGoRoadmap={() => setActiveTab('roadmap')} />
          )}
          {activeTab === 'roadmap' && <RoadmapPage memory={memory} onUpdate={setMemory} />}
          {activeTab === 'learning' && <LearningPage memory={memory} onUpdate={setMemory} />}
          {activeTab === 'projects' && <ProjectsPage memory={memory} onUpdate={setMemory} />}
          {activeTab === 'opportunities' && <OpportunitiesPage memory={memory} onUpdate={setMemory} />}
          {activeTab === 'profile' && <ProfilePage memory={memory} onUpdate={setMemory} />}
          {activeTab === 'jobs' && <JobsPage memory={memory} onUpdate={setMemory} />}
          {activeTab === 'copilot' && <CopilotPage memory={memory} onUpdate={setMemory} />}
          {activeTab === 'settings' && <SettingsPage memory={memory} onUpdate={setMemory} />}
        </main>
      </div>
    </div>
  );
}

export default App;
