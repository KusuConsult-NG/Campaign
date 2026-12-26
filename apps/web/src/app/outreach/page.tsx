"use client";

import React, { useCallback, useEffect, useState } from 'react';
import { apiFetch } from '@/lib/api';
import { useToast } from '@/components/ui/Toast';
import { lagosDateTime } from '@/lib/lagos-time';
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
    campaignLabel?: string;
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
  };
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
    if (!selected || !rawNumbers.trim()) return;
    setBusy(true);
    try {
      const res = await apiFetch(`/api/outreach/campaigns/${selected.id}/recipients`, {
        method: 'POST',
        body: JSON.stringify({ rawText: rawNumbers }),
      });
      if (!res.ok) throw new Error(await res.text());
      const result = await res.json();
      toast.success(
        `Imported ${result.imported} numbers (${result.skippedDnd} DNC-skipped, ${result.duplicates} duplicates, ${result.skippedInvalid} invalid).`,
      );
      setRawNumbers('');
      await Promise.all([loadAll(), loadRecipients(selected.id)]);
    } catch (err: any) {
      toast.error(err?.message || 'Import failed.');
    } finally {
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
                  max={500}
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
                  {c._count?.recipients ?? 0} numbers · {c.maxCallsPerHour}/hr · {c.quietHoursStart}:00–{c.quietHoursEnd}:00 WAT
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

                {/* Bulk Import */}
                <form onSubmit={handleImportNumbers} className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <label className="text-xs font-semibold text-slate-600 dark:text-slate-300 flex items-center gap-1.5">
                    <Upload className="w-3.5 h-3.5" /> Bulk Import Citizen Phone Numbers (one per line or comma-separated)
                  </label>
                  <textarea
                    rows={3}
                    value={rawNumbers}
                    onChange={(e) => setRawNumbers(e.target.value)}
                    placeholder="08031234567&#10;+2348098765432"
                    className="w-full p-2.5 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-transparent"
                  />
                  <button
                    type="submit"
                    disabled={busy || !rawNumbers.trim()}
                    className="px-4 py-1.5 text-xs font-medium rounded-lg bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
                  >
                    Import &amp; Shuffle Numbers
                  </button>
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
                <h3 className="text-sm font-semibold mb-3">Citizen Call Queue &amp; Outcomes ({recipients.length})</h3>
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
                            No recipients imported yet. Paste Nigerian phone numbers above to populate the randomized queue.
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
