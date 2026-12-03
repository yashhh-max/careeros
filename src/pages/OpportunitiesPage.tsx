import React, { useState } from 'react';
import { Bookmark, ExternalLink, Loader2, Sparkles } from 'lucide-react';
import { StudentMemory } from '../shared/types';
import { apiFetch, saveMemory } from '../lib/api';

interface Props {
  memory: StudentMemory;
  onUpdate: (m: StudentMemory) => void;
}

export const OpportunitiesPage: React.FC<Props> = ({ memory, onUpdate }) => {
  const [filter, setFilter] = useState('All');
  const [text, setText] = useState('');
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);

  const toggleBookmark = async (id: string) => {
    const updated = {
      ...memory,
      opportunities: memory.opportunities.map((o) => (o.id === id ? { ...o, bookmarked: !o.bookmarked } : o)),
    };
    onUpdate(updated);
    await saveMemory({ opportunities: updated.opportunities });
  };

  const analyzeOpportunity = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    setLoading(true);
    try {
      const res = await apiFetch<{ memory: StudentMemory }>('/api/opportunities/analyze', {
        method: 'POST',
        body: JSON.stringify({ text, url }),
      });
      onUpdate(res.memory);
      setText('');
      setUrl('');
    } finally {
      setLoading(false);
    }
  };

  const filtered =
    filter === 'All'
      ? memory.opportunities
      : filter === 'Bookmarked'
        ? memory.opportunities.filter((o) => o.bookmarked)
        : memory.opportunities.filter((o) => o.category === filter);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white">Opportunity Radar</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Curated verified sources + paste any hackathon, fellowship, or scholarship description for AI eligibility analysis.
        </p>
      </div>

      <form onSubmit={analyzeOpportunity} className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Analyze New Opportunity</h2>
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="Source URL (optional)"
          className="w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700"
        />
        <textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={3}
          placeholder="Paste opportunity description, eligibility, and deadline..."
          className="w-full rounded-lg border border-slate-300 bg-transparent px-3 py-2 text-sm dark:border-slate-700"
        />
        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 disabled:opacity-60"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
          Analyze & Bookmark
        </button>
      </form>

      <div className="flex flex-wrap gap-2">
        {['All', 'Bookmarked', 'Hackathon', 'Fellowship', 'Internship', 'Scholarship'].map((cat) => (
          <button
            key={cat}
            onClick={() => setFilter(cat)}
            className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
              filter === cat
                ? 'bg-indigo-600 text-white'
                : 'bg-white text-slate-700 border border-slate-200 dark:bg-slate-900 dark:border-slate-800 dark:text-slate-300'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {filtered.map((o) => (
          <div key={o.id} className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
            <div className="flex items-start justify-between gap-2">
              <div>
                <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-medium dark:bg-slate-800">
                  {o.category} · {o.verifiedStatus}
                </span>
                <h3 className="mt-2 text-base font-bold text-slate-900 dark:text-white">{o.title}</h3>
                <p className="text-xs text-slate-500">{o.organizer} · Deadline: {o.deadline}</p>
              </div>
              <button
                onClick={() => toggleBookmark(o.id)}
                className={`rounded-lg p-2 ${o.bookmarked ? 'text-amber-500' : 'text-slate-400 hover:text-slate-600'}`}
                aria-label="Bookmark opportunity"
              >
                <Bookmark className="h-4 w-4 fill-current" />
              </button>
            </div>
            <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">{o.relevanceReason}</p>
            <p className="mt-1 text-xs text-slate-500">Eligibility: {o.eligibility}</p>
            {o.sourceUrl && (
              <a
                href={o.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:underline"
              >
                Official Source <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
