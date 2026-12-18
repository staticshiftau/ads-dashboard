'use client';

import { useState, useEffect, useRef, use } from 'react';
import { apiFetch } from '@/lib/apiFetch';
import Link from 'next/link';
import { getClient } from '@/lib/clients';
import MetricCard from '@/components/MetricCard';
import AdTable from '@/components/AdTable';
import { matchLeadsToAds } from '@/lib/adGroups';
import { clientPageReplacement } from '@/lib/report';
import { summarisePipeline, meetingBreakdown } from '@/lib/pipeline';
import LostMeetingsLine from '@/components/LostMeetingsLine';
import CampaignTable from '@/components/CampaignTable';
import SpendLeadsChart from '@/components/SpendLeadsChart';
import PipelineFunnel from '@/components/PipelineFunnel';
import LeadsTable from '@/components/LeadsTable';
import LeadsMeetingsChart from '@/components/LeadsMeetingsChart';
import CampaignNotes from '@/components/CampaignNotes';
import CampaignVerdict from '@/components/CampaignVerdict';
import ClientSettings from '@/components/ClientSettings';

// "All" on the date picker is also 365 days.
const HISTORY_DAYS = 365;

export default function ClientPage({ params }) {
  const { slug } = use(params);
  const clientConfig = getClient(slug);
  const clientName = clientConfig?.name || slug;

  const [data, setData] = useState(null);
  const [leadsData, setLeadsData] = useState(null);
  const [verdicts, setVerdicts] = useState(null);
  const [verdictsLoading, setVerdictsLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [days, setDays] = useState(30);
  const [view, setView] = useState('overview'); // 'overview' | 'campaigns' | 'pipeline' | 'ads'
  const [qualFilter, setQualFilter] = useState('all'); // 'all' | 'qualified' | 'non-qualified'
  const [showZeroLeadAds, setShowZeroLeadAds] = useState(false);
  // Held here, not in the table, so it survives a change of date range or tab.
  const [adLevel, setAdLevel] = useState('ads'); // 'ads' | 'copyFormat' | 'copy'
  // The last 12 months of ads and leads, whatever the date picker says. "Need Replacement"
  // is judged on an ad's whole run. { status: 'loading' | 'ok' | 'error', ads, leads }
  const [history, setHistory] = useState({ status: 'loading' });
  const [lastUpdated, setLastUpdated] = useState(null);

  // Custom date range
  const [dateMode, setDateMode] = useState('preset'); // 'preset' | 'custom'
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');

  useEffect(() => {
    fetchData();
  }, [slug, days, dateMode, customFrom, customTo]);

  const historyFor = useRef(null);

  // Loads on its own so a slow 12-month read never holds up the page. A failed read is
  // an error, never "no ads need replacing".
  async function fetchHistory() {
    setHistory({ status: 'loading' });
    try {
      const q = `client=${slug}&days=${HISTORY_DAYS}&t=${Date.now()}`;
      const [adsRes, leadsRes] = await Promise.all([
        apiFetch(`/api/campaigns?${q}`, { cache: 'no-store' }),
        apiFetch(`/api/leads?${q}`, { cache: 'no-store' }),
      ]);
      if (!adsRes.ok || !leadsRes.ok) throw new Error('history unavailable');
      const adsJson = await adsRes.json();
      const leadsJson = await leadsRes.json();
      if (adsJson.metaStatus === 'error' || leadsJson.tabStatus?.[slug] !== 'ok') {
        throw new Error('history unavailable');
      }
      setHistory({ status: 'ok', ads: adsJson.ads || [], leads: leadsJson.leads || [] });
    } catch {
      setHistory({ status: 'error' });
    }
  }

  function rangeParams() {
    let params = `client=${slug}&t=${Date.now()}`;
    if (dateMode === 'custom' && customFrom && customTo) {
      params += `&since=${customFrom}&until=${customTo}`;
    } else {
      params += `&days=${days}`;
    }
    return params;
  }

  // Verdicts load on their own so a slow or failed verdict never blocks the page.
  // `fresh` skips the Meta status cache (Refresh button, or after saving targets).
  async function fetchVerdicts(fresh = false) {
    setVerdictsLoading(true);
    try {
      const res = await apiFetch(`/api/verdicts?${rangeParams()}${fresh ? '&fresh=1' : ''}`, { cache: 'no-store' });
      setVerdicts(res.ok ? await res.json() : { state: 'meta_unavailable' });
    } catch {
      setVerdicts({ state: 'meta_unavailable' });
    } finally {
      setVerdictsLoading(false);
    }
  }

  async function fetchData(fresh = false) {
    setLoading(true);
    setError(null);
    setVerdicts(null);
    fetchVerdicts(fresh === true);
    try {
      const params = rangeParams();

      const [adsRes, leadsRes] = await Promise.all([
        apiFetch(`/api/campaigns?${params}`, { cache: 'no-store' }),
        apiFetch(`/api/leads?${params}`, { cache: 'no-store' }),
      ]);

      if (!adsRes.ok) throw new Error('Failed to fetch ads data');
      const adsJson = await adsRes.json();
      setData(adsJson);

      // Read the 12-month history once per client (and again on Refresh), and only when
      // something is running: with no active ad there is nothing to replace.
      if (historyFor.current !== slug || fresh === true) {
        historyFor.current = slug;
        if ((adsJson.summary?.activeAds || 0) > 0) fetchHistory();
        else setHistory({ status: 'ok', ads: [], leads: [] });
      }

      if (leadsRes.ok) {
        const leadsJson = await leadsRes.json();
        setLeadsData(leadsJson);
      } else {
        // Do not keep the previous range's leads on screen as if they were current.
        setLeadsData(null);
      }
      setLastUpdated(new Date());
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  const summary = data?.summary;
  const rawAds = data?.ads || [];
  const rawRows = data?.rawRows || [];
  const pipeline = leadsData?.pipeline;
  const leads = leadsData?.leads || [];

  // --- Sheet = source of truth for leads ---
  // --- Meta API = source of truth for spend, impressions, clicks, statuses, campaign and ad set ---

  // Each tracker lead goes to one Meta ad, or to `unmatchedLeads`. Never to two.
  // The rules and the reasons are in src/lib/adGroups.js.
  const { ads, unmatched: unmatchedLeads } = matchLeadsToAds(rawAds, leads);

  // Campaign pipeline stats from sheet (grouped by sheet's campaign_name)
  const campaignPipelineStats = {};
  leads.forEach((lead) => {
    const campaignName = lead.campaignName || 'Unknown';
    if (!campaignPipelineStats[campaignName]) {
      campaignPipelineStats[campaignName] = {
        campaignName,
        leads: 0,
        qualifiedLeads: 0,
        pickedUp: 0,
        meetingsBooked: 0,
        qualifiedMeetings: 0,
        strategyCalls: 0,
        closed: 0,
      };
    }
    campaignPipelineStats[campaignName].leads++;
    if (lead.qualified) campaignPipelineStats[campaignName].qualifiedLeads++;
    if (lead.pickedUp) campaignPipelineStats[campaignName].pickedUp++;
    if (lead.meetingBooked) campaignPipelineStats[campaignName].meetingsBooked++;
    if (lead.qualifiedMeeting) campaignPipelineStats[campaignName].qualifiedMeetings++;
    if (lead.strategyCall) campaignPipelineStats[campaignName].strategyCalls++;
    if (lead.closed) campaignPipelineStats[campaignName].closed++;
  });

  // Split ads into performing vs not
  const leadAds = ads.filter((a) => a.totalLeads > 0);
  // "Need Replacement" is only ads still running that have spent more than double the
  // cost-per-lead target since their last lead. Paused ads and ads that have barely
  // spent are left out; an ad with earlier leads that has gone quiet is included.
  // It reads the ad's whole run (last 12 months), NOT the date picker (Karl, 2026-11-19),
  // and waits for the targets so nothing is flagged against a made-up number.
  // The rule itself is in src/lib/report.js, so a plain Node job judges the same way.
  const { replaceFloor, replaceState, zeroLeadAds, targetState, defaultCpl } = clientPageReplacement({ history, verdicts });
  const replaceDefaultNote =
    targetState === 'not_set'
      ? `, no cost-per-lead target set, so the $${defaultCpl} default is used`
      : targetState === 'not_read'
        ? `, the targets could not be read just now, so the $${defaultCpl} default is used`
        : '';

  // Apply qualified filter to leads
  const filteredLeads = leads.filter((l) => {
    if (qualFilter === 'qualified') return l.qualified;
    if (qualFilter === 'non-qualified') return !l.qualified;
    return true;
  });

  // Pipeline for the filtered leads, from the same summariser the server uses.
  const filteredPipeline = qualFilter === 'all' ? pipeline : summarisePipeline(filteredLeads);

  // "6 held or upcoming, 1 no-show, 1 cancelled, 12% of leads"
  const meetingsSubtext = [
    meetingBreakdown(pipeline),
    pipeline?.total > 0
      ? `${(((pipeline?.meetingsBooked || 0) / pipeline.total) * 100).toFixed(0)}% of leads`
      : '',
  ]
    .filter(Boolean)
    .join(', ');

  // Date display
  const dateRangeLabel = (() => {
    if (dateMode === 'custom' && customFrom && customTo) {
      const fmt = (d) => new Date(d + 'T00:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
      return `${fmt(customFrom)} – ${fmt(customTo)} · Custom range`;
    }
    if (summary?.dateRange) {
      return `Data from ${summary.dateRange.from} to ${summary.dateRange.to}`;
    }
    return null;
  })();

  // Qualified filter component
  const QualFilter = () => (
    <div className="flex rounded-lg overflow-hidden" style={{ border: '1px solid var(--color-border)' }}>
      {[
        { label: 'All', value: 'all' },
        { label: 'Qualified', value: 'qualified' },
        { label: 'Non-Qualified', value: 'non-qualified' },
      ].map((opt) => (
        <button
          key={opt.value}
          onClick={() => setQualFilter(opt.value)}
          className="px-3 py-1.5 text-xs font-medium transition-colors"
          style={{
            background: qualFilter === opt.value ? 'var(--color-accent)' : 'transparent',
            color: qualFilter === opt.value ? 'white' : 'var(--color-text-muted)',
          }}
        >
          {opt.label}
        </button>
      ))}
    </div>
  );

  return (
    <div>
      {/* Breadcrumb + Header */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between mb-6 gap-4">
        <div>
          <Link
            href="/"
            className="text-xs flex items-center gap-1 mb-2 hover:underline"
            style={{ color: 'var(--color-accent-light)' }}
          >
            &larr; All Clients
          </Link>
          <h1 className="text-xl font-bold tracking-tight">
            {clientName}
          </h1>
          {dateRangeLabel && (
            <p
              className="text-xs mt-1"
              style={{ color: 'var(--color-text-muted)' }}
            >
              {dateRangeLabel}
            </p>
          )}
          {lastUpdated && (
            <div className="flex items-center gap-3 mt-0.5">
              <p
                className="text-xs"
                style={{ color: 'var(--color-text-muted)' }}
              >
                Last updated: {lastUpdated.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', hour12: true })}
              </p>
              {data?.metaStatus && (
                <div className="flex items-center gap-1">
                  <span
                    className="w-1.5 h-1.5 rounded-full inline-block"
                    style={{
                      background: data.metaStatus === 'ok' ? 'var(--color-green)' : 'var(--color-red)',
                    }}
                  />
                  <span className="text-[10px]" style={{ color: data.metaStatus === 'ok' ? 'var(--color-green)' : 'var(--color-red)' }}>
                    {data.metaStatus === 'ok' ? 'Meta connected' : 'Meta sync failed'}
                  </span>
                </div>
              )}
            </div>
          )}
        </div>
        <div className="flex items-center gap-3 flex-wrap">
          {/* Preset time range */}
          <div className="flex rounded-lg overflow-hidden" style={{ border: '1px solid var(--color-border)' }}>
            {[
              { label: '3d', value: 3 },
              { label: '7d', value: 7 },
              { label: '14d', value: 14 },
              { label: '30d', value: 30 },
              { label: '90d', value: 90 },
              { label: 'All', value: 365 },
            ].map((opt) => (
              <button
                key={opt.value}
                onClick={() => {
                  setDateMode('preset');
                  setDays(opt.value);
                }}
                className="px-3 py-1.5 text-xs font-medium transition-colors"
                style={{
                  background:
                    dateMode === 'preset' && days === opt.value ? 'var(--color-accent)' : 'transparent',
                  color:
                    dateMode === 'preset' && days === opt.value ? 'white' : 'var(--color-text-muted)',
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {/* Custom date range */}
          <div className="flex items-center gap-1.5">
            <input
              type="date"
              value={customFrom}
              onChange={(e) => {
                setCustomFrom(e.target.value);
                if (e.target.value && customTo) setDateMode('custom');
              }}
              className="px-2 py-1.5 text-xs rounded-lg cursor-pointer"
              style={{
                background: 'var(--color-bg-card)',
                border: `1px solid ${dateMode === 'custom' ? 'var(--color-accent)' : 'var(--color-border)'}`,
                color: 'var(--color-text)',
                outline: 'none',
                colorScheme: 'dark',
              }}
            />
            <span className="text-xs" style={{ color: 'var(--color-text-muted)' }}>to</span>
            <input
              type="date"
              value={customTo}
              onChange={(e) => {
                setCustomTo(e.target.value);
                if (customFrom && e.target.value) setDateMode('custom');
              }}
              className="px-2 py-1.5 text-xs rounded-lg cursor-pointer"
              style={{
                background: 'var(--color-bg-card)',
                border: `1px solid ${dateMode === 'custom' ? 'var(--color-accent)' : 'var(--color-border)'}`,
                color: 'var(--color-text)',
                outline: 'none',
                colorScheme: 'dark',
              }}
            />
          </div>

          {/* View toggle */}
          <div className="flex rounded-lg overflow-hidden" style={{ border: '1px solid var(--color-border)' }}>
            {[
              { label: 'Overview', value: 'overview' },
              { label: 'Campaigns', value: 'campaigns' },
              { label: 'Pipeline', value: 'pipeline' },
              { label: 'All Ads', value: 'ads' },
            ].map((opt) => (
              <button
                key={opt.value}
                onClick={() => setView(opt.value)}
                className="px-3 py-1.5 text-xs font-medium transition-colors"
                style={{
                  background: view === opt.value ? 'var(--color-accent)' : 'transparent',
                  color: view === opt.value ? 'white' : 'var(--color-text-muted)',
                }}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            onClick={() => fetchData(true)}
            className="px-3 py-1.5 text-xs font-medium rounded-lg transition-colors"
            style={{
              border: '1px solid var(--color-border)',
              color: 'var(--color-text-muted)',
            }}
          >
            Refresh
          </button>
        </div>
      </div>

      {/* Loading */}
      {loading && (
        <div className="flex flex-col items-center justify-center py-20">
          <div className="loading-pulse text-lg mb-2">Loading...</div>
        </div>
      )}

      {/* Error */}
      {error && !loading && (
        <div
          className="glass-card p-6 text-center"
          style={{ borderColor: 'var(--color-red)' }}
        >
          <div className="text-sm mb-2" style={{ color: 'var(--color-red)' }}>
            {error}
          </div>
          <button
            onClick={fetchData}
            className="px-4 py-2 text-xs font-medium rounded-lg mt-2 transition-colors"
            style={{
              background: 'var(--color-accent)',
              color: 'white',
            }}
          >
            Try Again
          </button>
        </div>
      )}

      {/* Data */}
      {!loading && !error && data && (
        <>
          {/* Metric Cards — always visible */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 2xl:grid-cols-9 gap-3 mb-6">
            <MetricCard
              label="Total Spend"
              value={`$${summary?.totalSpend?.toFixed(2) || '0'}`}
            />
            <MetricCard
              label="Qualified Leads"
              value={pipeline?.qualifiedLeads || 0}
              subtext={`${pipeline?.total || 0} total`}
              color={
                pipeline?.qualifiedLeads > 0
                  ? 'var(--color-green)'
                  : 'var(--color-red)'
              }
            />
            <MetricCard
              label="CPL (Qualified)"
              value={pipeline?.qualifiedLeads > 0 && summary?.totalSpend > 0 ? `$${(summary.totalSpend / pipeline.qualifiedLeads).toFixed(2)}` : '-'}
            />
            <MetricCard
              label="Meetings Booked"
              info
              value={pipeline?.meetingsBooked || 0}
              subtext={meetingsSubtext || undefined}
              color={
                pipeline?.meetingsBooked > 0
                  ? 'var(--color-orange)'
                  : 'var(--color-text-muted)'
              }
            />
            <MetricCard
              label="Qualified Meetings"
              info
              value={pipeline?.qualifiedMeetings || 0}
              subtext={`${pipeline?.unqualifiedMeetings || 0} unqualified`}
              color={
                pipeline?.qualifiedMeetings > 0
                  ? 'var(--color-orange)'
                  : 'var(--color-text-muted)'
              }
            />
            <MetricCard
              label="Cost / Qual. Meeting"
              value={
                pipeline?.qualifiedMeetings > 0 && summary?.totalSpend > 0
                  ? `$${(summary.totalSpend / pipeline.qualifiedMeetings).toFixed(2)}`
                  : '-'
              }
              color="var(--color-orange)"
            />
            <MetricCard
              label="Link Clicks"
              value={summary?.totalLinkClicks?.toLocaleString() || 0}
            />
            <MetricCard
              label="Impressions"
              value={summary?.totalImpressions?.toLocaleString() || 0}
            />
            <MetricCard
              label="Active Ads"
              value={summary?.activeAds ?? summary?.uniqueAds ?? 0}
              subtext={
                zeroLeadAds.length > 0
                  ? `${zeroLeadAds.length} need attention`
                  : undefined
              }
            />
          </div>

          <LostMeetingsLine summary={pipeline} />

          <CampaignVerdict report={verdicts} loading={verdictsLoading} />
          <ClientSettings slug={slug} onSaved={() => fetchVerdicts(true)} />

          {/* Overview View — original layout */}
          {view === 'overview' && (
            <>
              {/* Pipeline Funnel + Ad Status side by side */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
                <PipelineFunnel
                  pipeline={pipeline}
                  totalSpend={summary?.totalSpend}
                />
                <div className="grid grid-cols-1 gap-4">
                  {/* Ads Getting Leads */}
                  <div
                    className="glass-card p-4"
                    style={{
                      borderColor:
                        leadAds.length > 0
                          ? 'rgba(34,197,94,0.3)'
                          : 'var(--color-border)',
                    }}
                  >
                    <div className="flex items-center gap-2 mb-3">
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ background: 'var(--color-green)' }}
                      />
                      <h3 className="text-sm font-semibold">
                        Generating Leads ({leadAds.length})
                      </h3>
                    </div>
                    {leadAds.length > 0 ? (
                      <div className="space-y-2">
                        {leadAds.map((ad, i) => (
                          <div
                            key={i}
                            className="flex items-center justify-between gap-3 text-xs p-2 rounded"
                            style={{ background: 'rgba(34,197,94,0.08)' }}
                          >
                            <span className="break-words min-w-0">
                              {ad.adName}
                              {ad.adSetName && (
                                <span className="block text-[10px]" style={{ color: 'var(--color-text-muted)' }}>
                                  Ad set: {ad.adSetName}
                                </span>
                              )}
                            </span>
                            <div className="flex items-center gap-3 shrink-0 whitespace-nowrap">
                              <span style={{ color: 'var(--color-green)' }}>
                                {ad.totalLeads} leads
                              </span>
                              {ad.meetings > 0 && (
                                <span style={{ color: 'var(--color-orange)' }}>
                                  {ad.meetings} meetings
                                </span>
                              )}
                              <span style={{ color: 'var(--color-text-muted)' }}>
                                ${ad.cpl.toFixed(2)} CPL
                              </span>
                              {ad.costPerMeeting > 0 && (
                                <span style={{ color: 'var(--color-text-muted)' }}>
                                  ${ad.costPerMeeting.toFixed(0)}/qual mtg
                                </span>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div
                        className="text-xs py-3"
                        style={{ color: 'var(--color-text-muted)' }}
                      >
                        No ads generating leads in this period
                      </div>
                    )}
                  </div>

                  {/* Ads Needing Attention — collapsible */}
                  <div
                    className="glass-card p-4"
                    style={{
                      borderColor:
                        zeroLeadAds.length > 0
                          ? 'rgba(239,68,68,0.3)'
                          : 'var(--color-border)',
                    }}
                  >
                    <div
                      className="flex items-center justify-between cursor-pointer"
                      onClick={() => setShowZeroLeadAds(!showZeroLeadAds)}
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className="w-2 h-2 rounded-full"
                          style={{ background: 'var(--color-red)' }}
                        />
                        <h3 className="text-sm font-semibold">
                          Need Replacement ({replaceState === 'ok' ? zeroLeadAds.length : replaceState === 'error' ? '?' : '...'})
                        </h3>
                        <span className="text-[10px]" style={{ color: 'var(--color-text-muted)' }}>
                          Active, and over ${replaceFloor.toFixed(0)} spent since its last lead (2x CPL
                          target{replaceDefaultNote}). Last 12 months, not the
                          dates above.
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        {!showZeroLeadAds && zeroLeadAds.length > 0 && (
                          <span className="text-[10px]" style={{ color: 'var(--color-text-muted)' }}>
                            ${zeroLeadAds.reduce((s, a) => s + a.spendSinceLastLead, 0).toFixed(2)} spent without a lead
                          </span>
                        )}
                        <span className="text-xs" style={{ color: 'var(--color-text-muted)' }}>
                          {showZeroLeadAds ? '▲' : '▼'}
                        </span>
                      </div>
                    </div>
                    {showZeroLeadAds && zeroLeadAds.length > 0 && (
                      <div className="space-y-2 mt-3">
                        {zeroLeadAds
                          .sort((a, b) => b.spendSinceLastLead - a.spendSinceLastLead)
                          .map((ad, i) => (
                            <div
                              key={i}
                              className="flex items-center justify-between gap-3 text-xs p-2 rounded"
                              style={{ background: 'rgba(239,68,68,0.08)' }}
                            >
                              <span className="break-words min-w-0">
                                {ad.adName}
                                {ad.adSetName && (
                                  <span className="block text-[10px]" style={{ color: 'var(--color-text-muted)' }}>
                                    Ad set: {ad.adSetName}
                                  </span>
                                )}
                              </span>
                              <div className="flex items-center gap-3 shrink-0 whitespace-nowrap">
                                <span style={{ color: 'var(--color-red)' }}>
                                  {ad.totalLeads === 0
                                    ? '0 leads'
                                    : `${ad.totalLeads} ${ad.totalLeads === 1 ? 'lead' : 'leads'}, last ${ad.lastLeadDate}`}
                                </span>
                                <span style={{ color: 'var(--color-text-muted)' }}>
                                  ${ad.spendSinceLastLead.toFixed(2)} {ad.totalLeads === 0 ? 'spent' : 'since'}
                                </span>
                              </div>
                            </div>
                          ))}
                      </div>
                    )}
                    {zeroLeadAds.length === 0 && (
                      <div
                        className="text-xs py-3"
                        style={{ color: replaceState === 'error' ? 'var(--color-yellow)' : 'var(--color-text-muted)' }}
                      >
                        {replaceState === 'ok' &&
                          `No active ad has spent over $${replaceFloor.toFixed(0)} since its last lead`}
                        {replaceState === 'loading' && "Reading each ad's last 12 months..."}
                        {replaceState === 'error' &&
                          "Could not read the last 12 months of ads and leads, so this list is unknown. Press Refresh to try again."}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* Campaigns */}
              <div className="mb-6">
                <div className="mb-3">
                  <h2 className="text-sm font-semibold">Campaigns</h2>
                  <span
                    className="text-xs"
                    style={{ color: 'var(--color-text-muted)' }}
                  >
                    Grouped by campaign · Click to expand ads
                  </span>
                </div>
                <CampaignTable ads={ads} campaignPipelineStats={campaignPipelineStats} />
              </div>

              {/* Campaign Notes/Log */}
              <div className="mb-6">
                <CampaignNotes clientSlug={slug} />
              </div>

              {/* Chart */}
              <div className="mb-6">
                <SpendLeadsChart rawRows={rawRows} />
              </div>
            </>
          )}

          {/* Campaigns View */}
          {view === 'campaigns' && (
            <div>
              <div className="mb-3">
                <h2 className="text-sm font-semibold">Campaigns</h2>
                <span
                  className="text-xs"
                  style={{ color: 'var(--color-text-muted)' }}
                >
                  Grouped by campaign · Click to expand ads
                </span>
              </div>
              <CampaignTable ads={ads} campaignPipelineStats={campaignPipelineStats} />
            </div>
          )}

          {/* Pipeline View */}
          {view === 'pipeline' && (
            <div>
              <div className="flex items-center justify-between mb-4 flex-wrap gap-3">
                <h2 className="text-sm font-semibold">Sales Pipeline</h2>
                <QualFilter />
              </div>
              <div className="mb-6">
                <PipelineFunnel
                  pipeline={filteredPipeline}
                  totalSpend={summary?.totalSpend}
                />
              </div>
              {qualFilter !== 'all' && (
                <LostMeetingsLine summary={filteredPipeline} showBreakdown />
              )}

              {/* Leads vs Meetings Chart */}
              <div className="mb-6">
                <LeadsMeetingsChart leads={leads} />
              </div>

              <div className="mb-3">
                <h2 className="text-sm font-semibold">
                  Leads ({filteredLeads.length})
                </h2>
                {leadsData?.tabUnreadable?.[slug] > 0 && (
                  <p className="text-[11px] mt-1" style={{ color: 'var(--color-yellow)' }}>
                    {leadsData.tabUnreadable[slug]} tracker{' '}
                    {leadsData.tabUnreadable[slug] === 1 ? 'row' : 'rows'} could not be read (no
                    created_time, or one that is not a date). Check the {clientName} tab in the
                    Leads Tracker.
                  </p>
                )}
              </div>
              <LeadsTable leads={filteredLeads} />
            </div>
          )}

          {/* All Ads View */}
          {view === 'ads' && (
            <div>
              <div className="mb-3">
                <h2 className="text-sm font-semibold">All Ads Performance</h2>
                <span
                  className="text-xs"
                  style={{ color: 'var(--color-text-muted)' }}
                >
                  {ads.length} ads total | Click headers to sort
                </span>
              </div>
              <AdTable ads={ads} unmatched={unmatchedLeads} level={adLevel} onLevelChange={setAdLevel} />
            </div>
          )}
        </>
      )}
    </div>
  );
}
