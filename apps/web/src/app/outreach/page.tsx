"use client";

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { useToast } from '@/components/ui/Toast';
import { lagosDateTime } from '@/lib/lagos-time';
import { chunk, rowsFromText, type ImportRow } from '@/lib/outreach-import';
import {
  PhoneOutgoing,
  Plus,
  Play,
  Pause,
  ShieldAlert,
  Upload,
  Trash2,
  Clock,
  Globe,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';

interface TalkingPoint {
  id: string;
  topic: string;
  summary: string;
}

interface OutreachCampaign {
  id: string;
  name: string;
  status: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED';
  maxCallsPerHour: number;
  maxAttempts: number;
  quietHoursStart: number;
  quietHoursEnd: number;
  allowedDays: number[];
  shuffleOrder: boolean;
  scriptConfig?: {
    agentName?: string;
    talkingPoints?: TalkingPoint[];
  };
  createdAt: string;
  _count?: { recipients: number };
  counts?: Record<string, number>;
}

interface OutreachRecipient {
  id: string;
  phoneNumber: string;
  fullName?: string | null;
  state?: string | null;
  status: string;
  attempts: number;
  lastCalledAt?: string | null;
  sentiment?: string | null;
  concerns: string[];
  optedOut: boolean;
  notes?: string | null;
}

interface DncEntry {
  id: string;
  phoneNumber: string;
  source: string;
  reason?: string | null;
  createdAt: string;
}

interface OutreachDefaults {
  talkingPoints: TalkingPoint[];
  languageQuestion: string;
  languages: Array<{ code: string; label: string }>;
  compliance: {
    quietHoursStart: number;
    quietHoursEnd: number;
    timezone: string;
    currentlyWithinQuietHours: boolean;
    quietHoursReason: string | null;
  };
  bridge: {
    pipelineEnabled: boolean;
    bridgeReady: boolean;
    autoDialEnabled: boolean;
    maxAtOnce?: number;
    reserveLines?: number;
    activeCalls?: number;
    waitingCalls?: number;
    importBatchLimit?: number;
    maxCallsPerHour?: number;
    retryAfterMinutes?: number;
  };
}

const STATUS_LABELS: Array<{ key: string; label: string; tone: string }> = [
  { key: 'PENDING', label: 'Not yet called', tone: 'text-slate-700 dark:text-slate-200' },
  { key: 'DIALLING', label: 'Ringing / on call', tone: 'text-blue-600' },
  { key: 'COMPLETED', label: 'Answered', tone: 'text-emerald-600' },
  { key: 'NO_ANSWER', label: 'No answer', tone: 'text-amber-600' },
  { key: 'BUSY', label: 'Engaged', tone: 'text-amber-600' },
  { key: 'FAILED', label: 'Failed', tone: 'text-rose-600' },
  { key: 'OPTED_OUT', label: 'Asked to stop', tone: 'text-rose-600' },
  { key: 'DND_SKIPPED', label: 'Do-not-call', tone: 'text-slate-500' },
];

/** Rough time left: the slower of the line count (~2 min per attempt incl. ringing) and the hourly limit. */
function estimateLeft(remaining: number, lines: number, perHour: number, windowHours: number): string {
  if (remaining <= 0) return 'Done';
  const hourly = Math.max(1, Math.min(perHour, lines * 30));
  const hours = remaining / hourly;
  const days = hours / Math.max(1, windowHours);
  if (hours < 1) return `about ${Math.max(1, Math.round(hours * 60))} min`;
  if (days < 1) return `about ${Math.round(hours)} calling hours`;
  return `about ${Math.ceil(days)} calling days (${hourly}/hr)`;
}

export default function OutreachPage() {
  const toast = useToast();
  const [defaults, setDefaults] = useState<OutreachDefaults | null>(null);
  const [campaigns, setCampaigns] = useState<OutreachCampaign[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [recipients, setRecipients] = useState<OutreachRecipient[]>([]);
  const [dncList, setDncList] = useState<DncEntry[]>([]);
  const [loading, setLoading] = useState(true);

  // Create campaign form
  const [newName, setNewName] = useState('Citizen Civic Outreach — 4-Year Continuity');
  const [newRate, setNewRate] = useState(30);
  const [newStartHour, setNewStartHour] = useState(8);
  const [newEndHour, setNewEndHour] = useState(20);

  // Bulk import & DNC
  const [rawNumbers, setRawNumbers] = useState('');
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importProgress, setImportProgress] = useState<{ done: number; total: number } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [dncPhone, setDncPhone] = useState('');
  const [dncReason, setDncReason] = useState('NCC DND / Operator request');
  const [busy, setBusy] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [defRes, campRes, dncRes] = await Promise.all([
        apiFetch('/api/outreach/defaults'),
        apiFetch('/api/outreach/campaigns'),
        apiFetch('/api/outreach/dnc'),
      ]);
      if (defRes.ok) setDefaults(await defRes.json());
      if (campRes.ok) {
        const list: OutreachCampaign[] = await campRes.json();
        setCampaigns(list);
        setSelectedId((prev) => prev ?? list[0]?.id ?? null);
      }
      if (dncRes.ok) setDncList(await dncRes.json());
    } catch {
      toast.error('Failed to load outreach workspace.');
    } finally {
      setLoading(false);
    }
  }, [toast]);

  const loadRecipients = useCallback(async (campaignId: string) => {
    const res = await apiFetch(`/api/outreach/campaigns/${campaignId}/recipients`);
    if (res.ok) setRecipients(await res.json());
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (selectedId) void loadRecipients(selectedId);
  }, [selectedId, loadRecipients]);

  const selected = campaigns.find((c) => c.id === selectedId) ?? null;

  // While a campaign is running, keep its counts current.
  const anyActive = campaigns.some((c) => c.status === 'ACTIVE');
  useEffect(() => {
    if (!anyActive) return;
    const timer = setInterval(() => {
      void loadAll();
      if (selectedId) void loadRecipients(selectedId);
    }, 15_000);
    return () => clearInterval(timer);
  }, [anyActive, selectedId, loadAll, loadRecipients]);

  async function handleCreateCampaign(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setBusy(true);
    try {
      const res = await apiFetch('/api/outreach/campaigns', {
        method: 'POST',
        body: JSON.stringify({
          name: newName.trim(),
          maxCallsPerHour: newRate,
          quietHoursStart: newStartHour,
          quietHoursEnd: newEndHour,
          shuffleOrder: true,
        }),
      });
      if (!res.ok) throw new Error(await res.text());
      const created: OutreachCampaign = await res.json();
      toast.success(`Campaign "${created.name}" created.`);
      setSelectedId(created.id);
      await loadAll();
    } catch (err: any) {
      toast.error(err?.message || 'Could not create campaign.');
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleStatus(campaign: OutreachCampaign) {
    const next = campaign.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
    setBusy(true);
    try {
      const res = await apiFetch(`/api/outreach/campaigns/${campaign.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: next }),
      });
      if (!res.ok) throw new Error(await res.text());
      toast.success(`Campaign ${next === 'ACTIVE' ? 'activated' : 'paused'}.`);
      await loadAll();
    } catch (err: any) {
      toast.error(err?.message || 'Could not update campaign.');
    } finally {
      setBusy(false);
    }
  }

  async function handleImportNumbers(e: React.FormEvent) {
    e.preventDefault();
    if (!selected || (!rawNumbers.trim() && !importFile)) return;
    setBusy(true);
    const totals = { imported: 0, skippedDnd: 0, duplicates: 0, skippedInvalid: 0 };
    try {
      const text = importFile ? await importFile.text() : rawNumbers;
      const rows: ImportRow[] = rowsFromText(text);
      if (!rows.length) throw new Error('No phone numbers found. Use a CSV with a "phone" column, or one number per line.');
      const parts = chunk(rows, defaults?.bridge.importBatchLimit ?? 5000);
      setImportProgress({ done: 0, total: rows.length });
      let done = 0;
      for (const part of parts) {
        const res = await apiFetch(`/api/outreach/campaigns/${selected.id}/recipients`, {
          method: 'POST',
          body: JSON.stringify({ recipients: part }),
        });
        if (!res.ok) throw new Error(`Stopped after ${done.toLocaleString()} rows: ${await res.text()}`);
        const result = await res.json();
        totals.imported += result.imported;
        totals.skippedDnd += result.skippedDnd;
        totals.duplicates += result.duplicates;
        totals.skippedInvalid += result.skippedInvalid;
        done += part.length;
        setImportProgress({ done, total: rows.length });
      }
      toast.success(
        `Imported ${totals.imported.toLocaleString()} numbers (${totals.skippedDnd.toLocaleString()} do-not-call, ${totals.duplicates.toLocaleString()} duplicates, ${totals.skippedInvalid.toLocaleString()} not Nigerian numbers).`,
      );
      setRawNumbers('');
      setImportFile(null);
      if (fileInput.current) fileInput.current.value = '';
      await Promise.all([loadAll(), loadRecipients(selected.id)]);
    } catch (err: any) {
      if (totals.imported) toast.success(`${totals.imported.toLocaleString()} numbers were imported before it stopped; importing the file again skips them.`);
      toast.error(err?.message || 'Import failed.');
      await loadAll();
    } finally {
      setImportProgress(null);
      setBusy(false);
    }
  }

  async function handleDialNext() {
    if (!selected) return;
    setBusy(true);
    try {
      const res = await apiFetch(`/api/outreach/campaigns/${selected.id}/dial-next`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.message || 'Dial failed');
      if (data.status === 'dialled') {
        toast.success(`Queued call to ${data.phoneNumber} (${data.callId}).`);
      } else {
        toast.error(data.reason || `Status: ${data.status}`);
      }
      await Promise.all([loadAll(), loadRecipients(selected.id)]);
    } catch (err: any) {
      toast.error(err?.message || 'Could not place call.');
    } finally {
      setBusy(false);
    }
  }

  async function handleAddDnc(e: React.FormEvent) {
    e.preventDefault();
    if (!dncPhone.trim()) return;
    setBusy(true);
    try {
      const res = await apiFetch('/api/outreach/dnc', {
        method: 'POST',
        body: JSON.stringify({ phoneNumber: dncPhone.trim(), source: 'ncc_dnd', reason: dncReason.trim() }),
      });
      if (!res.ok) throw new Error(await res.text());
      toast.success('Added number to Do-Not-Call (DNC) table.');
      setDncPhone('');
      await loadAll();
      if (selected) await loadRecipients(selected.id);
    } catch (err: any) {
      toast.error(err?.message || 'Could not add DNC entry.');
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveDnc(id: string) {
    const res = await apiFetch(`/api/outreach/dnc/${id}`, { method: 'DELETE' });
    if (res.ok) {
      toast.success('Removed from DNC list.');
      await loadAll();
    }
  }

  if (loading) {
    return <div className="p-8 text-sm text-slate-500">Loading Outbound Citizen Outreach…</div>;
  }

  return (
    <div className="p-6 max-w-7xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <PhoneOutgoing className="w-6 h-6 text-emerald-600" />
            Outbound Civic Outreach
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Automated multilingual citizen calls over Alphatech SIP + Spitch Voice (English, Hausa, Yoruba, Igbo &amp; Pidgin) with instant opt-out and NCC quiet hours.
          </p>
        </div>
        <button
          onClick={() => void loadAll()}
          className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          <RefreshCw className="w-3.5 h-3.5" /> Refresh
        </button>
      </div>

      {/* Compliance & Bridge Status Strip */}
      {defaults && (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase text-slate-500">
              <Clock className="w-4 h-4 text-amber-500" /> Quiet Hours (WAT)
            </div>
            <div className="mt-2 text-sm font-medium">
              {defaults.compliance.currentlyWithinQuietHours ? (
                <span className="text-emerald-600 inline-flex items-center gap-1">
                  <CheckCircle2 className="w-4 h-4" /> Open for daytime calls ({defaults.compliance.quietHoursStart}:00–{defaults.compliance.quietHoursEnd}:00 WAT)
                </span>
              ) : (
                <span className="text-amber-600 inline-flex items-center gap-1">
                  <AlertTriangle className="w-4 h-4" /> {defaults.compliance.quietHoursReason}
                </span>
              )}
            </div>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase text-slate-500">
              <Globe className="w-4 h-4 text-blue-500" /> Supported Languages
            </div>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {defaults.languages.map((l) => (
                <span key={l.code} className="px-2 py-0.5 text-xs rounded-full bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 font-medium">
                  {l.label}
                </span>
              ))}
            </div>
          </div>

          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase text-slate-500">
              <ShieldAlert className="w-4 h-4 text-rose-500" /> Alphatech Bridge &amp; DNC
            </div>
            <div className="mt-2 text-sm">
              Bridge:{' '}
              <span className={defaults.bridge.bridgeReady ? 'text-emerald-600 font-semibold' : 'text-amber-600 font-semibold'}>
                {defaults.bridge.bridgeReady ? 'Connected' : 'Waiting for SIP bridge'}
              </span>{' '}
              · DNC entries: <strong>{dncList.length}</strong>
            </div>
            <div className="mt-1 text-xs text-slate-500">
              Lines: <strong>{defaults.bridge.activeCalls ?? 0}</strong> in use of <strong>{defaults.bridge.maxAtOnce ?? 1}</strong>
              {defaults.bridge.waitingCalls ? ` · ${defaults.bridge.waitingCalls} waiting` : ''} · Auto-dial:{' '}
              <span className={defaults.bridge.autoDialEnabled ? 'text-emerald-600 font-semibold' : 'text-amber-600 font-semibold'}>
                {defaults.bridge.autoDialEnabled ? 'On' : 'Off on the server (OUTREACH_AUTO_DIAL)'}
              </span>
            </div>
          </div>
        </div>
      )}

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Create & List Campaigns */}
        <div className="space-y-6">
          <form onSubmit={handleCreateCampaign} className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
            <h2 className="font-semibold text-sm flex items-center gap-2">
              <Plus className="w-4 h-4 text-emerald-600" /> New Outreach Campaign
            </h2>
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Campaign name"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
            />
            <div className="grid grid-cols-3 gap-2">
              <label className="text-xs text-slate-500">
                Calls/hr
                <input
                  type="number"
                  min={1}
                  max={defaults?.bridge.maxCallsPerHour ?? 2000}
                  value={newRate}
                  onChange={(e) => setNewRate(Number(e.target.value))}
                  className="mt-1 w-full px-2 py-1.5 text-sm rounded border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </label>
              <label className="text-xs text-slate-500">
                Start (WAT)
                <input
                  type="number"
                  min={7}
                  max={19}
                  value={newStartHour}
                  onChange={(e) => setNewStartHour(Number(e.target.value))}
                  className="mt-1 w-full px-2 py-1.5 text-sm rounded border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </label>
              <label className="text-xs text-slate-500">
                End (WAT)
                <input
                  type="number"
                  min={8}
                  max={21}
                  value={newEndHour}
                  onChange={(e) => setNewEndHour(Number(e.target.value))}
                  className="mt-1 w-full px-2 py-1.5 text-sm rounded border border-slate-200 dark:border-slate-700 bg-transparent"
                />
              </label>
            </div>
            <button
              type="submit"
              disabled={busy}
              className="w-full py-2 text-sm font-medium rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-50"
            >
              Create Campaign
            </button>
          </form>

          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2">
            <h2 className="font-semibold text-sm">Campaigns ({campaigns.length})</h2>
            {campaigns.length === 0 && <p className="text-xs text-slate-500">No campaigns yet.</p>}
            {campaigns.map((c) => (
              <button
                key={c.id}
                onClick={() => setSelectedId(c.id)}
                className={`w-full text-left p-3 rounded-lg border transition ${
                  c.id === selectedId
                    ? 'border-emerald-500 bg-emerald-50/50 dark:bg-emerald-950/30'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="font-medium text-sm truncate">{c.name}</span>
                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-slate-800">{c.status}</span>
                </div>
                <div className="text-xs text-slate-500 mt-1">
                  {(c._count?.recipients ?? 0).toLocaleString()} numbers · {c.maxCallsPerHour}/hr · {c.quietHoursStart}:00–{c.quietHoursEnd}:00 WAT
                </div>
              </button>
            ))}
          </div>

          {/* Do-Not-Call (DNC) Panel */}
          <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
            <h2 className="font-semibold text-sm flex items-center gap-2 text-rose-600">
              <ShieldAlert className="w-4 h-4" /> Do-Not-Call (DNC / NCC DND)
            </h2>
            <form onSubmit={handleAddDnc} className="space-y-2">
              <input
                type="text"
                value={dncPhone}
                onChange={(e) => setDncPhone(e.target.value)}
                placeholder="08031234567 or +234..."
                className="w-full px-3 py-1.5 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
              <input
                type="text"
                value={dncReason}
                onChange={(e) => setDncReason(e.target.value)}
                placeholder="Reason (e.g. NCC DND)"
                className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
              />
              <button
                type="submit"
                disabled={busy}
                className="w-full py-1.5 text-xs font-medium rounded-lg bg-rose-600 hover:bg-rose-700 text-white disabled:opacity-50"
              >
                Add to DNC Table
              </button>
            </form>
            <div className="max-h-48 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
              {dncList.map((d) => (
                <div key={d.id} className="py-2 flex items-center justify-between text-xs">
                  <div>
                    <div className="font-mono font-medium">{d.phoneNumber}</div>
                    <div className="text-slate-500">
                      {d.source} · {lagosDateTime(d.createdAt)}
                    </div>
                  </div>
                  <button onClick={() => void handleRemoveDnc(d.id)} className="text-slate-400 hover:text-rose-600" title="Remove">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Right 2 columns: Selected Campaign Controls, Import & Recipients */}
        <div className="lg:col-span-2 space-y-6">
          {selected ? (
            <>
              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="text-lg font-bold">{selected.name}</h2>
                    <p className="text-xs text-slate-500">
                      Randomized dialing: {selected.shuffleOrder ? 'On' : 'Off'} · Window: {selected.quietHoursStart}:00–{selected.quietHoursEnd}:00 WAT · Limit:{' '}
                      {selected.maxCallsPerHour} calls/hr
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => void handleToggleStatus(selected)}
                      disabled={busy}
                      className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg text-white ${
                        selected.status === 'ACTIVE' ? 'bg-amber-600 hover:bg-amber-700' : 'bg-emerald-600 hover:bg-emerald-700'
                      }`}
                    >
                      {selected.status === 'ACTIVE' ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      {selected.status === 'ACTIVE' ? 'Pause Auto-Dial' : 'Activate Auto-Dial'}
                    </button>
                    <button
                      onClick={() => void handleDialNext()}
                      disabled={busy}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 hover:opacity-90"
                    >
                      <PhoneOutgoing className="w-3.5 h-3.5" /> Dial Next Random Citizen
                    </button>
                  </div>
                </div>

                {/* Progress */}
                <CampaignProgress campaign={selected} lines={defaults?.bridge.maxAtOnce ?? 1} retryAfterMinutes={defaults?.bridge.retryAfterMinutes ?? 120} />

                {/* Bulk Import */}
                <form onSubmit={handleImportNumbers} className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                    <Upload className="w-3.5 h-3.5" /> Import citizen phone numbers
                  </label>
                  <p className="text-[11px] text-slate-500">
                    Upload a CSV file (from Excel: File → Save As → CSV) with a <code>phone</code> column and, if you have them, <code>name</code>,{' '}
                    <code>state</code>, <code>lga</code> and <code>language</code>. Any size: it is sent in parts of{' '}
                    {(defaults?.bridge.importBatchLimit ?? 5000).toLocaleString()}. Only Nigerian numbers are kept; numbers already in the campaign are skipped.
                  </p>
                  <input
                    ref={fileInput}
                    type="file"
                    accept=".csv,.txt,text/csv,text/plain"
                    onChange={(e) => setImportFile(e.target.files?.[0] ?? null)}
                    className="block w-full text-xs file:mr-3 file:px-3 file:py-1.5 file:rounded-lg file:border-0 file:bg-slate-100 dark:file:bg-slate-800 file:text-xs file:font-medium"
                  />
                  <textarea
                    rows={3}
                    value={rawNumbers}
                    onChange={(e) => setRawNumbers(e.target.value)}
                    disabled={!!importFile}
                    placeholder="Or paste numbers: 08031234567&#10;+2348098765432"
                    className="w-full p-2.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent disabled:opacity-50"
                  />
                  <div className="flex items-center gap-3">
                    <button
                      type="submit"
                      disabled={busy || (!rawNumbers.trim() && !importFile)}
                      className="px-4 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
                    >
                      Import &amp; Shuffle Numbers
                    </button>
                    {importProgress && (
                      <span className="text-xs text-slate-500" role="status">
                        Importing {importProgress.done.toLocaleString()} of {importProgress.total.toLocaleString()}…
                      </span>
                    )}
                  </div>
                </form>
              </div>

              {/* Verified Talking Points */}
              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
                <h3 className="text-sm font-semibold">Verified Talking Points (Strict No-Fabricated-Claims Guardrail)</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {(selected.scriptConfig?.talkingPoints ?? defaults?.talkingPoints ?? []).map((pt) => (
                    <div key={pt.id} className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
                      <div className="text-xs font-semibold text-emerald-700 dark:text-emerald-400">{pt.topic}</div>
                      <p className="text-xs text-slate-600 dark:text-slate-300 mt-1">{pt.summary}</p>
                    </div>
                  ))}
                </div>
              </div>

              {/* Recipients Table */}
              <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                <h3 className="text-sm font-semibold mb-3">Citizen Call Queue &amp; Outcomes (latest {recipients.length})</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="text-slate-500 border-b border-slate-200 dark:border-slate-800">
                      <tr>
                        <th className="py-2 pr-3">Phone</th>
                        <th className="py-2 pr-3">Status</th>
                        <th className="py-2 pr-3">Sentiment</th>
                        <th className="py-2 pr-3">Concerns</th>
                        <th className="py-2 pr-3">Attempts</th>
                        <th className="py-2">Last Called (WAT)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {recipients.map((r) => (
                        <tr key={r.id}>
                          <td className="py-2 pr-3 font-mono">{r.phoneNumber}</td>
                          <td className="py-2 pr-3 font-medium">{r.status}</td>
                          <td className="py-2 pr-3">{r.sentiment ?? '—'}</td>
                          <td className="py-2 pr-3">{r.concerns.length ? r.concerns.join(', ') : '—'}</td>
                          <td className="py-2 pr-3">{r.attempts}</td>
                          <td className="py-2">{r.lastCalledAt ? lagosDateTime(r.lastCalledAt) : '—'}</td>
                        </tr>
                      ))}
                      {recipients.length === 0 && (
                        <tr>
                          <td colSpan={6} className="py-6 text-center text-slate-500">
                            No recipients imported yet. Upload a CSV or paste Nigerian phone numbers above to populate the randomized queue.
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          ) : (
            <div className="p-8 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center text-sm text-slate-500">
              Create your first outreach campaign on the left to get started.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function CampaignProgress({ campaign, lines, retryAfterMinutes }: { campaign: OutreachCampaign; lines: number; retryAfterMinutes: number }) {
  const counts = campaign.counts ?? {};
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  if (!total) return null;
  const pending = counts.PENDING ?? 0;
  const reached = total - pending - (counts.DIALLING ?? 0);
  const percent = Math.min(100, Math.round((reached / total) * 1000) / 10);
  const windowHours = Math.max(1, campaign.quietHoursEnd - campaign.quietHoursStart);
  return (
    <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
        <span className="font-semibold text-slate-600 dark:text-slate-300">
          Progress: {reached.toLocaleString()} of {total.toLocaleString()} tried ({percent}%)
        </span>
        <span className="text-slate-500">
          First calls left: {pending.toLocaleString()} · Time left: {estimateLeft(pending, lines, campaign.maxCallsPerHour, windowHours)}
        </span>
      </div>
      <div className="h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100}>
        <div className="h-full bg-emerald-500 transition-all" style={{ width: `${percent}%` }} />
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {STATUS_LABELS.map((s) => (
          <div key={s.key} className="p-2 rounded-lg bg-slate-50 dark:bg-slate-800/60">
            <div className={`text-sm font-bold ${s.tone}`}>{(counts[s.key] ?? 0).toLocaleString()}</div>
            <div className="text-[11px] text-slate-500">{s.label}</div>
          </div>
        ))}
      </div>
      <p className="text-[11px] text-slate-500">
        Not answered and engaged numbers are tried again after {retryAfterMinutes >= 60 ? `${Math.round(retryAfterMinutes / 60)} h` : `${retryAfterMinutes} min`}, up to {campaign.maxAttempts} attempts in all.
      </p>
    </div>
  );
}
