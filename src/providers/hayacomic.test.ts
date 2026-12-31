import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { mockResponses, successfulFeed } from '../fixtures/providers/test-helpers.ts';

const pageUrl = 'https://hayacomic.jp/series/42';

const episode = (id: number, title: string, date?: string): string => `
  <div data-e2e="eli" class="series-eplist-item"><a class="series-eplist-item-link" href="/episodes/${id}">
    <div class="series-eplist-item-fig-wrapper"><figure class="series-eplist-item-fig"><img src="/covers/${id}.jpg" class="series-eplist-item-img" /></figure></div>
    <div class="series-eplist-item-main">
      <h2 class="series-eplist-item-h"><span class="series-eplist-item-h-text">${title}</span></h2>
      <div class="series-eplist-item-meta">${date ? `<div class="series-eplist-item-meta-date">${date}</div>` : ''}<div class="series-eplist-item-meta-fav">1</div></div>
    </div>
  </a></div>`;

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
        ${episode(3, '第3話', '2026/09/10')}${episode(1, '第1話')}${episode(2, '第2話', '2026/09/03')}`,
    });

    const feed = await successfulFeed('hayacomic', '42');

    expect(feed.items).toEqual([
      {
        id: '3',
        title: '第3話',
        url: 'https://hayacomic.jp/episodes/3',
        date: '2026/09/10',
        thumbnail: 'https://hayacomic.jp/covers/3.jpg',
      },
      {
        id: '1',
        title: '第1話',
        url: 'https://hayacomic.jp/episodes/1',
        thumbnail: 'https://hayacomic.jp/covers/1.jpg',
      },
      {
        id: '2',
        title: '第2話',
        url: 'https://hayacomic.jp/episodes/2',
        date: '2026/09/03',
        thumbnail: 'https://hayacomic.jp/covers/2.jpg',
      },
    ]);
  });

  it('takes the feed title from the page title before the separator', async () => {
    mockResponses({ [pageUrl]: `<title>星の旅 | ハヤコミ</title>${episode(1, '第1話')}` });

    expect((await successfulFeed('hayacomic', '42')).title).toBe('星の旅');
  });
});
