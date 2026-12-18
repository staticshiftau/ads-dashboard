import { NextResponse } from 'next/server';
import {
  fetchAllLeadsWithStatus,
  processLeads,
  getPipelineSummary,
  filterLeadsByDays,
  filterLeadsByDateRange,
  toBrowserLead,
} from '@/lib/leads';
import { clients } from '@/lib/clients';

export const dynamic = 'force-dynamic';

// Each client's leads are windowed on its ad account's dates, to match its spend.
const TIME_ZONE_BY_SLUG = Object.fromEntries(clients.map((c) => [c.slug, c.timeZone]));

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const slug = searchParams.get('client'); // optional: filter by client
  const since = searchParams.get('since');
  const until = searchParams.get('until');
  const days = parseInt(searchParams.get('days') || '30', 10);

  const headers = {
    'Cache-Control': 'no-store, no-cache, must-revalidate',
  };

  try {
    // 1. Fetch all leads from tracker sheets (each tab is tagged with clientSlug)
    const { leads: rawLeads, tabStatus, tabUnreadable } = await fetchAllLeadsWithStatus();

    // 2. Process leads (clientSlug comes from sheet tab config)
    let leads = processLeads(rawLeads);

    // 4. Filter by date range
    if (since && until) {
      leads = filterLeadsByDateRange(leads, since, until);
    } else {
      leads = filterLeadsByDays(leads, days, (l) => TIME_ZONE_BY_SLUG[l.clientSlug]);
    }

    // 5. Filter by client if requested
    if (slug) {
      leads = leads.filter((l) => l.clientSlug === slug);
    }

    // 6. Build pipeline summary
    const pipeline = getPipelineSummary(leads);

    // 7. Per-client breakdown
    const byClient = {};
    leads.forEach((lead) => {
      const cs = lead.clientSlug;
      if (!byClient[cs]) byClient[cs] = [];
      byClient[cs].push(lead);
    });

    const clientPipelines = {};
    Object.entries(byClient).forEach(([cs, clientLeads]) => {
      clientPipelines[cs] = {
        pipeline: getPipelineSummary(clientLeads),
        leadCount: clientLeads.length,
      };
    });

    // 8. Leads are matched to ads in the browser (src/lib/adGroups.js), one lead to one ad.
    //    The old per-ad-name totals were removed: they gave one ad's leads to its copies.

    // 9. Per-campaign pipeline breakdown (directly from leads, no ad-name matching needed)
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

    return NextResponse.json({
      // Only the allowlisted fields reach the browser (Slice 1, AC6).
      leads: leads.map(toBrowserLead),
      pipeline,
      clientPipelines,
      campaignPipelineStats,
      totalLeads: leads.length,
      tabStatus,
      tabUnreadable,
    }, { headers: headers });
  } catch (error) {
    return NextResponse.json(
      { error: error.message || 'Failed to fetch leads data' },
      { status: 500, headers: headers }
    );
  }
}
