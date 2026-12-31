import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { mockResponses } from '../fixtures/providers/test-helpers.ts';
import { HttpStatusError } from '../lib/http.ts';
import { Result } from '../lib/result.ts';
import { createHtmlListProvider } from './html-list.ts';

const pageUrl = 'https://example.test/series/42';

const provider = (overrides: Partial<Parameters<typeof createHtmlListProvider>[0]> = {}) =>
  createHtmlListProvider({
    id: 'sample',
    siteName: 'サンプル',
    url: (identifier) => `https://example.test/series/${identifier}`,
    itemClass: 'ep',
    linkPattern: /<a[^>]+href=["']([^"']+)["']/i,
    titlePattern: /<span class="t">([\s\S]*?)<\/span>/i,
    datePattern: /<time>([\s\S]*?)<\/time>/i,
    thumbnailPattern: /<img[^>]+src=["']([^"']+)["']/i,
    feedTitle: (_html, identifier) => `feed ${identifier}`,
    ...overrides,
  });

const fetchFeed = async (html: string, overrides = {}) => {
  mockResponses({ [pageUrl]: html });
  return provider(overrides).fetchFeed('42');
};

const feedOf = async (html: string, overrides = {}) => {
  const result = await fetchFeed(html, overrides);
  if (Result.isFailure(result)) throw result.error;
  return result.value;
};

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

describe('html list provider item extraction', () => {
  it('builds items from blocks and resolves relative links against the page', async () => {
    const feed = await feedOf(`
      <meta name="description" content="紹介文" />
      <li class="ep"><a href="/episodes/2.html"><span class="t">第2話 &amp; 後編</span>
        <time> 2026/09/03 </time><img src="/img/2.jpg" /></a></li>
      <li class="ep"><a href="/episodes/3"><span class="t">第3話</span></a></li>
      <li class="ep"><a href="https://cdn.example.test/episodes/1"><span class="t">第1話</span></a></li>`);

    expect(feed).toEqual({
      title: 'feed 42',
      link: pageUrl,
      description: '紹介文',
      items: [
        {
          id: '2',
          title: '第2話 & 後編',
          url: 'https://example.test/episodes/2.html',
          date: '2026/09/03',
          thumbnail: 'https://example.test/img/2.jpg',
        },
        { id: '3', title: '第3話', url: 'https://example.test/episodes/3' },
        { id: '1', title: '第1話', url: 'https://cdn.example.test/episodes/1' },
      ],
    });
  });

  it('skips blocks without a link and keeps only the first block per URL', async () => {
    const feed = await feedOf(`
      <li class="ep"><span class="t">リンク無し</span></li>
      <li class="ep"><a href="/episodes/1"><span class="t">第1話</span></a></li>
      <li class="ep"><a href="/episodes/1"><span class="t">第1話 重複</span></a></li>`);

    expect(feed.items.map((item) => item.title)).toEqual(['第1話']);
  });

  it('falls back to the whole block text when no title pattern is configured', async () => {
    const feed = await feedOf('<li class="ep"><a href="/episodes/1">第1話 <b>前編</b></a></li>', {
      titlePattern: undefined,
    });

    expect(feed.items[0]?.title).toBe('第1話 前編');
  });

  it('falls back to the id from the URL for an empty title', async () => {
    const feed = await feedOf(
      '<li class="ep"><a href="/episodes/7"><span class="t"> </span></a></li>',
    );

    expect(feed.items[0]?.title).toBe('7');
  });

  it('keeps the raw title when cleaning it leaves nothing', async () => {
    const feed = await feedOf(
      '<li class="ep"><a href="/episodes/7"><span class="t">無料</span></a></li>',
      { cleanItemTitle: () => '' },
    );

    expect(feed.items[0]?.title).toBe('無料');
  });

  it('omits date and thumbnail when they are missing', async () => {
    const feed = await feedOf(
      '<li class="ep"><a href="/episodes/1"><span class="t">第1話</span></a></li>',
    );

    expect(feed.items[0]).toEqual({
      id: '1',
      title: '第1話',
      url: 'https://example.test/episodes/1',
    });
  });

  it('defaults the description to an empty string', async () => {
    const feed = await feedOf(
      '<li class="ep"><a href="/episodes/1"><span class="t">第1話</span></a></li>',
    );

    expect(feed.description).toBe('');
  });
});

describe('html list provider failures', () => {
  it('fails when no block yields an item', async () => {
    mockResponses({ [pageUrl]: '<li class="ep"><span class="t">リンク無し</span></li>' });

    const result = await provider().fetchFeed('42');
    expect(Result.unwrapError(result).message).toBe('sample: episode list is empty');
  });

  it('returns an upstream 404 as an HttpStatusError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => new Response(null, { status: 404 })),
    );

    const result = await provider().fetchFeed('42');

    const error = Result.unwrapError(result);

    expect(error).toBeInstanceOf(HttpStatusError);
    expect(error).toMatchObject({ status: 404, message: `GET ${pageUrl} failed: 404` });
  });

  it('passes the request init to the fetch', async () => {
    const fetchMock = mockResponses({
      [pageUrl]: '<li class="ep"><a href="/episodes/1"><span class="t">第1話</span></a></li>',
    });

    await provider({ init: { headers: { 'x-sample': '1' } } }).fetchFeed('42');

    expect(new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get('x-sample')).toBe('1');
  });
});
