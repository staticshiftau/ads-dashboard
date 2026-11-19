import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  pictureFields,
  fetchMetaAdStatuses,
  applyMetaStatuses,
  getNewAdsFromMeta,
  fetchMetaInsights,
} from '../src/lib/meta.js';

process.env.META_ACCESS_TOKEN = 'test-token';

function stubFetch(handler) {
  const calls = [];
  const real = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    return handler(String(url), calls.length);
  };
  return { calls, restore: () => (globalThis.fetch = real) };
}
const ok = (data) => ({ ok: true, json: async () => ({ data }), text: async () => '' });
const fail = () => ({ ok: false, status: 400, json: async () => ({}), text: async () => 'bad field' });

test('AC29: an ad with no creative gets no picture and nothing throws', () => {
  assert.deepEqual(pictureFields(undefined), { thumbnailUrl: null, imageUrl: null, isVideo: false });
  assert.deepEqual(pictureFields({}), { thumbnailUrl: null, imageUrl: null, isVideo: false });
});

test('AC26: image ads carry a thumbnail and the full image; video ads a still only', () => {
  assert.deepEqual(pictureFields({ thumbnail_url: 't', image_url: 'i' }), {
    thumbnailUrl: 't',
    imageUrl: 'i',
    isVideo: false,
  });
  assert.deepEqual(pictureFields({ thumbnail_url: 't', video_id: '123' }), {
    thumbnailUrl: 't',
    imageUrl: null,
    isVideo: true,
  });
});

test('AC27: a video is recognised by ID, by type, or by a per-placement video feed', () => {
  assert.equal(pictureFields({ thumbnail_url: 't', object_type: 'VIDEO' }).isVideo, true);
  assert.equal(pictureFields({ thumbnail_url: 't', object_type: 'SHARE', asset_feed_spec: { videos: [{}, {}] } }).isVideo, true);
  assert.equal(pictureFields({ thumbnail_url: 't', object_type: 'SHARE', asset_feed_spec: { videos: [] } }).isVideo, false);
  assert.equal(pictureFields({ thumbnail_url: 't', object_type: 'SHARE', image_url: 'i' }).isVideo, false);
});

test('AC26: one ads call carries status and picture, and both reach the ad', async () => {
  const stub = stubFetch(() =>
    ok([
      { id: '1', name: 'Ad one', effective_status: 'ACTIVE', campaign: { id: 'c1', name: 'Camp' }, creative: { thumbnail_url: 'thumb-1', image_url: 'img-1' } },
      { id: '2', name: 'Ad two', effective_status: 'PAUSED', campaign: { id: 'c1', name: 'Camp' }, creative: { thumbnail_url: 'thumb-2', video_id: 'v' } },
      { id: '3', name: 'New ad', effective_status: 'ACTIVE', campaign: { id: 'c1', name: 'Camp' } },
    ])
  );
  try {
    const map = await fetchMetaAdStatuses('act_picture_test', null, { fresh: true });
    assert.equal(stub.calls.length, 1);
    assert.match(stub.calls[0], /creative/);
    assert.match(stub.calls[0], /thumbnail_width\(540\)/);

    const ads = applyMetaStatuses(
      [{ adId: '1', adName: 'Ad one', status: 'ACTIVE' }, { adId: '2', adName: 'Ad two', status: 'ACTIVE' }],
      map
    );
    assert.equal(ads[0].thumbnailUrl, 'thumb-1');
    assert.equal(ads[0].imageUrl, 'img-1');
    assert.equal(ads[0].isVideo, false);
    assert.equal(ads[1].status, 'PAUSED');
    assert.equal(ads[1].isVideo, true);
    assert.equal(ads[1].imageUrl, null);

    const fresh = getNewAdsFromMeta(map, new Set(['1', '2']));
    assert.equal(fresh.length, 1);
    assert.equal(fresh[0].thumbnailUrl, null);
  } finally {
    stub.restore();
  }
});

test('AC29: if the picture fields make the call fail, it is retried without them and statuses still load', async () => {
  const stub = stubFetch((url) =>
    url.includes('creative')
      ? fail()
      : ok([{ id: '9', name: 'Ad nine', effective_status: 'PAUSED', campaign: { id: 'c', name: 'Camp' } }])
  );
  const realError = console.error;
  console.error = () => {};
  try {
    const map = await fetchMetaAdStatuses('act_retry_test', null, { fresh: true });
    assert.equal(stub.calls.length, 2);
    assert.doesNotMatch(stub.calls[1], /creative/);
    assert.equal(map.get('9').effectiveStatus, 'PAUSED');
    assert.equal(map.get('9').thumbnailUrl, null);
  } finally {
    console.error = realError;
    stub.restore();
  }
});

test('AC29: if both tries fail the result is null, as before', async () => {
  const stub = stubFetch(() => fail());
  const realError = console.error;
  console.error = () => {};
  try {
    assert.equal(await fetchMetaAdStatuses('act_dead_test', null, { fresh: true }), null);
    assert.equal(stub.calls.length, 2);
  } finally {
    console.error = realError;
    stub.restore();
  }
});

test('a client with a campaign filter asks Meta for those campaigns only, and still filters exactly', async () => {
  const stub = stubFetch(() =>
    ok([
      { id: '1', name: 'In', effective_status: 'ACTIVE', campaign: { id: 'c1', name: 'SS | Mastermind direct' } },
      { id: '2', name: 'Loose match', effective_status: 'ACTIVE', campaign: { id: 'c2', name: 'old mastermind test' } },
    ])
  );
  try {
    const map = await fetchMetaAdStatuses('act_filter_test', 'Mastermind', { fresh: true });
    const sent = decodeURIComponent(stub.calls[0]);
    assert.ok(sent.includes('filtering=[{"field":"campaign.name","operator":"CONTAIN","value":"Mastermind"}]'), sent);
    assert.deepEqual([...map.keys()], ['1']);

    const noFilter = stubFetch(() => ok([]));
    await fetchMetaAdStatuses('act_nofilter_test', null, { fresh: true });
    assert.doesNotMatch(noFilter.calls[0], /filtering/);
    noFilter.restore();
  } finally {
    stub.restore();
  }
});

test('insights for a client with a campaign filter ask Meta for those campaigns only', async () => {
  const stub = stubFetch(() => ok([]));
  try {
    await fetchMetaInsights('act_insights_filter', 30, { campaignFilter: 'Mastermind' });
    assert.equal(stub.calls.length, 2);
    for (const call of stub.calls) {
      assert.ok(decodeURIComponent(call).includes('filtering=[{"field":"campaign.name","operator":"CONTAIN","value":"Mastermind"}]'), call);
    }
    const plain = stubFetch(() => ok([]));
    await fetchMetaInsights('act_insights_plain', 30, {});
    for (const call of plain.calls) assert.ok(!call.includes('filtering'));
    plain.restore();
  } finally {
    stub.restore();
  }
});
