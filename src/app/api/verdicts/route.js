import { NextResponse } from 'next/server';
import { clients } from '@/lib/clients';
import { fetchMetaInsights, fetchMetaAdStatuses, fetchMetaCampaigns, fetchMetaAdSets } from '@/lib/meta';
import {
  fetchAllLeadsWithStatus,
  processLeads,
  filterLeadsByDays,
  filterLeadsByDateRange,
} from '@/lib/leads';
import { readAllSettings } from '@/lib/settings';
import { clientReportBeforeMeta, buildClientReport, reportRangeDays, sydneyToday } from '@/lib/report';

export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'no-store, no-cache, must-revalidate' };

/**
 * Campaign verdicts and warnings. One calculation, used by the client page
 * (any date range) and the overview cards (always the last 30 days).
 *
 * Read-only: every Meta call here is a GET.
 *
 * A source that fails to load produces a named state for that client. It is never
 * treated as "no leads", "no targets" or "all ads active".
 */
export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const slug = searchParams.get('client');
  const since = searchParams.get('since');
  const until = searchParams.get('until');
  const days = parseInt(searchParams.get('days') || '30', 10);
  const fresh = searchParams.get('fresh') === '1';

  const rangeDays = reportRangeDays({ since, until, days });
  const today = sydneyToday();

  const wanted = slug ? clients.filter((c) => c.slug === slug) : clients;
  if (slug && wanted.length === 0) {
    return NextResponse.json({ error: 'Client not found' }, { status: 404, headers });
  }

  // Shared sources, loaded once.
  const [leadsResult, settingsResult] = await Promise.allSettled([
    fetchAllLeadsWithStatus(),
    readAllSettings(),
  ]);

  const results = await Promise.all(
    wanted.map(async (client) => {
      // The join itself lives in src/lib/report.js, so a plain Node job runs the same code.
      // States known without Meta (no account, targets or tracker tab unreadable) end here.
      const early = clientReportBeforeMeta({ client, settingsResult, leadsResult });
      if (early) return early;

      // fetchMetaAdSets never throws: a failed ad set read leaves verdicts intact and
      // the ad set view says what it could not read.
      const [rows, statusMap, campaignsMeta, adSets] = await Promise.all([
        fetchMetaInsights(client.fbAdAccountId, days, { since, until, campaignFilter: client.metaCampaignFilter, timeZone: client.timeZone }),
        fetchMetaAdStatuses(client.fbAdAccountId, client.metaCampaignFilter, { fresh }),
        fetchMetaCampaigns(client.fbAdAccountId, { fresh }),
        fetchMetaAdSets(client.fbAdAccountId, client.metaCampaignFilter, { fresh }),
      ]);

      return buildClientReport({
        client,
        settingsResult,
        leadsResult,
        rows,
        statusMap,
        campaignsMeta,
        adSets,
        since,
        until,
        days,
        rangeDays,
        today,
        leadFns: { processLeads, filterLeadsByDays, filterLeadsByDateRange },
      });
    })
  );

  return NextResponse.json(slug ? results[0] : results, { headers });
}
