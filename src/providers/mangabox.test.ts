import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { mockResponses, successfulFeed } from '../fixtures/providers/test-helpers.ts';

const pageUrl = 'https://www.mangabox.me/reader/42/episodes/all/';

const thumbnailUrl = (id: number): string => `https://image-c.cdn.mangabox.me/thumb/${id}.png`;

const episode = (id: number, title: string): string => `
  <li class="_episodes__item_o9cay_77"><a href="/reader/42/episodes/${id}/" rel="noopener noreferrer" target="_blank" class="_episodes__content_o9cay_83 _episode_o9cay_73"><img src="${thumbnailUrl(id)}" alt class="_episode__thumbnail_o9cay_111"><div class="_episode__info_o9cay_121 _text_o9cay_125"><p class="_volume_o9cay_134">${title}</p><!--[--><!----><!--]--></div><!--[--><!----><!----><!--]--></a></li>`;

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

describe('mangabox episode parsing', () => {
  it('links episodes in page order from absolute reader paths', async () => {
    mockResponses({
      [pageUrl]: `<meta property="og:title" content="星の旅" />${episode(3, '第3話')}${episode(1, '第1話')}${episode(2, '第2話')}`,
    });

    const feed = await successfulFeed('mangabox', '42');

    expect(feed.title).toBe('星の旅');
    expect(feed.link).toBe(pageUrl);
    expect(feed.items).toEqual([
      {
        id: '3',
        title: '第3話',
        url: 'https://www.mangabox.me/reader/42/episodes/3/',
        thumbnail: thumbnailUrl(3),
      },
      {
        id: '1',
        title: '第1話',
        url: 'https://www.mangabox.me/reader/42/episodes/1/',
        thumbnail: thumbnailUrl(1),
      },
      {
        id: '2',
        title: '第2話',
        url: 'https://www.mangabox.me/reader/42/episodes/2/',
        thumbnail: thumbnailUrl(2),
      },
    ]);
  });

  it.each([
    ['毎日¥0 第5話', '第5話'],
    ['無料 第5話', '第5話'],
    ['第5話 コイン', '第5話'],
    ['先読み  第5話   後編', '第5話 後編'],
    ['毎日¥0 無料 第5話 コイン 先読み', '第5話'],
  ])('strips access labels written inside the volume title: %j', async (label, title) => {
    mockResponses({ [pageUrl]: episode(5, label) });

    expect((await successfulFeed('mangabox', '42')).items[0]?.title).toBe(title);
  });

  it('keeps the original text when the volume title has only access labels', async () => {
    mockResponses({ [pageUrl]: episode(5, '無料 先読み') });

    expect((await successfulFeed('mangabox', '42')).items[0]?.title).toBe('無料 先読み');
  });

  it.each(['毎日¥0', '無料', 'コイン', '先読み'])(
    'falls back to the episode id when only the access label %j is present',
    async (label) => {
      mockResponses({
        [pageUrl]: `<li class="_episodes__item_o9cay_77"><a href="/reader/42/episodes/5/"><div class="_episode__info_o9cay_121"></div><span class="_rentalLabel_ily7d_1 _rentalLabel--free_ily7d_12">${label}</span></a></li>`,
      });

      expect((await successfulFeed('mangabox', '42')).items[0]).toMatchObject({
        id: '5',
        title: '5',
      });
    },
  );
});
