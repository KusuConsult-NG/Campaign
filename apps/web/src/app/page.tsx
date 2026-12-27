"use client";
import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api, apiFetch } from '@/lib/api';
import { lagosTime, lagosToday } from '@/lib/lagos-time';
import { greetingName } from '@/lib/greeting-name';
import {
  PhoneOutgoing,
  BookOpen,
  ClipboardCheck,
  PhoneCall,
  Users,
  RefreshCw,
  ArrowRight,
  ShieldCheck,
  Clock,
  Radio,
  AlertTriangle,
  FileText,
} from 'lucide-react';

interface CampaignRow {
  id: string;
  name: string;
  status: string;
  maxCallsPerHour: number;
  quietHoursStart: number;
  quietHoursEnd: number;
  totalRecipients?: number;
  _count?: { recipients?: number };
  stats?: {
    total?: number;
    completed?: number;
    pending?: number;
    optedOut?: number;
  };
}

interface BridgeInfo {
  pipelineEnabled: boolean;
  bridgeReady: boolean;
  autoDialEnabled: boolean;
  maxAtOnce?: number;
  activeCalls?: number;
  waitingCalls?: number;
}

interface QuietInfo {
  allowed: boolean;
  reason?: string;
}

interface DocRow {
  id: string;
  title: string;
  status: string;
  chunkCount?: number;
}

interface CallRow {
  id: string;
  direction?: string;
  fromNumber?: string;
  toNumber?: string;
  status?: string;
  durationSeconds?: number;
  startedAt?: string;
}

const STATUS_STYLE: Record<string, string> = {
  ACTIVE: 'badge-green',
  DRAFT: 'badge-gray',
  PAUSED: 'badge-amber',
  COMPLETED: 'badge-blue',
};

