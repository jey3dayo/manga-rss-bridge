import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import {
  mangaOneApiUrl,
  mangaOneChapterList,
  mangaOnePage,
} from '../fixtures/providers/manga-one.ts';
import { failedFeed, mockResponses, successfulFeed } from '../fixtures/providers/test-helpers.ts';
import { Result } from '../lib/result.ts';
import { mangaOneProvider } from './manga-one.ts';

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
  vi.restoreAllMocks();
});

describe('MangaONE metadata and protobuf pagination', () => {
  it('skips unknown fixed64 and fixed32 fields before the chapter list', async () => {
    const fixed64 = [0x51, 1, 2, 3, 4, 5, 6, 7, 8];
    const fixed32 = [0x5d, 1, 2, 3, 4];
    const list = mangaOneChapterList([{ id: 399, title: '第3話' }], 1);
    mockResponses({
      'https://manga-one.com/viewer/399': mangaOnePage,
      [mangaOneApiUrl(1)]: new Uint8Array([...fixed64, ...fixed32, ...list]),
    });

    expect((await successfulFeed('manga-one', '399')).items).toMatchObject([
      { id: '399', title: '第3話' },
    ]);
  });

  it('stops when another page adds no new chapters even if the total is larger', async () => {
    const identifier = '304';
    const chapter = { id: 303, title: '第3話' };
    const fetchMock = mockResponses({
      [`https://manga-one.com/viewer/${identifier}`]: mangaOnePage,
      [mangaOneApiUrl(1)]: mangaOneChapterList([chapter], 50),
      [mangaOneApiUrl(2)]: mangaOneChapterList([chapter], 50),
    });
    expect((await successfulFeed('manga-one', identifier)).items).toEqual([
      { id: '303', title: '第3話', url: 'https://manga-one.com/manga/42/chapter/303' },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('fails instead of building a placeholder feed when the chapter list is empty', async () => {
    const fetchMock = mockResponses({
      'https://manga-one.com/viewer/303': mangaOnePage,
      [mangaOneApiUrl(1)]: mangaOneChapterList([]),
    });
    expect((await failedFeed('manga-one', '303')).message).toBe('manga-one: episode list is empty');
    expect((await failedFeed('manga-one', '303')).message).toBe('manga-one: episode list is empty');
    expect(fetchMock.mock.calls.map(([input]) => input)).toEqual([
      'https://manga-one.com/viewer/303',
      mangaOneApiUrl(1),
      'https://manga-one.com/viewer/303',
      mangaOneApiUrl(1),
    ]);
  });

  it('uses alternate social metadata for the feed header', async () => {
    mockResponses({
      'https://manga-one.com/viewer/309': `
        <meta name="twitter:title" content="星の旅 第3話" />
        <meta property="og:description" content="旅の記録" />
        <meta property="og:url" content="https://manga-one.com/manga/42/chapter/309" />`,
      [mangaOneApiUrl(1)]: mangaOneChapterList([{ id: 309, title: '第3話' }], 1),
    });
    expect(await successfulFeed('manga-one', '309')).toEqual({
      title: '星の旅',
      description: '旅の記録',
      link: 'https://manga-one.com/manga/42/chapter/309',
      items: [{ id: '309', title: '第3話', url: 'https://manga-one.com/manga/42/chapter/309' }],
    });
  });

  it.each([
    ['chapter/9', '{"title_id":42}'],
    ['311', '{\\"title_id\\":42}'],
  ])('reads an embedded title id for chapter %s', async (identifier, html) => {
    mockResponses({
      [`https://manga-one.com/viewer/${encodeURIComponent(identifier)}`]: html,
      [mangaOneApiUrl(1)]: mangaOneChapterList([{ id: 7, title: '第7話' }], 1),
    });
    expect(await successfulFeed('manga-one', identifier)).toEqual({
      title: `マンガワン ${identifier}`,
      description: '',
      link: `https://manga-one.com/manga/42/chapter/${encodeURIComponent(identifier)}`,
      items: [{ id: '7', title: '第7話', url: 'https://manga-one.com/manga/42/chapter/7' }],
    });
  });

  it('decodes chapter ids above 32 bits without sign or wraparound errors', async () => {
    mockResponses({
      'https://manga-one.com/viewer/306': mangaOnePage,
      [mangaOneApiUrl(1)]: mangaOneChapterList([{ id: 3_000_000_000, title: '第3話' }], 1),
    });
    expect((await successfulFeed('manga-one', '306')).items).toEqual([
      {
        id: '3000000000',
        title: '第3話',
        url: 'https://manga-one.com/manga/42/chapter/3000000000',
      },
    ]);
  });

  it.each([
    ['307', 4_294_967_297],
    ['308', Number.MAX_SAFE_INTEGER],
  ])('decodes the chapter id %s exactly: %d', async (identifier, id) => {
    mockResponses({
      [`https://manga-one.com/viewer/${identifier}`]: mangaOnePage,
      [mangaOneApiUrl(1)]: mangaOneChapterList([{ id, title: '第3話' }], 1),
    });
    expect((await successfulFeed('manga-one', identifier)).items.map((item) => item.id)).toEqual([
      String(id),
    ]);
  });

  it('fails before requesting chapters when the title id is absent', async () => {
    const fetchMock = mockResponses({
      'https://manga-one.com/viewer/303': '<title>星の旅</title>',
    });
    expect((await failedFeed('manga-one', '303')).message).toBe('MangaONE title id not found');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['unterminated varint', new Uint8Array([128]), 'unterminated protobuf varint'],
    ['unsupported wire type', new Uint8Array([15]), 'unsupported protobuf wire type: 7'],
    [
      'length varint that wraps negative in 32-bit arithmetic',
      new Uint8Array([10, 255, 255, 255, 255, 15]),
      'protobuf length out of range',
    ],
    [
      'negative length that rewinds the parser to the start',
      new Uint8Array([10, 250, 255, 255, 255, 15]),
      'protobuf length out of range',
    ],
    [
      'length varint just above the safe integer range',
      new Uint8Array([10, 128, 128, 128, 128, 128, 128, 128, 16]),
      'protobuf varint exceeds safe integer range',
    ],
    [
      'ten-byte varint reaching 64 bits',
      new Uint8Array([10, 255, 255, 255, 255, 255, 255, 255, 255, 255, 1]),
      'protobuf varint exceeds safe integer range',
    ],
    [
      'chapter id just above the safe integer range',
      new Uint8Array([10, 11, 10, 9, 8, 128, 128, 128, 128, 128, 128, 128, 16]),
      'protobuf varint exceeds safe integer range',
    ],
    [
      'length varint beyond 32 bits',
      new Uint8Array([10, 128, 128, 128, 128, 16]),
      'protobuf length out of range',
    ],
    [
      'length larger than the remaining bytes',
      new Uint8Array([10, 5, 1, 2]),
      'protobuf length out of range',
    ],
    [
      'varint longer than ten bytes',
      new Uint8Array([8, ...Array<number>(10).fill(128), 1]),
      'protobuf varint too long',
    ],
    ['truncated fixed64 value', new Uint8Array([9, 1, 2, 3]), 'protobuf length out of range'],
    ['truncated fixed32 value', new Uint8Array([13, 1, 2]), 'protobuf length out of range'],
  ])('returns a Result for %s in chapter data', async (_name, data, message) => {
    mockResponses({ 'https://manga-one.com/viewer/303': mangaOnePage, [mangaOneApiUrl(1)]: data });
    expect((await failedFeed('manga-one', '303')).message).toBe(message);
  });
});

describe('MangaONE chapter list caching', () => {
  const latestChapter = { id: 303, title: '第3話', date: '2026-09-03' };
  const olderChapter = { id: 202, title: '第2話', date: '2026-09-02' };
  const firstPage = mangaOneChapterList([latestChapter], 2);
  const secondPage = mangaOneChapterList([olderChapter], 2);
  const maxAge = 24 * 60 * 60 * 1000;
  const viewerUrl = (identifier: string) => `https://manga-one.com/viewer/${identifier}`;
  const mockFullFetch = (identifier: string, html = mangaOnePage) =>
    mockResponses({
      [viewerUrl(identifier)]: html,
      [mangaOneApiUrl(1)]: firstPage,
      [mangaOneApiUrl(2)]: secondPage,
    });

  it('returns the same feed after fetching only an unchanged first page', async () => {
    const identifier = 'unchanged';
    const initialFetch = mockFullFetch(identifier);
    const feed = await successfulFeed('manga-one', identifier);
    expect(feed.items.map(({ id }) => id)).toEqual(['202', '303']);
    expect(initialFetch.mock.calls.map(([input]) => input)).toEqual([
      viewerUrl(identifier),
      mangaOneApiUrl(1),
      mangaOneApiUrl(2),
    ]);

    const nextFetch = mockResponses({ [mangaOneApiUrl(1)]: firstPage });
    expect(await successfulFeed('manga-one', identifier)).toEqual(feed);
    expect(nextFetch.mock.calls.map(([input]) => input)).toEqual([mangaOneApiUrl(1)]);
  });

  it.each([
    {
      change: 'a first-page chapter title',
      identifier: 'changed-title',
      first: mangaOneChapterList([{ ...latestChapter, title: '第3話（改訂）' }], 2),
      second: secondPage,
      expectedTitles: ['第2話', '第3話（改訂）'],
    },
    {
      change: 'only the total count',
      identifier: 'changed-count',
      first: mangaOneChapterList([latestChapter], 3),
      second: mangaOneChapterList(
        [olderChapter, { id: 101, title: '第1話', date: '2026-09-01' }],
        3,
      ),
      expectedTitles: ['第1話', '第2話', '第3話'],
    },
  ])(
    'refetches the rest of the chapter list when $change changes',
    async ({ identifier, first, second, expectedTitles }) => {
      mockFullFetch(identifier);
      const original = await successfulFeed('manga-one', identifier);

      const refreshedFetch = mockResponses({
        [mangaOneApiUrl(1)]: first,
        [mangaOneApiUrl(2)]: second,
      });
      const refreshed = await successfulFeed('manga-one', identifier);
      expect(refreshed).toEqual({ ...original, items: refreshed.items });
      expect(refreshed.items.map(({ title }) => title)).toEqual(expectedTitles);
      expect(refreshedFetch.mock.calls.map(([input]) => input)).toEqual([
        mangaOneApiUrl(1),
        mangaOneApiUrl(2),
      ]);

      const nextFetch = mockResponses({ [mangaOneApiUrl(1)]: first });
      expect(await successfulFeed('manga-one', identifier)).toEqual(refreshed);
      expect(nextFetch.mock.calls.map(([input]) => input)).toEqual([mangaOneApiUrl(1)]);
    },
  );

  it.each([1, 2])(
    'returns an error on page %i and preserves the last complete feed',
    async (page) => {
      const identifier = `failure-page-${page}`;
      mockFullFetch(identifier);
      const original = await successfulFeed('manga-one', identifier);

      const errorUrl = mangaOneApiUrl(page);
      const failedFetch = vi.fn<typeof fetch>(async (input) => {
        if (input === errorUrl) return new Response('', { status: 503 });
        if (input === mangaOneApiUrl(1)) {
          return new Response(
            mangaOneChapterList([{ ...latestChapter, title: '第3話（改訂）' }], 2),
          );
        }
        throw new Error(`Unexpected request: ${String(input)}`);
      });
      vi.stubGlobal('fetch', failedFetch);
      expect((await failedFeed('manga-one', identifier)).message).toBe(
        `GET ${errorUrl} failed: 503`,
      );
      expect(failedFetch.mock.calls.map(([input]) => input)).toEqual(
        page === 1 ? [errorUrl] : [mangaOneApiUrl(1), errorUrl],
      );

      const nextFetch = mockResponses({ [mangaOneApiUrl(1)]: firstPage });
      expect(await successfulFeed('manga-one', identifier)).toEqual(original);
      expect(nextFetch.mock.calls.map(([input]) => input)).toEqual([mangaOneApiUrl(1)]);
    },
  );

  it('refetches the viewer and all chapters after 24 hours even if page 1 was rechecked', async () => {
    const identifier = 'expired';
    const fetchedAt = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(fetchedAt);
    mockFullFetch(identifier);
    const original = await successfulFeed('manga-one', identifier);

    now.mockReturnValue(fetchedAt + maxAge);
    mockResponses({ [mangaOneApiUrl(1)]: firstPage });
    expect(await successfulFeed('manga-one', identifier)).toEqual(original);

    now.mockReturnValue(fetchedAt + maxAge + 1);
    const refreshedFetch = mockFullFetch(
      identifier,
      mangaOnePage.replace('星の旅', '星の旅 改訂版'),
    );
    expect(await successfulFeed('manga-one', identifier)).toEqual({
      ...original,
      title: '星の旅 改訂版',
    });
    expect(refreshedFetch.mock.calls.map(([input]) => input)).toEqual([
      viewerUrl(identifier),
      mangaOneApiUrl(1),
      mangaOneApiUrl(2),
    ]);
  });

  it('refetches the viewer 24 hours after the viewer fetch even when chapters refreshed later', async () => {
    const identifier = 'metadata-expiry';
    const fetchedAt = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(fetchedAt);
    mockFullFetch(identifier);
    const original = await successfulFeed('manga-one', identifier);
    expect(original.title).toBe('星の旅');

    now.mockReturnValue(fetchedAt + maxAge - 60 * 60 * 1000);
    const changedFirst = mangaOneChapterList([{ ...latestChapter, title: '第3話（改訂）' }], 2);
    const chapterRefresh = mockResponses({
      [mangaOneApiUrl(1)]: changedFirst,
      [mangaOneApiUrl(2)]: secondPage,
    });
    await successfulFeed('manga-one', identifier);
    expect(chapterRefresh.mock.calls.map(([input]) => input)).toEqual([
      mangaOneApiUrl(1),
      mangaOneApiUrl(2),
    ]);

    now.mockReturnValue(fetchedAt + maxAge + 60 * 60 * 1000);
    const viewerRefresh = mockResponses({
      [viewerUrl(identifier)]: mangaOnePage.replace('星の旅', '星の旅 改訂版'),
      [mangaOneApiUrl(1)]: changedFirst,
      [mangaOneApiUrl(2)]: secondPage,
    });
    const refreshed = await successfulFeed('manga-one', identifier);
    expect(refreshed.title).toBe('星の旅 改訂版');
    expect(viewerRefresh.mock.calls.map(([input]) => input)).toEqual([
      viewerUrl(identifier),
      mangaOneApiUrl(1),
      mangaOneApiUrl(2),
    ]);
  });

  it('keeps newer viewer metadata when a refresh that used cached metadata finishes late', async () => {
    const identifier = 'overlapping-refreshes';
    const fetchedAt = Date.now();
    const now = vi.spyOn(Date, 'now').mockReturnValue(fetchedAt);
    mockFullFetch(identifier);
    await successfulFeed('manga-one', identifier);

    const secondPageRequested = Promise.withResolvers<void>();
    const delayedSecondPage = Promise.withResolvers<Response>();
    const delayedFetch = vi.fn<typeof fetch>(async (input) => {
      if (input === mangaOneApiUrl(1)) {
        return new Response(mangaOneChapterList([{ ...latestChapter, title: '第3話（改訂）' }], 2));
      }
      if (input === mangaOneApiUrl(2)) {
        secondPageRequested.resolve();
        return delayedSecondPage.promise;
      }
      throw new Error(`Unexpected request: ${String(input)}`);
    });
    vi.stubGlobal('fetch', delayedFetch);
    const delayedFeed = successfulFeed('manga-one', identifier);
    await Promise.race([secondPageRequested.promise, delayedFeed]);

    now.mockReturnValue(fetchedAt + maxAge + 1);
    mockFullFetch(identifier, mangaOnePage.replace('星の旅', '星の旅 改訂版'));
    const refreshed = await successfulFeed('manga-one', identifier);
    delayedSecondPage.resolve(new Response(secondPage));
    await delayedFeed;

    const nextFetch = mockResponses({ [mangaOneApiUrl(1)]: firstPage });
    expect(await successfulFeed('manga-one', identifier)).toEqual(refreshed);
    expect(nextFetch.mock.calls.map(([input]) => input)).toEqual([mangaOneApiUrl(1)]);
  });

  it('fails for a refreshed empty list and fetches the viewer on the next request', async () => {
    const identifier = 'became-empty';
    mockFullFetch(identifier);
    await successfulFeed('manga-one', identifier);

    const emptyPage = mangaOneChapterList([]);
    const refreshedFetch = mockResponses({ [mangaOneApiUrl(1)]: emptyPage });
    expect((await failedFeed('manga-one', identifier)).message).toBe(
      'manga-one: episode list is empty',
    );
    expect(refreshedFetch.mock.calls.map(([input]) => input)).toEqual([mangaOneApiUrl(1)]);

    const nextFetch = mockResponses({
      [viewerUrl(identifier)]: mangaOnePage,
      [mangaOneApiUrl(1)]: emptyPage,
    });
    expect((await failedFeed('manga-one', identifier)).message).toBe(
      'manga-one: episode list is empty',
    );
    expect(nextFetch.mock.calls.map(([input]) => input)).toEqual([
      viewerUrl(identifier),
      mangaOneApiUrl(1),
    ]);
  });
});

describe('provider Result flow', () => {
  it('returns a MangaONE page failure instead of a partial feed or more requests', async () => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url === 'https://manga-one.com/viewer/303') return new Response(mangaOnePage);
      if (url === mangaOneApiUrl(1)) {
        return new Response(mangaOneChapterList([{ id: 303, title: '第3話' }], 3));
      }
      if (url === mangaOneApiUrl(2)) return new Response('', { status: 503 });
      throw new Error(`Unexpected request: ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    const result = await mangaOneProvider.fetchFeed('303');

    expect(Result.unwrapError(result).message).toBe(`GET ${mangaOneApiUrl(2)} failed: 503`);
    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([
      'https://manga-one.com/viewer/303',
      mangaOneApiUrl(1),
      mangaOneApiUrl(2),
    ]);
  });
});
