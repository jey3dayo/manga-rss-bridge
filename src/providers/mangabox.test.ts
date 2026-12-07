import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { failedFeed, mockResponses, successfulFeed } from '../fixtures/providers/test-helpers.ts';
import { HttpStatusError } from '../lib/http.ts';

const pageUrl = 'https://www.mangabox.me/reader/42/episodes/all/';

const labelled = (id: number, label: string): string => `
  <li class="_episodes__item"><a href="/reader/42/episodes/${id}">
    <div class="_volume_title">${label}</div></a></li>`;

const plain = (id: number, label: string): string => `
  <li class="_episodes__item"><a href="/reader/42/episodes/${id}"><span>${label}</span></a></li>`;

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
      [pageUrl]: `<title>星の旅｜マンガボックス</title>${plain(3, '第3話')}${plain(1, '第1話')}${plain(2, '第2話')}`,
    });

    const feed = await successfulFeed('mangabox', '42');

    expect(feed.title).toBe('星の旅');
    expect(feed.link).toBe(pageUrl);
    expect(feed.items).toEqual([
      { id: '3', title: '第3話', url: 'https://www.mangabox.me/reader/42/episodes/3' },
      { id: '1', title: '第1話', url: 'https://www.mangabox.me/reader/42/episodes/1' },
      { id: '2', title: '第2話', url: 'https://www.mangabox.me/reader/42/episodes/2' },
    ]);
  });

  it.each([
    ['毎日¥0 第5話', '第5話'],
    ['無料 第5話', '第5話'],
    ['第5話 コイン', '第5話'],
    ['先読み  第5話   後編', '第5話 後編'],
    ['毎日¥0 無料 第5話 コイン 先読み', '第5話'],
  ])('strips access labels from the volume title %j', async (label, title) => {
    mockResponses({ [pageUrl]: labelled(5, label) });

    expect((await successfulFeed('mangabox', '42')).items[0]?.title).toBe(title);
  });

  it('keeps the original title when it consists only of access labels', async () => {
    mockResponses({ [pageUrl]: labelled(5, '無料 先読み') });

    expect((await successfulFeed('mangabox', '42')).items[0]?.title).toBe('無料 先読み');
  });

  it('reads the thumbnail when the entry has an image', async () => {
    mockResponses({
      [pageUrl]: `<li class="_episodes__item"><a href="/reader/42/episodes/5">
        <div class="_volume_title">第5話</div><img src="/covers/5.jpg" /></a></li>`,
    });

    expect((await successfulFeed('mangabox', '42')).items[0]?.thumbnail).toBe(
      'https://www.mangabox.me/covers/5.jpg',
    );
  });

  it('ignores list entries that do not link to a reader episode', async () => {
    mockResponses({
      [pageUrl]: `<li class="_episodes__item"><a href="/news/1">お知らせ</a></li>${plain(1, '第1話')}`,
    });

    expect((await successfulFeed('mangabox', '42')).items.map((item) => item.id)).toEqual(['1']);
  });

  it('percent-encodes the reader id in the request URL', async () => {
    const fetchMock = mockResponses({
      'https://www.mangabox.me/reader/a%2Fb/episodes/all/': plain(1, '第1話'),
    });

    await successfulFeed('mangabox', 'a/b');

    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([
      'https://www.mangabox.me/reader/a%2Fb/episodes/all/',
    ]);
  });
});

describe('mangabox failures', () => {
  it('fails when the reader page lists no episodes', async () => {
    mockResponses({ [pageUrl]: '<title>星の旅｜マンガボックス</title>' });

    expect((await failedFeed('mangabox', '42')).message).toBe('mangabox: episode list is empty');
  });

  it('returns an upstream 404 as an HttpStatusError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => new Response(null, { status: 404 })),
    );

    const error = await failedFeed('mangabox', '42');

    expect(error).toBeInstanceOf(HttpStatusError);
    expect(error).toMatchObject({ status: 404, message: `GET ${pageUrl} failed: 404` });
  });
});