export default function CampaignOverviewPage() {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [orgName, setOrgName] = useState('Campaign Operations');
  const [firstName, setFirstName] = useState('');
  const [campaigns, setCampaigns] = useState<CampaignRow[]>([]);
  const [bridge, setBridge] = useState<BridgeInfo | null>(null);
  const [quiet, setQuiet] = useState<QuietInfo | null>(null);
  const [dncCount, setDncCount] = useState<number | null>(null);
  const [docs, setDocs] = useState<DocRow[]>([]);
  const [calls, setCalls] = useState<CallRow[]>([]);

  const loadOverview = useCallback(async (isRefresh = false) => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('ace_token') : null;
    if (!token) {
      setLoading(false);
      return;
    }
    if (isRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      const [orgRes, defaultsRes, campaignsRes, dncRes, docsRes, callsRes] = await Promise.allSettled([
        apiFetch('/api/organizations/me').then((r) => (r.ok ? r.json() : null)),
        apiFetch('/api/outreach/defaults').then((r) => (r.ok ? r.json() : null)),
        apiFetch('/api/outreach/campaigns').then((r) => (r.ok ? r.json() : null)),
        apiFetch('/api/outreach/dnc').then((r) => (r.ok ? r.json() : null)),
        api.knowledge.getDocuments().catch(() => null),
        api.telephony.getCallLogs().catch(() => null),
      ]);

      if (orgRes.status === 'fulfilled' && orgRes.value?.name) {
        setOrgName(orgRes.value.name);
      }
      try {
        const u = JSON.parse(localStorage.getItem('ace_user') || 'null');
        if (u?.organizationName && !(orgRes.status === 'fulfilled' && orgRes.value?.name)) {
          setOrgName(u.organizationName);
        }
        if (u?.fullName) setFirstName(greetingName(String(u.fullName)));
      } catch {
        // ignore malformed session
      }

      if (defaultsRes.status === 'fulfilled' && defaultsRes.value) {
        setBridge(defaultsRes.value.bridge ?? null);
        setQuiet(defaultsRes.value.quietHours ?? null);
      }

      if (campaignsRes.status === 'fulfilled' && Array.isArray(campaignsRes.value)) {
        setCampaigns(campaignsRes.value);
      }

      if (dncRes.status === 'fulfilled' && Array.isArray(dncRes.value)) {
        setDncCount(dncRes.value.length);
      }

      if (docsRes.status === 'fulfilled' && docsRes.value) {
        const list = Array.isArray(docsRes.value) ? docsRes.value : docsRes.value.documents ?? [];
        setDocs(list);
      }

      if (callsRes.status === 'fulfilled' && callsRes.value) {
        const list = Array.isArray(callsRes.value) ? callsRes.value : callsRes.value.calls ?? callsRes.value.data ?? [];
        setCalls(list);
      }

      const anyFailed =
        defaultsRes.status === 'rejected' && campaignsRes.status === 'rejected';
      setError(anyFailed ? 'Could not reach the campaign server. Check System Health or try again.' : null);
    } catch (err: any) {
      setError(err?.message || 'Could not load campaign overview.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadOverview(false);
  }, [loadOverview]);

  const totalNumbers = campaigns.reduce(
    (sum, c) => sum + (c.stats?.total ?? c.totalRecipients ?? c._count?.recipients ?? 0),
    0
  );
  const activeCampaigns = campaigns.filter((c) => c.status === 'ACTIVE').length;
  const totalChunks = docs.reduce((sum, d) => sum + (d.chunkCount ?? 0), 0);
  const today = lagosToday(Date.now());

  if (loading) {
    return (
      <div className="max-w-6xl mx-auto space-y-6 animate-pulse">
        <div className="h-14 rounded-xl bg-stone-200 dark:bg-surface-raised" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="h-24 rounded-xl bg-stone-200 dark:bg-surface-raised" />
          <div className="h-24 rounded-xl bg-stone-200 dark:bg-surface-raised" />
          <div className="h-24 rounded-xl bg-stone-200 dark:bg-surface-raised" />
        </div>
        <div className="h-56 rounded-xl bg-stone-200 dark:bg-surface-raised" />
      </div>
    );
  }

  return (
    <div className="max-w-6xl mx-auto space-y-8 pb-12">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-[#e2dfd7] dark:border-surface-border pb-5">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#111816] dark:text-white">
            {orgName}
          </h1>
          <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
            {firstName ? `Welcome back, ${firstName} · ` : ''}{today} · Multilingual voice outreach across English, Hausa, Yoruba, Igbo, and Pidgin
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={() => void loadOverview(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium border border-[#d4d0c5] dark:border-surface-border bg-white dark:bg-surface-card text-slate-700 dark:text-slate-200 hover:bg-[#eeece6] dark:hover:bg-surface-raised transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          <Link
            href="/knowledge"
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-sm font-medium border border-[#d4d0c5] dark:border-surface-border bg-white dark:bg-surface-card text-slate-800 dark:text-slate-100 hover:bg-[#eeece6] dark:hover:bg-surface-raised transition-colors"
          >
            <BookOpen className="w-4 h-4 text-brand-700 dark:text-brand-300" />
            <span>Knowledge Base</span>
          </Link>
          <Link
            href="/outreach"
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-brand-600 hover:bg-brand-700 text-white transition-colors"
          >
            <PhoneOutgoing className="w-4 h-4" />
            <span>Open Outbound Dialer</span>
          </Link>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-3 p-4 rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 text-sm text-amber-900 dark:text-amber-200"
        >
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Operational Status Strip */}
      <section aria-label="Voice line and compliance status" className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="card-base p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              SIP Voice Bridge
            </span>
            <Radio className="w-4 h-4 text-brand-700 dark:text-brand-300" />
          </div>
          <div>
            <div className="flex items-baseline gap-2">
              <span className="text-lg font-semibold text-[#111816] dark:text-white">
                {bridge?.bridgeReady ? 'Connected' : bridge ? 'Standby' : 'Checking…'}
              </span>
              {bridge && (
                <span className={bridge.bridgeReady ? 'badge-green' : 'badge-amber'}>
                  {bridge.autoDialEnabled ? 'Auto-dial on' : 'Manual only'}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 tabular-nums">
              {bridge
                ? `${bridge.activeCalls ?? 0} of ${bridge.maxAtOnce ?? 1} concurrent lines in use`
                : 'Connecting to SIP bridge'}
            </p>
          </div>
        </div>

        <div className="card-base p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              Calling Window (WAT)
            </span>
            <Clock className="w-4 h-4 text-brand-700 dark:text-brand-300" />
          </div>
          <div>
            <div className="flex items-baseline gap-2">
              <span className="text-lg font-semibold text-[#111816] dark:text-white">
                {quiet ? (quiet.allowed ? 'Open for calls' : 'Quiet hours') : '—'}
              </span>
              {quiet && (
                <span className={quiet.allowed ? 'badge-green' : 'badge-amber'}>
                  {quiet.allowed ? 'Active' : 'Paused'}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              {quiet?.reason || 'Monday – Saturday, 08:00 – 20:00 WAT'}
            </p>
          </div>
        </div>

        <div className="card-base p-4 flex flex-col justify-between gap-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
              Do-Not-Call &amp; Reach
            </span>
            <ShieldCheck className="w-4 h-4 text-brand-700 dark:text-brand-300" />
          </div>
          <div>
            <div className="flex items-baseline gap-2 tabular-nums">
              <span className="text-lg font-semibold text-[#111816] dark:text-white">
                {totalNumbers.toLocaleString()} queued
              </span>
              <span className="text-xs text-slate-600 dark:text-slate-400">
                · {dncCount === null ? '—' : `${dncCount.toLocaleString()} on DNC`}
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 tabular-nums">
              {campaigns.length} {campaigns.length === 1 ? 'campaign' : 'campaigns'} ({activeCampaigns} active)
            </p>
          </div>
        </div>
      </section>

      {/* Campaigns Table */}
      <section aria-label="Outreach campaigns" className="card-base overflow-hidden">
        <div className="px-5 py-4 border-b border-[#e2dfd7] dark:border-surface-border flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#111816] dark:text-white">
              Outreach Campaigns
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
              Select a campaign in Outbound Calls to import citizen CSVs, edit talking points, or place calls.
            </p>
          </div>
          <Link
            href="/outreach"
            className="text-xs font-semibold text-brand-700 dark:text-brand-300 hover:underline inline-flex items-center gap-1 shrink-0"
          >
            <span>Manage all</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {campaigns.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm font-medium text-slate-800 dark:text-slate-200">
              No outreach campaigns created yet.
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
              Create a campaign and upload your verified number list on the Outbound Calls page.
            </p>
            <Link
              href="/outreach"
              className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold bg-brand-600 hover:bg-brand-700 text-white transition-colors"
            >
              <PhoneOutgoing className="w-4 h-4" />
              <span>Create first campaign</span>
            </Link>
          </div>
        ) : (
          <div className="table-responsive">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#e2dfd7] dark:border-surface-border text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400 bg-[#f6f5f1]/60 dark:bg-surface-raised/40">
                  <th className="py-3 px-5">Campaign</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Numbers</th>
                  <th className="py-3 px-4 text-right">Pace</th>
                  <th className="py-3 px-4">Window (WAT)</th>
                  <th className="py-3 px-5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e2dfd7] dark:divide-surface-border text-sm">
                {campaigns.map((c) => {
                  const count = c.stats?.total ?? c.totalRecipients ?? c._count?.recipients ?? 0;
                  return (
                    <tr
                      key={c.id}
                      className="hover:bg-[#f6f5f1]/50 dark:hover:bg-surface-raised/30 transition-colors"
                    >
                      <td className="py-3.5 px-5 font-medium text-[#111816] dark:text-white">
                        {c.name}
                      </td>
                      <td className="py-3.5 px-4">
                        <span className={STATUS_STYLE[c.status] ?? 'badge-gray'}>{c.status}</span>
                      </td>
                      <td className="py-3.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">
                        {count.toLocaleString()}
                      </td>
                      <td className="py-3.5 px-4 text-right tabular-nums text-slate-700 dark:text-slate-300">
                        {c.maxCallsPerHour}/hr
                      </td>
                      <td className="py-3.5 px-4 tabular-nums text-slate-600 dark:text-slate-400">
                        {String(c.quietHoursStart).padStart(2, '0')}:00 – {String(c.quietHoursEnd).padStart(2, '0')}:00
                      </td>
                      <td className="py-3.5 px-5 text-right">
                        <Link
                          href="/outreach"
                          className="text-xs font-semibold text-brand-700 dark:text-brand-300 hover:underline inline-flex items-center gap-1"
                        >
                          <span>Open</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Operational Desk: Recent Calls + Verified Knowledge Base */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Recent Calls */}
        <section aria-label="Recent voice calls" className="card-base overflow-hidden flex flex-col">
          <div className="px-5 py-4 border-b border-[#e2dfd7] dark:border-surface-border flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#111816] dark:text-white">Recent Calls</h2>
            <Link
              href="/call-review"
              className="text-xs font-semibold text-brand-700 dark:text-brand-300 hover:underline inline-flex items-center gap-1"
            >
              <span>Review recordings</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
          <div className="divide-y divide-[#e2dfd7] dark:divide-surface-border flex-1">
            {calls.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-sm font-medium text-slate-700 dark:text-slate-300">No calls recorded yet</p>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-1">
                  Once you place a test call or start a campaign, call logs and recordings will appear here.
                </p>
              </div>
            ) : (
              calls.slice(0, 6).map((c) => {
                const dur = c.durationSeconds ?? 0;
                const callLine = `${c.direction === 'OUTBOUND' ? `To ${c.toNumber || 'an unknown number'}` : `From ${c.fromNumber || 'a withheld number'}`} · ${Math.floor(dur / 60)}m ${dur % 60}s`;
                return (
                  <div key={c.id} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#111816] dark:text-white tabular-nums truncate">
                        {callLine}
                      </p>
                      <p className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                        {c.direction === 'OUTBOUND' ? 'Outbound' : 'Inbound'} · {c.startedAt ? lagosTime(c.startedAt) : '—'}
                      </p>
                    </div>
                    <span className={c.status === 'COMPLETED' ? 'badge-green' : 'badge-gray'}>
                      {c.status || 'LOGGED'}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </section>

        {/* Knowledge Base & Quick Desk Links */}
        <section aria-label="Knowledge base and desk shortcuts" className="space-y-6">
          <div className="card-base overflow-hidden">
            <div className="px-5 py-4 border-b border-[#e2dfd7] dark:border-surface-border flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-[#111816] dark:text-white">
                  Verified Knowledge Base
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
                  {docs.length} {docs.length === 1 ? 'document' : 'documents'} · {totalChunks.toLocaleString()} indexed passages
                </p>
              </div>
              <Link
                href="/knowledge"
                className="text-xs font-semibold text-brand-700 dark:text-brand-300 hover:underline inline-flex items-center gap-1"
              >
                <span>Manage</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </Link>
            </div>
            <div className="divide-y divide-[#e2dfd7] dark:divide-surface-border">
              {docs.length === 0 ? (
                <div className="p-6 text-center text-xs text-slate-600 dark:text-slate-400">
                  No documents indexed yet. Upload verified policy documents on the Knowledge Base page.
                </div>
              ) : (
                docs.slice(0, 4).map((d) => (
                  <div key={d.id} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileText className="w-4 h-4 text-brand-700 dark:text-brand-300 shrink-0" />
                      <span className="text-sm font-medium text-[#111816] dark:text-white truncate">
                        {d.title}
                      </span>
                    </div>
                    <span className="text-xs text-slate-600 dark:text-slate-400 tabular-nums shrink-0">
                      {d.chunkCount ?? 0} chunks
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Link
              href="/call-review"
              className="card-base p-4 hover:border-brand-600/40 dark:hover:border-brand-400/40 transition-colors flex items-center gap-3"
            >
              <ClipboardCheck className="w-4 h-4 text-brand-700 dark:text-brand-300 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#111816] dark:text-white">Call Review</p>
                <p className="text-xs text-slate-600 dark:text-slate-400 truncate">Listen &amp; audit transcripts</p>
              </div>
            </Link>
            <Link
              href="/callbacks"
              className="card-base p-4 hover:border-brand-600/40 dark:hover:border-brand-400/40 transition-colors flex items-center gap-3"
            >
              <PhoneCall className="w-4 h-4 text-brand-700 dark:text-brand-300 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#111816] dark:text-white">Callbacks</p>
                <p className="text-xs text-slate-600 dark:text-slate-400 truncate">Scheduled follow-ups</p>
              </div>
            </Link>
            <Link
              href="/crm"
              className="card-base p-4 hover:border-brand-600/40 dark:hover:border-brand-400/40 transition-colors flex items-center gap-3"
            >
              <Users className="w-4 h-4 text-brand-700 dark:text-brand-300 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#111816] dark:text-white">Contacts</p>
                <p className="text-xs text-slate-600 dark:text-slate-400 truncate">Citizen directory</p>
              </div>
            </Link>
            <Link
              href="/telephony"
              className="card-base p-4 hover:border-brand-600/40 dark:hover:border-brand-400/40 transition-colors flex items-center gap-3"
            >
              <Radio className="w-4 h-4 text-brand-700 dark:text-brand-300 shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-semibold text-[#111816] dark:text-white">Phone Line</p>
                <p className="text-xs text-slate-600 dark:text-slate-400 truncate">SIP trunk &amp; call logs</p>
              </div>
            </Link>
          </div>
        </section>
      </div>
    </div>
  );
}
