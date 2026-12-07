import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { failedFeed, mockResponses, successfulFeed } from '../fixtures/providers/test-helpers.ts';
import { HttpStatusError } from '../lib/http.ts';

const pageUrl = 'https://hayacomic.jp/series/42';

const episode = (id: number, title: string, date?: string): string => `
  <li class="series-eplist-item"><a href="/episodes/${id}">
    <span class="series-eplist-item-h-text">${title}</span>
    ${date ? `<div class="series-eplist-item-meta-date">${date}</div>` : ''}
  </a></li>`;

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

describe('hayacomic episode parsing', () => {
  it('keeps the page order and links every episode', async () => {
    mockResponses({
      [pageUrl]: `<title>星の旅 | ハヤコミ</title>
        ${episode(3, '第3話', '2026/09/10')}${episode(2, '第2話', '2026/09/03')}${episode(1, '第1話')}`,
    });

    const feed = await successfulFeed('hayacomic', '42');

    expect(feed.items).toEqual([
      { id: '3', title: '第3話', url: 'https://hayacomic.jp/episodes/3', date: '2026/09/10' },
      { id: '2', title: '第2話', url: 'https://hayacomic.jp/episodes/2', date: '2026/09/03' },
      { id: '1', title: '第1話', url: 'https://hayacomic.jp/episodes/1' },
    ]);
  });

  it('takes the feed title from the page title before the separator', async () => {
    mockResponses({ [pageUrl]: `<title>星の旅 | ハヤコミ</title>${episode(1, '第1話')}` });

    expect((await successfulFeed('hayacomic', '42')).title).toBe('星の旅');
  });

  it('falls back to a generated feed title when the page has none', async () => {
    mockResponses({ [pageUrl]: episode(1, '第1話') });

    expect((await successfulFeed('hayacomic', '42')).title).toBe('ハヤコミ 42');
  });

  it('ignores list entries that do not link to an episode', async () => {
    mockResponses({
      [pageUrl]: `<li class="series-eplist-item"><a href="/news/1">お知らせ</a></li>${episode(1, '第1話')}`,
    });

    expect((await successfulFeed('hayacomic', '42')).items.map((item) => item.id)).toEqual(['1']);
  });

  it('percent-encodes the series id in the request URL', async () => {
    const fetchMock = mockResponses({
      'https://hayacomic.jp/series/a%2Fb': episode(1, '第1話'),
    });

    await successfulFeed('hayacomic', 'a/b');

    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([
      'https://hayacomic.jp/series/a%2Fb',
    ]);
  });
});

describe('hayacomic failures', () => {
  it('fails when the series page lists no episodes', async () => {
    mockResponses({ [pageUrl]: '<title>星の旅 | ハヤコミ</title>' });

    expect((await failedFeed('hayacomic', '42')).message).toBe('hayacomic: episode list is empty');
  });

  it('returns an upstream 404 as an HttpStatusError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => new Response(null, { status: 404 })),
    );

    expect(await failedFeed('hayacomic', '42')).toEqual(new HttpStatusError(pageUrl, 404));
  });
});
