import { useState } from 'react';
import { Plus, Trash2, Clock, Globe } from 'lucide-react';
import { sendRuntimeMessage } from '../../../lib/messaging';
import {
  buildLinkedInSearchUrl,
  buildNaukriSearchUrl,
} from '../../../lib/portal-scanner';
import { storage } from '../../../lib/storage';
import type { PatrolConfig, PortalKind, PortalSource } from '../../../types/autopilot';

interface Props {
  config: PatrolConfig;
  onChange: (next: PatrolConfig) => void;
}

const KIND_LABELS: Record<PortalKind, string> = {
  linkedin: 'LinkedIn Search',
  naukri: 'Naukri Search',
  public_feeds_api: 'Global Feeds (All Companies)',
  greenhouse_api: 'Greenhouse API',
  lever_api: 'Lever API',
  ashby_api: 'Ashby API',
};

export default function PortalPatrolDrawer({ config, onChange }: Props) {
  const [kind, setKind] = useState<PortalKind>('linkedin');
  const [keywords, setKeywords] = useState('Java Spring Boot');
  const [location, setLocation] = useState('');
  const [customTarget, setCustomTarget] = useState('');
  const [remoteOnly, setRemoteOnly] = useState(false);
  const [past24h, setPast24h] = useState(true);

  async function save(next: PatrolConfig) {
    onChange(next);
    await storage.savePatrolConfig(next);
  }

  async function handleAddSource() {
    let target = customTarget.trim();
    let label = '';

    if (kind === 'linkedin') {
      if (!target) {
        if (!keywords.trim()) return;
        target = buildLinkedInSearchUrl(keywords, location, { remoteOnly, past24h });
        label = `LinkedIn: ${keywords.trim()}${location.trim() ? ` (${location.trim()})` : ''}`;
      } else {
        label = `LinkedIn: ${keywords.trim() || 'Custom Search'}`;
      }
    } else if (kind === 'naukri') {
      if (!target) {
        if (!keywords.trim()) return;
        target = buildNaukriSearchUrl(keywords, location);
        label = `Naukri: ${keywords.trim()}${location.trim() ? ` (${location.trim()})` : ''}`;
      } else {
        label = `Naukri: ${keywords.trim() || 'Custom Search'}`;
      }
    } else if (kind === 'public_feeds_api') {
      if (!keywords.trim()) return;
      target = keywords.trim();
      label = `Global Feeds: ${target}`;
    } else {
      if (!target) return;
      const cleanSlug = target.replace(/^https?:\/\/[^/]+\//i, '').replace(/\/.*$/, '');
      target = cleanSlug;
      label = `${KIND_LABELS[kind].replace(' API', '')}: ${cleanSlug}`;
    }

    const newSource: PortalSource = {
      id: `src-${crypto.randomUUID()}`,
      kind,
      label,
      target,
      enabled: true,
    };

    await save({ ...config, sources: [...config.sources, newSource] });
    setCustomTarget('');
  }

  async function handleToggleSource(id: string) {
    await save({
      ...config,
      sources: config.sources.map((s) => (s.id === id ? { ...s, enabled: !s.enabled } : s)),
    });
  }

  async function handleDeleteSource(id: string) {
    await save({
      ...config,
      sources: config.sources.filter((s) => s.id !== id),
    });
  }

  async function handleScheduleChange(scheduleMinutes: number) {
    const next = { ...config, scheduleMinutes };
    await save(next);
    await sendRuntimeMessage<'UPDATE_PATROL_SCHEDULE'>({
      type: 'UPDATE_PATROL_SCHEDULE',
      scheduleMinutes,
    });
  }

  const isTabPortal = kind === 'linkedin' || kind === 'naukri';
  const usesKeywords = isTabPortal || kind === 'public_feeds_api';

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/90 p-2.5 space-y-2.5 text-[11px]">
      <div className="flex items-center justify-between">
        <span className="font-semibold text-indigo-300 flex items-center gap-1.5">
          <Globe className="h-3.5 w-3.5" />
          Portal Patrol &amp; Schedule
        </span>
        <span className="text-[10px] text-slate-400">Stops before Submit</span>
      </div>

      {/* Add Portal / Board */}
      <div className="space-y-1.5">
        <div className="grid grid-cols-[120px_1fr] gap-1.5">
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as PortalKind)}
            className="rounded border border-slate-700 bg-slate-900 px-1.5 py-1 text-[11px] text-slate-100"
          >
            <option value="linkedin">LinkedIn Search</option>
            <option value="naukri">Naukri Search</option>
            <option value="public_feeds_api">Global Feeds (All)</option>
            <option value="greenhouse_api">Greenhouse Board</option>
            <option value="lever_api">Lever Board</option>
            <option value="ashby_api">Ashby Board</option>
          </select>

          {usesKeywords ? (
            <input
              type="text"
              value={keywords}
              onChange={(e) => setKeywords(e.target.value)}
              placeholder="Role / keywords (e.g. Java Developer)"
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
            />
          ) : (
            <input
              type="text"
              value={customTarget}
              onChange={(e) => setCustomTarget(e.target.value)}
              placeholder="Company board slug (e.g. stripe, figma)"
              className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
            />
          )}
        </div>

        {isTabPortal && (
          <div className="space-y-1.5">
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="text"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="Location (e.g. India, Remote)"
                className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
              />
              <input
                type="text"
                value={customTarget}
                onChange={(e) => setCustomTarget(e.target.value)}
                placeholder="Or paste exact search URL"
                className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-100"
              />
            </div>
            {kind === 'linkedin' && !customTarget.trim() && (
              <div className="flex items-center gap-3 text-[10px] text-slate-400">
                <label className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={past24h}
                    onChange={(e) => setPast24h(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900"
                  />
                  <span>Past 24h</span>
                </label>
                <label className="flex items-center gap-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={remoteOnly}
                    onChange={(e) => setRemoteOnly(e.target.checked)}
                    className="rounded border-slate-700 bg-slate-900"
                  />
                  <span>Remote</span>
                </label>
              </div>
            )}
          </div>
        )}

        <button
          type="button"
          onClick={() => void handleAddSource()}
          className="w-full inline-flex items-center justify-center gap-1 px-2 py-1.5 rounded border border-indigo-500/40 bg-indigo-600/25 hover:bg-indigo-600/35 text-[11px] font-semibold text-indigo-100 cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Add {KIND_LABELS[kind]}</span>
        </button>
      </div>

      {/* Configured Sources */}
      {config.sources.length === 0 ? (
        <p className="text-[10px] text-amber-300/90 bg-amber-500/10 border border-amber-500/25 rounded px-2 py-1">
          No sources in your patrol list yet. Click <strong>+ Add {KIND_LABELS[kind]}</strong> above, then click <strong>Patrol Portals</strong>.
        </p>
      ) : (
        <div className="space-y-1 max-h-28 overflow-y-auto">
          {config.sources.map((src) => (
            <div
              key={src.id}
              className="flex items-center justify-between gap-2 rounded border border-slate-800 bg-slate-900/70 px-2 py-1"
            >
              <label className="flex items-start gap-1.5 min-w-0 cursor-pointer">
                <input
                  type="checkbox"
                  checked={src.enabled}
                  onChange={() => void handleToggleSource(src.id)}
                  className="rounded border-slate-700 bg-slate-900 shrink-0 mt-0.5"
                />
                <span className="min-w-0">
                  <span className="block truncate text-slate-200">{src.label}</span>
                  <span className="block truncate text-[9px] text-slate-500" title={src.target}>
                    {src.target}
                  </span>
                </span>
              </label>
              <button
                type="button"
                onClick={() => void handleDeleteSource(src.id)}
                title="Remove portal"
                className="text-slate-500 hover:text-rose-400 shrink-0 cursor-pointer"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Schedule & Guardrails */}
      <div className="grid grid-cols-3 gap-1.5 pt-1 border-t border-slate-800 text-[10px]">
        <label className="space-y-0.5">
          <span className="text-slate-400 flex items-center gap-1">
            <Clock className="h-2.5 w-2.5" /> Schedule
          </span>
          <select
            value={config.scheduleMinutes}
            onChange={(e) => void handleScheduleChange(Number(e.target.value))}
            className="w-full rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-slate-100"
          >
            <option value={0}>Manual only</option>
            <option value={30}>Every 30m</option>
            <option value={60}>Every 1h</option>
            <option value={180}>Every 3h</option>
            <option value={360}>Every 6h</option>
          </select>
        </label>

        <label className="space-y-0.5">
          <span className="text-slate-400">Max / portal</span>
          <select
            value={config.maxJobsPerSource}
            onChange={(e) =>
              void save({ ...config, maxJobsPerSource: Number(e.target.value) })
            }
            className="w-full rounded border border-slate-700 bg-slate-900 px-1 py-0.5 text-slate-100"
          >
            <option value={5}>5 jobs</option>
            <option value={8}>8 jobs</option>
            <option value={12}>12 jobs</option>
            <option value={20}>20 jobs</option>
          </select>
        </label>

        <label className="flex items-end pb-1 gap-1 text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={config.useAi}
            onChange={(e) => void save({ ...config, useAi: e.target.checked })}
            className="rounded border-slate-700 bg-slate-900"
          />
          <span>Patrol AI</span>
        </label>
      </div>
    </div>
  );
}
