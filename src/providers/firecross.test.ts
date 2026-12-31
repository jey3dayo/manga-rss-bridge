import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { firecrossFixture } from '../fixtures/providers/firecross.ts';
import { failedFeed, mockResponses, successfulFeed } from '../fixtures/providers/test-helpers.ts';
import { HttpStatusError } from '../lib/http.ts';

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async () => {
      throw new Error('Network disabled: install an explicit response fixture');
    }),
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const seriesPages = (seriesId: string) => {
  const fixtureUrl = 'https://firecross.jp/ebook/series/42';
  const seriesUrl = `https://firecross.jp/ebook/series/${seriesId}`;
  const fixturePage = (page: number) => {
    const html = firecrossFixture.responses[`${fixtureUrl}?sort=latest&page=${page}`];
    if (typeof html !== 'string') throw new Error(`Missing Firecross fixture page ${page}`);
    return html.replaceAll(fixtureUrl, seriesUrl);
  };
  return {
    page1Url: `${seriesUrl}?sort=latest&page=1`,
    page2Url: `${seriesUrl}?sort=latest&page=2`,
    page1: fixturePage(1),
    page2: fixturePage(2),
  };
};

describe('firecross pagination branches', () => {
  const seriesId = firecrossFixture.identifier;
  const { page1Url, page2Url, page1 } = seriesPages(seriesId);

  it('keeps each episode id once across overlapping pages', async () => {
    const { page1Url, page2Url, page1, page2 } = seriesPages('49');
    mockResponses({ [page1Url]: page1, [page2Url]: page2.replaceAll('9001', '9002') + page2 });

    const feed = await successfulFeed('firecross', '49');
    expect(feed.items.map(({ id }) => id)).toEqual(['9003', '9002', '9001']);
  });

  it('stops at page 50 when the series lists more pages', async () => {
    const { page1Url, page1, page2 } = seriesPages('50');
    const urls = Array.from({ length: 50 }, (_, index) =>
      page1Url.replace('page=1', `page=${index + 1}`),
    );
    const fetchMock = mockResponses({
      ...Object.fromEntries(urls.map((url) => [url, page2])),
      [page1Url]: page1.replace('page=2', 'page=51'),
    });

    await successfulFeed('firecross', '50');
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(urls);
  });

  it('fails when a later page cannot be fetched', async () => {
    mockResponses({ [page1Url]: page1 });
    await expect(failedFeed('firecross', seriesId)).resolves.toBeInstanceOf(Error);
  });

  it('fails when a later page lists no episodes', async () => {
    mockResponses({ [page1Url]: page1, [page2Url]: '<html></html>' });
    await expect(failedFeed('firecross', seriesId)).resolves.toBeInstanceOf(Error);
  });

  it('reports a later HTTP 404 as a plain failure when page one has a malformed thumbnail URL', async () => {
    const fetchMock = mockResponses({});
    fetchMock.mockResolvedValueOnce(new Response(page1.replace('/covers/9003.jpg', 'http://[')));
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 404 }));
    const error = await failedFeed('firecross', seriesId);
    expect(error).not.toBeInstanceOf(HttpStatusError);
    expect(error.message).toBe(`GET ${page2Url} failed: 404`);
    expect(error.cause).toEqual(new HttpStatusError(page2Url, 404));
  });
});

const newEpisode = `
  <div class="shop-item--episode" data-id="9004">
    <span class="shop-item-info-name">第4話</span>
    <span class="shop-item-info-release">公開：2026/10/1</span>
    <img src="/covers/9004.jpg" />
  </div>`;

