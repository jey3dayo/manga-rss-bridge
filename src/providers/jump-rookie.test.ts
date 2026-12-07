import { afterEach, describe, expect, it, vi } from 'vitest';
import { failedFeed, mockResponses, successfulFeed } from '../fixtures/providers/test-helpers.ts';
import { HttpStatusError } from '../lib/http.ts';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const seriesUrl = 'https://rookie.shonenjump.com/series/42';

const titlesFor = async (episodeMarkup: string): Promise<string[]> => {
  mockResponses({
    [seriesUrl]: `<li class="episode-wrapper"><a class="episode-content" href="/series/42/202">${episodeMarkup}</a></li>`,
  });
  return (await successfulFeed('jump-rookie', '42')).items.map((item) => item.title);
};

describe('jump-rookie episode titles', () => {
  it.each([
    ['with an episode-title span', '<span class="episode-title">第2話 &amp;#65;</span>'],
    ['from the whole block when the span is missing', '第2話 &amp;#65;'],
  ])('decodes once %s', async (_name, markup) => {
    expect(await titlesFor(markup)).toEqual(['第2話 &#65;']);
  });

  it.each([
    [
      'with an episode-title span',
      '<span class="episode-title">第2話 &#65;&nbsp;<b>後編</b></span>',
    ],
    ['from the whole block when the span is missing', '第2話 &#65;&nbsp;<b>後編</b>'],
  ])('decodes numeric references and tags %s', async (_name, markup) => {
    expect(await titlesFor(markup)).toEqual(['第2話 A 後編']);
  });
});

const episodeBlock = (seriesId: string, episodeId: number, title: string): string =>
  `<li class="episode-wrapper"><a class="episode-content" href="/series/${seriesId}/${episodeId}"><span class="episode-title">${title}</span></a></li>`;

describe('jump-rookie episode structure', () => {
  it('keeps the page order, drops other series and duplicate links', async () => {
    mockResponses({
      [seriesUrl]: [
        episodeBlock('42', 3, '第3話'),
        episodeBlock('other', 9, '別の作品'),
        episodeBlock('42', 1, '第1話'),
        episodeBlock('42', 2, '第2話'),
        episodeBlock('42', 3, '第3話 重複'),
      ].join(''),
    });

    const feed = await successfulFeed('jump-rookie', '42');

    expect(feed.items).toEqual([
      { id: '3', title: '第3話', url: `${seriesUrl}/3` },
      { id: '1', title: '第1話', url: `${seriesUrl}/1` },
      { id: '2', title: '第2話', url: `${seriesUrl}/2` },
    ]);
  });

  it('reads the feed title and description from the page metadata', async () => {
    mockResponses({
      [seriesUrl]: `<meta property="og:title" content="星の旅" />
        <meta name="description" content="旅の記録" />${episodeBlock('42', 1, '第1話')}`,
    });

    const feed = await successfulFeed('jump-rookie', '42');

    expect(feed.title).toBe('星の旅');
    expect(feed.description).toBe('旅の記録');
    expect(feed.link).toBe(seriesUrl);
  });

  it('falls back to a generated title and empty description without metadata', async () => {
    mockResponses({ [seriesUrl]: episodeBlock('42', 1, '第1話') });

    const feed = await successfulFeed('jump-rookie', '42');

    expect(feed.title).toBe('ジャンプルーキー！ 42');
    expect(feed.description).toBe('');
  });

  it('resolves a relative thumbnail against the series page', async () => {
    mockResponses({
      [seriesUrl]: `<li class="episode-wrapper"><a class="episode-content" href="/series/42/1">
        <span class="episode-title">第1話</span><img src="/covers/1.jpg" /></a></li>`,
    });

    expect((await successfulFeed('jump-rookie', '42')).items[0]?.thumbnail).toBe(
      'https://rookie.shonenjump.com/covers/1.jpg',
    );
  });

  it('fails when the series page lists no episode of that series', async () => {
    mockResponses({ [seriesUrl]: episodeBlock('other', 9, '別の作品') });

    expect((await failedFeed('jump-rookie', '42')).message).toBe(
      'jump-rookie: episode list is empty',
    );
  });

  it('returns an upstream 404 as an HttpStatusError', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => new Response(null, { status: 404 })),
    );

    const error = await failedFeed('jump-rookie', '42');

    expect(error).toBeInstanceOf(HttpStatusError);
    expect(error).toMatchObject({ status: 404, message: `GET ${seriesUrl} failed: 404` });
  });
});
