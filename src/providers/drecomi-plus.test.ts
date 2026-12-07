import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  drecomiArrayDetailQuery,
  drecomiArrayEpisodesQuery,
  drecomiDetailQuery,
  drecomiDehydratedHtml,
  drecomiEpisodesQuery,
  drecomiPickupQuery,
  drecomiSeriesDetail,
  drecomiVolumesQuery,
  flightEntryPayload,
  drecomiRowBatchHtml,
} from '../fixtures/providers/drecomi-plus.ts';
import { failedFeed, mockResponses, successfulFeed } from '../fixtures/providers/test-helpers.ts';

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async () => {
      throw new Error('Network disabled: install an explicit response fixture');
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('drecomi-plus response branches', () => {
  const pageUrl = 'https://drecomi-plus.jp/series/CD00035';

  it('rejects blank series codes without requesting the series page', async () => {
    expect((await failedFeed('drecomi-plus', '   ')).name).toBe('Error');
  });

  it.each([
    ['no flight payload', '<html></html>'],
    ['unparseable flight payload', drecomiDehydratedHtml([{}.toString()])],
    ['missing episodes query', drecomiDehydratedHtml([drecomiDetailQuery])],
  ])('returns an Error Result for %s', async (_name, html) => {
    mockResponses({ [pageUrl]: html });
    expect((await failedFeed('drecomi-plus', 'CD00035')).name).toBe('Error');
  });

  it('falls back to site and identifier metadata when the detail query is missing', async () => {
    mockResponses({ [pageUrl]: drecomiDehydratedHtml([drecomiEpisodesQuery]) });

    expect(await successfulFeed('drecomi-plus', 'CD00035')).toEqual({
      title: 'ドリコミ＋ CD00035',
      link: pageUrl,
      description: '',
      items: [
        expect.objectContaining({ id: 'CD00035-001-001' }),
        expect.objectContaining({ id: 'CD00035-001-002' }),
        expect.objectContaining({ id: 'CD00035-001-003' }),
      ],
    });
  });

  it('keeps series detail when pickup, volumes, and episodes queries share the detail prefix', async () => {
    mockResponses({
      [pageUrl]: drecomiDehydratedHtml([
        drecomiPickupQuery,
        drecomiDetailQuery,
        drecomiEpisodesQuery,
        drecomiVolumesQuery,
      ]),
    });

    const feed = await successfulFeed('drecomi-plus', 'CD00035');

    expect(feed.title).toBe(drecomiSeriesDetail.name);
    expect(feed.items.map(({ id }) => id)).toEqual([
      'CD00035-001-001',
      'CD00035-001-002',
      'CD00035-001-003',
    ]);
  });

  it('parses array-form queryHash for detail and episodes', async () => {
    mockResponses({
      [pageUrl]: drecomiDehydratedHtml([drecomiArrayDetailQuery, drecomiArrayEpisodesQuery]),
    });

    const feed = await successfulFeed('drecomi-plus', 'CD00035');

    expect(feed.title).toBe(drecomiSeriesDetail.name);
    expect(feed.items).toHaveLength(3);
  });

  it('parses a row whose id contains hex digits', async () => {
    const row = flightEntryPayload('2f', [
      '$',
      '$L18',
      null,
      { state: { mutations: [], queries: [drecomiDetailQuery, drecomiEpisodesQuery] } },
    ]);
    mockResponses({ [pageUrl]: drecomiRowBatchHtml([row]) });

    const feed = await successfulFeed('drecomi-plus', 'CD00035');

    expect(feed.title).toBe(drecomiSeriesDetail.name);
    expect(feed.items).toHaveLength(3);
  });

  it('parses multiple newline-separated rows in a single push payload', async () => {
    const irrelevant = flightEntryPayload('18', ['$', 'span', null, { children: '無関係な行' }]);
    const episodes = flightEntryPayload('19', [
      '$',
      '$L18',
      null,
      { state: { mutations: [], queries: [drecomiEpisodesQuery] } },
    ]);
    mockResponses({ [pageUrl]: drecomiRowBatchHtml([irrelevant, episodes]) });

    const feed = await successfulFeed('drecomi-plus', 'CD00035');

    expect(feed.items).toHaveLength(3);
  });

  it('prefers catch_copy over an empty description when summary is absent', async () => {
    const detailOnlyCatchCopy = {
      queryHash: ['series', 'detail', 'CD00035'],
      state: {
        data: { name: drecomiSeriesDetail.name, catch_copy: drecomiSeriesDetail.catch_copy },
      },
    };
    mockResponses({
      [pageUrl]: drecomiDehydratedHtml([detailOnlyCatchCopy, drecomiEpisodesQuery]),
    });

    const feed = await successfulFeed('drecomi-plus', 'CD00035');

    expect(feed.description).toBe(drecomiSeriesDetail.catch_copy);
  });
});

describe('drecomi-plus required upstream fields', () => {
  const pageUrl = 'https://drecomi-plus.jp/series/CD00035';
  const validEpisode = {
    code: 'CD00035-001-001',
    name: '第1話 魔物の娘',
    episode_number: 1,
    publish_at: '2026-01-09T12:00:00+09:00',
  };
  const episodesQuery = (data: unknown) => ({
    ...drecomiEpisodesQuery,
    state: { data },
  });
  const without = (field: string) =>
    Object.fromEntries(Object.entries(validEpisode).filter(([key]) => key !== field));

  it.each([
    ['the items list', {}],
    ['the code of an episode', { items: [validEpisode, without('code')] }],
    ['the name of an episode', { items: [validEpisode, without('name')] }],
    ['the episode number of an episode', { items: [validEpisode, without('episode_number')] }],
    ['an episode that is not an object', { items: [validEpisode, 'CD00035-001-002'] }],
  ])('fails the feed instead of serving a partial list when %s is missing', async (_name, data) => {
    mockResponses({
      [pageUrl]: drecomiDehydratedHtml([drecomiDetailQuery, episodesQuery(data)]),
    });

    expect((await failedFeed('drecomi-plus', 'CD00035')).message).toBe(
      'drecomi-plus episode list not found for CD00035',
    );
  });

  it('keeps skipping an episode whose code is null', async () => {
    mockResponses({
      [pageUrl]: drecomiDehydratedHtml([
        episodesQuery({ items: [validEpisode, { ...validEpisode, code: null }] }),
      ]),
    });

    const feed = await successfulFeed('drecomi-plus', 'CD00035');

    expect(feed.items.map(({ id }) => id)).toEqual(['CD00035-001-001']);
  });

  it('serves an episode that has no thumbnail and only one of the two dates', async () => {
    mockResponses({
      [pageUrl]: drecomiDehydratedHtml([
        episodesQuery({
          items: [{ ...without('publish_at'), sale_start_at: '2026-02-06T12:00:00+09:00' }],
        }),
      ]),
    });

    expect((await successfulFeed('drecomi-plus', 'CD00035')).items).toEqual([
      {
        id: 'CD00035-001-001',
        title: '第1話 魔物の娘',
        url: 'https://drecomi-plus.jp/series/CD00035/episodes/CD00035-001-001',
        date: '2026-02-06T12:00:00+09:00',
      },
    ]);
  });

  it('keeps serving the feed with fallback metadata when the series detail changes shape', async () => {
    mockResponses({
      [pageUrl]: drecomiDehydratedHtml([
        { ...drecomiDetailQuery, state: { data: { name: 42, summary: ['changed'] } } },
        drecomiEpisodesQuery,
      ]),
    });

    const feed = await successfulFeed('drecomi-plus', 'CD00035');

    expect(feed.title).toBe('ドリコミ＋ CD00035');
    expect(feed.items).toHaveLength(3);
  });
});