describe('firecross first-page checks', () => {
  it('fetches all pages once and returns the same feed after fetching only page one', async () => {
    const seriesId = '43';
    const { page1Url, page2Url, page1, page2 } = seriesPages(seriesId);
    const initial = mockResponses({ [page1Url]: page1, [page2Url]: page2 });
    const feed = await successfulFeed('firecross', seriesId);
    expect(initial.mock.calls.map(([url]) => url)).toEqual([page1Url, page2Url]);
    expect(feed.items.map(({ id }) => id)).toEqual(['9003', '9002', '9001']);

    const unchanged = mockResponses({ [page1Url]: page1 });
    await expect(successfulFeed('firecross', seriesId)).resolves.toEqual(feed);
    expect(unchanged.mock.calls.map(([url]) => url)).toEqual([page1Url]);
  });

  it('refetches all pages when a new episode appears on page one', async () => {
    const seriesId = '44';
    const { page1Url, page2Url, page1, page2 } = seriesPages(seriesId);
    mockResponses({ [page1Url]: page1, [page2Url]: page2 });
    await successfulFeed('firecross', seriesId);

    const changed = mockResponses({ [page1Url]: newEpisode + page1, [page2Url]: page2 });
    const feed = await successfulFeed('firecross', seriesId);
    expect(changed.mock.calls.map(([url]) => url)).toEqual([page1Url, page2Url]);
    expect(feed.items.map(({ id }) => id)).toEqual(['9004', '9003', '9002', '9001']);
  });

  it('keeps the last complete feed after a failed refresh and retries the refresh', async () => {
    const seriesId = '45';
    const { page1Url, page2Url, page1, page2 } = seriesPages(seriesId);
    mockResponses({ [page1Url]: page1, [page2Url]: page2 });
    const initialFeed = await successfulFeed('firecross', seriesId);

    const failed = mockResponses({});
    failed.mockResolvedValueOnce(new Response(newEpisode + page1));
    failed.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const error = await failedFeed('firecross', seriesId);
    expect(error.message).toBe(`GET ${page2Url} failed: 503`);
    expect(error.cause).toEqual(new HttpStatusError(page2Url, 503));
    expect(failed.mock.calls.map(([url]) => url)).toEqual([page1Url, page2Url]);

    const original = mockResponses({ [page1Url]: page1 });
    await expect(successfulFeed('firecross', seriesId)).resolves.toEqual(initialFeed);
    expect(original.mock.calls.map(([url]) => url)).toEqual([page1Url]);

    const retry = mockResponses({ [page1Url]: newEpisode + page1, [page2Url]: page2 });
    const refreshed = await successfulFeed('firecross', seriesId);
    expect(retry.mock.calls.map(([url]) => url)).toEqual([page1Url, page2Url]);
    expect(refreshed.items.map(({ id }) => id)).toEqual(['9004', '9003', '9002', '9001']);
  });

  it('refetches all pages more than 24 hours after the last complete fetch', async () => {
    const seriesId = '46';
    const { page1Url, page2Url, page1, page2 } = seriesPages(seriesId);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-10-01T00:00:00Z'));
    mockResponses({ [page1Url]: page1, [page2Url]: page2 });
    await successfulFeed('firecross', seriesId);

    vi.setSystemTime(new Date('2026-10-01T23:59:00Z'));
    const fresh = mockResponses({ [page1Url]: page1 });
    await successfulFeed('firecross', seriesId);
    expect(fresh.mock.calls.map(([url]) => url)).toEqual([page1Url]);

    vi.setSystemTime(new Date('2026-10-02T00:01:00Z'));
    const updatedPage2 = page2.replace('>第1話<', '>第1話（修正版）<');
    const expired = mockResponses({ [page1Url]: page1, [page2Url]: updatedPage2 });
    const refreshed = await successfulFeed('firecross', seriesId);
    expect(expired.mock.calls.map(([url]) => url)).toEqual([page1Url, page2Url]);
    expect(refreshed.items[2]?.title).toBe('第1話（修正版）');
  });

  it('uses current feed metadata when the episodes are unchanged', async () => {
    const seriesId = '47';
    const { page1Url, page2Url, page1, page2 } = seriesPages(seriesId);
    mockResponses({ [page1Url]: page1, [page2Url]: page2 });
    const feed = await successfulFeed('firecross', seriesId);

    const changed = mockResponses({
      [page1Url]: page1.replace('星の旅', '星の旅 改題').replace('夜空&amp;冒険', '改訂版'),
    });
    await expect(successfulFeed('firecross', seriesId)).resolves.toEqual({
      ...feed,
      title: '星の旅 改題',
      description: '改訂版',
    });
    expect(changed.mock.calls.map(([url]) => url)).toEqual([page1Url]);
  });

  it('returns a first-page HTTP error even when a complete feed is cached', async () => {
    const seriesId = '48';
    const { page1Url, page2Url, page1, page2 } = seriesPages(seriesId);
    mockResponses({ [page1Url]: page1, [page2Url]: page2 });
    const feed = await successfulFeed('firecross', seriesId);

    const failed = mockResponses({});
    failed.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await expect(failedFeed('firecross', seriesId)).resolves.toEqual(
      new HttpStatusError(page1Url, 404),
    );
    expect(failed.mock.calls.map(([url]) => url)).toEqual([page1Url]);

    const recovered = mockResponses({ [page1Url]: page1 });
    await expect(successfulFeed('firecross', seriesId)).resolves.toEqual(feed);
    expect(recovered.mock.calls.map(([url]) => url)).toEqual([page1Url]);
  });
});
