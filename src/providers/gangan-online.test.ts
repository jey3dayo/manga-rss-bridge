import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ganganTitle, nextDataPage } from '../fixtures/providers/gangan-online.ts';
import { failedFeed, mockResponses, successfulFeed } from '../fixtures/providers/test-helpers.ts';
import { Result } from '../lib/result.ts';
import { ganganOnlineProvider } from './gangan-online.ts';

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

describe('Gangan ONLINE response branches', () => {
  const pageUrl = 'https://www.ganganonline.com/title/42';

  it.each([undefined, 'build-42'])('uses embedded title data with buildId %s', async (buildId) => {
    const fetchMock = mockResponses({
      [pageUrl]: nextDataPage({
        buildId,
        props: { pageProps: { data: { default: ganganTitle } } },
      }),
    });
    const feed = await successfulFeed('gangan-online', '42');

    expect(feed).toMatchObject({ title: '星の旅', description: '星野\n旅の記録', link: pageUrl });
    expect(feed.items.map(({ id, title }) => ({ id, title }))).toEqual([
      { id: '12', title: '第12話' },
      { id: 'chapter/a', title: 'chapter chapter/a' },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('fetches the data endpoint when embedded chapters contain no feed items', async () => {
    const dataUrl = 'https://www.ganganonline.com/_next/data/build-42/title/42.json';
    const chapters = [{ id: 1, mainText: '次回更新：12月1日' }, { id: '  ' }, {}];
    const fetchMock = mockResponses({
      [pageUrl]: nextDataPage({
        buildId: 'build-42',
        props: { pageProps: { data: { default: { titleName: '埋め込みの題名', chapters } } } },
      }),
      [dataUrl]: JSON.stringify({ pageProps: { data: { default: ganganTitle } } }),
    });

    const feed = await successfulFeed('gangan-online', '42');
    expect(feed.items.map(({ id }) => id)).toEqual(['12', 'chapter/a']);
    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([pageUrl, dataUrl]);
  });

  it('serves title data that has only the required fields', async () => {
    mockResponses({
      [pageUrl]: nextDataPage({
        props: {
          pageProps: { data: { default: { titleName: '星の旅', chapters: [{ id: 12 }] } } },
        },
      }),
    });

    expect(await successfulFeed('gangan-online', '42')).toEqual({
      title: '星の旅',
      link: pageUrl,
      description: '',
      items: [{ id: '12', title: 'chapter 12', url: `${pageUrl}/chapter/12` }],
    });
  });

  it.each([
    ['titleName', { chapters: [{ id: 12 }] }],
    ['chapters', { titleName: '星の旅' }],
    ['both fields', {}],
  ])(
    'fails with a schema error when the embedded title lacks %s and there is no build id',
    async (_name, title) => {
      const fetchMock = mockResponses({
        [pageUrl]: nextDataPage({ props: { pageProps: { data: { default: title } } } }),
      });

      expect((await failedFeed('gangan-online', '42')).name).toBe('ZodError');
      expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([pageUrl]);
    },
  );

  describe('with a build id', () => {
    const dataUrl = 'https://www.ganganonline.com/_next/data/build-42/title/42.json';
    const embeddedPage = (title: unknown) =>
      nextDataPage({
        buildId: 'build-42',
        props: { pageProps: { data: { default: title } } },
      });
    const endpointBody = (title: unknown) =>
      JSON.stringify({ pageProps: { data: { default: title } } });

    it.each([
      ['titleName', { chapters: [{ id: 12, mainText: '第12話' }] }],
      ['chapters', { titleName: '埋め込みだけの題名' }],
    ])(
      'falls back to the data endpoint when the embedded title lacks %s',
      async (_name, embedded) => {
        const fetchMock = mockResponses({
          [pageUrl]: embeddedPage(embedded),
          [dataUrl]: endpointBody(ganganTitle),
        });

        const feed = await successfulFeed('gangan-online', '42');

        expect(feed.title).toBe('星の旅');
        expect(feed.items.map(({ id }) => id)).toEqual(['12', 'chapter/a']);
        expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([pageUrl, dataUrl]);
      },
    );

    it.each([
      ['titleName', { chapters: [{ id: 12, mainText: '第12話' }] }],
      ['chapters', { titleName: '星の旅' }],
    ])(
      'fails with a schema error when neither the embedded title nor the endpoint has %s',
      async (_name, title) => {
        const fetchMock = mockResponses({
          [pageUrl]: embeddedPage(title),
          [dataUrl]: endpointBody(title),
        });

        expect((await failedFeed('gangan-online', '42')).name).toBe('ZodError');
        expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([pageUrl, dataUrl]);
      },
    );
  });

  it.each([
    ['missing Next data', '<html></html>', 'Error'],
    [
      'invalid JSON',
      '<script id="__NEXT_DATA__" type="application/json">{</script>',
      'SyntaxError',
    ],
    ['invalid build id', nextDataPage({ buildId: 123 }), 'ZodError'],
    [
      'invalid embedded title name',
      nextDataPage({
        props: { pageProps: { data: { default: { titleName: 123, chapters: [] } } } },
      }),
      'ZodError',
    ],
    [
      'invalid embedded chapters',
      nextDataPage({
        props: { pageProps: { data: { default: { titleName: '星の旅', chapters: 'none' } } } },
      }),
      'ZodError',
    ],
  ])('returns an Error Result for %s', async (_name, html, errorName) => {
    const fetchMock = mockResponses({ [pageUrl]: html });
    expect((await failedFeed('gangan-online', '42')).name).toBe(errorName);
    expect(fetchMock.mock.calls.map(([input]) => String(input))).toEqual([pageUrl]);
  });

  it('validates build-endpoint title data rather than accepting an invalid chapter', async () => {
    mockResponses({
      [pageUrl]: nextDataPage({ buildId: 'build-42' }),
      'https://www.ganganonline.com/_next/data/build-42/title/42.json': JSON.stringify({
        pageProps: { data: { default: { titleName: '星の旅', chapters: [{ id: null }] } } },
      }),
    });
    expect((await failedFeed('gangan-online', '42')).name).toBe('ZodError');
  });
});

describe('providers', () => {
  it('skips Gangan ONLINE chapters with blank ids', async () => {
    const nextData = {
      props: {
        pageProps: {
          data: {
            default: {
              titleName: 'Gangan',
              chapters: [
                { id: '', mainText: 'blank' },
                { id: '   ', mainText: 'spaces' },
                { id: '  123  ', mainText: 'valid' },
              ],
            },
          },
        },
      },
    };
    const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script>`;
    const fetchMock: typeof fetch = async () => new Response(html);
    vi.stubGlobal('fetch', fetchMock);

    const result = await ganganOnlineProvider.fetchFeed('2061');
    if (Result.isFailure(result)) throw result.error;

    expect(result.value.items).toHaveLength(1);
    expect(result.value.items[0]?.id).toBe('123');
  });

  it('skips the next-update notice entry, whose chapter page does not exist yet', async () => {
    const nextData = {
      props: {
        pageProps: {
          data: {
            default: {
              titleName: 'Gangan',
              chapters: [
                { id: 131999, mainText: '次回更新：1月2日' },
                { id: 123096, mainText: '第十八話-3' },
              ],
            },
          },
        },
      },
    };
    const html = `<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(nextData)}</script>`;
    const fetchMock: typeof fetch = async () => new Response(html);
    vi.stubGlobal('fetch', fetchMock);

    const result = await ganganOnlineProvider.fetchFeed('1552');
    if (Result.isFailure(result)) throw result.error;

    expect(result.value.items.map((item) => item.id)).toEqual(['123096']);
  });
});
