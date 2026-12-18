import { NextResponse } from 'next/server';
import { clients } from '@/lib/clients';
import {
  fetchMetaInsights,
  fetchMetaAdStatuses,
  applyMetaStatuses,
  getNewAdsFromMeta,
  fetchMetaAdSets,
} from '@/lib/meta';
import { clientAdsBeforeMeta, buildClientAds } from '@/lib/report';

export const dynamic = 'force-dynamic';

async function fetchClientAds(client, days, { since, until } = {}) {
  // The shaping lives in src/lib/report.js, so a plain Node job builds the same ads.
  // A client without a Meta ad account ends here, with no Meta read.
  const early = clientAdsBeforeMeta(client);
  if (early) return early;

  // Fetch insights and statuses from Meta in parallel
  // The ad set list only names the ad set of an ad that has not spent yet. It never throws.
  const [rows, statusMap, adSets] = await Promise.all([
    fetchMetaInsights(client.fbAdAccountId, days, { since, until, campaignFilter: client.metaCampaignFilter, timeZone: client.timeZone }),
    fetchMetaAdStatuses(client.fbAdAccountId, client.metaCampaignFilter),
    fetchMetaAdSets(client.fbAdAccountId, client.metaCampaignFilter),
  ]);

  return buildClientAds({
    client,
    rows,
    statusMap,
    adSets,
    metaFns: { applyMetaStatuses, getNewAdsFromMeta },
  });
}

export async function GET(request) {
  const { searchParams } = new URL(request.url);
  const slug = searchParams.get('client');
  const since = searchParams.get('since');
  const until = searchParams.get('until');
  const days = parseInt(searchParams.get('days') || '30', 10);

  const headers = {
    'Cache-Control': 'no-store, no-cache, must-revalidate',
  };

  try {
    if (slug) {
      // Single client
      const client = clients.find((c) => c.slug === slug);
      if (!client) {
        return NextResponse.json({ error: 'Client not found' }, { status: 404, headers: headers });
      }

      const result = await fetchClientAds(client, days, { since, until });
      return NextResponse.json(result, { headers: headers });
    }

    // All clients overview
    const results = await Promise.allSettled(
      clients.map((client) => fetchClientAds(client, days, { since, until }))
    );

    const data = results.map((r, i) => {
      if (r.status === 'fulfilled') return r.value;
      return {
        client: { name: clients[i].name, slug: clients[i].slug },
        summary: null,
        ads: [],
        error: r.reason?.message || 'Failed to fetch',
      };
    });

    return NextResponse.json(data, { headers: headers });
  } catch (error) {
    return NextResponse.json(
      { error: error.message || 'Failed to fetch data' },
      { status: 500, headers: headers }
    );
  }
}
