import React, { useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Compass,
  Map,
  BookOpen,
  Code2,
  Radar,
  UserCheck,
  Briefcase,
  Bot,
  Settings,
  Sun,
  Moon,
  X,
} from 'lucide-react';

export type NavTab =
  | 'overview'
  | 'discover'
  | 'roadmap'
  | 'learning'
  | 'projects'
  | 'opportunities'
  | 'profile'
  | 'jobs'
  | 'copilot'
  | 'settings';

const NAV_ITEMS: { id: NavTab; label: string; icon: React.FC<{ className?: string }> }[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'discover', label: 'Discover', icon: Compass },
  { id: 'roadmap', label: 'Roadmap', icon: Map },
  { id: 'learning', label: 'Learning', icon: BookOpen },
  { id: 'projects', label: 'Projects', icon: Code2 },
  { id: 'opportunities', label: 'Opportunities', icon: Radar },
  { id: 'profile', label: 'Professional Profile', icon: UserCheck },
  { id: 'jobs', label: 'Internships & Jobs', icon: Briefcase },
  { id: 'copilot', label: 'AI Copilot', icon: Bot },
  { id: 'settings', label: 'Settings', icon: Settings },
];

interface SidebarProps {
  activeTab: NavTab;
  onSelect: (tab: NavTab) => void;
  dark: boolean;
  onToggleDark: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

const NAV_GROUPS: { label: string; items: typeof NAV_ITEMS }[] = [
  {
    label: 'Plan',
    items: NAV_ITEMS.slice(0, 6),
  },
  {
    label: 'Career',
    items: NAV_ITEMS.slice(6, 8),
  },
  {
    label: 'Workspace',
    items: NAV_ITEMS.slice(8),
  },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelect,
  dark,
  onToggleDark,
  mobileOpen,
  onCloseMobile,
}) => {
  const asideRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1024px)').matches
      : false
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  const isMobileDialog = mobileOpen && !isDesktop;

  useEffect(() => {
    if (isMobileDialog) {
      if (!wasOpenRef.current) {
        previousFocusRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        wasOpenRef.current = true;
      }
      closeButtonRef.current?.focus();
    } else if (wasOpenRef.current) {
      wasOpenRef.current = false;
      const opener = previousFocusRef.current;
      previousFocusRef.current = null;
      if (opener && opener.isConnected) {
        opener.focus();
      }
    }
  }, [isMobileDialog]);

  useEffect(() => {
    if (!isMobileDialog) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseMobile();
        return;
      }

      if (e.key !== 'Tab') return;
      const container = asideRef.current;
      if (!container) return;

      const focusables = Array.from(
        container.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.getClientRects().length > 0);

      if (focusables.length === 0) {
        e.preventDefault();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;

      if (e.shiftKey) {
        if (active === first || !container.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !container.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isMobileDialog, onCloseMobile]);

  return (
    <>
      {mobileOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/40 backdrop-blur-sm lg:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}
      <aside
        ref={asideRef}
        role={isMobileDialog ? 'dialog' : undefined}
        aria-modal={isMobileDialog ? true : undefined}
        aria-label={isMobileDialog ? 'Main Navigation' : undefined}
        className={`fixed inset-y-0 left-0 z-40 w-64 flex-col border-r border-slate-200/80 bg-white/90 backdrop-blur-xl transition-transform duration-200 dark:border-slate-800/80 dark:bg-slate-950/90 lg:static lg:flex lg:translate-x-0 ${
          mobileOpen ? 'flex translate-x-0' : 'hidden -translate-x-full'
        }`}
      >
        <div className="flex h-16 items-center justify-between px-5">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-[11px] bg-slate-900 text-[13px] font-semibold text-white dark:bg-white dark:text-slate-900">
              C
            </div>
            <div>
              <div className="text-[15px] font-semibold tracking-tight text-slate-900 dark:text-white">CareerOS</div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400">AI Career Companion</div>
            </div>
          </div>
          <button
            ref={closeButtonRef}
            onClick={onCloseMobile}
            className="rounded-full p-1.5 text-slate-500 transition hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:hover:bg-slate-800 dark:focus-visible:ring-offset-slate-950 lg:hidden"
            aria-label="Close navigation"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <nav className="flex-1 space-y-6 overflow-y-auto px-3 py-5" aria-label="Main Navigation">
          {NAV_GROUPS.map((group) => (
            <div key={group.label} className="space-y-1">
              <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-slate-400 dark:text-slate-500">
                {group.label}
              </div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    onClick={() => {
                      onSelect(item.id);
                      onCloseMobile();
                    }}
                    aria-current={active ? 'page' : undefined}
                    aria-label={item.label}
                    className={`flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-slate-950 ${
                      active
                        ? 'bg-indigo-600 text-white shadow-sm shadow-indigo-600/25'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800/70 dark:hover:text-white'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="border-t border-slate-200/80 p-3 dark:border-slate-800/80">
          <button
            onClick={onToggleDark}
            aria-label={dark ? 'Switch to light mode' : 'Switch to dark mode'}
            className="flex w-full items-center justify-between rounded-xl px-3 py-2 text-[13px] font-medium text-slate-600 transition-colors hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2 dark:text-slate-400 dark:hover:bg-slate-800 dark:focus-visible:ring-offset-slate-950"
          >
            <span>{dark ? 'Light Mode' : 'Dark Mode'}</span>
            {dark ? <Sun className="h-4 w-4" aria-hidden="true" /> : <Moon className="h-4 w-4" aria-hidden="true" />}
          </button>
        </div>
      </aside>
    </>
  );
};
