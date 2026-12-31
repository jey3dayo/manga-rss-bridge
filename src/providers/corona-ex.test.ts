import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { coronaExNextData } from '../fixtures/providers/corona-ex.ts';
import { nextDataPage } from '../fixtures/providers/gangan-online.ts';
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

describe('corona-ex response branches', () => {
  const pageUrl = 'https://to-corona-ex.com/comics/42';

  it.each(['', '   ', '0', '042', 'abc', '42/43'])(
    'rejects invalid comic ID %j without requesting the comic page',
    async (identifier) => {
      await expect(failedFeed('corona-ex', identifier)).resolves.toBeInstanceOf(Error);
      expect(fetch).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['no next data', '<html></html>'],
    ['unparseable next data', '<script id="__NEXT_DATA__" type="application/json">{</script>'],
    ['missing comic', nextDataPage({ props: { pageProps: {} } })],
    [
      'missing latest episode',
      nextDataPage({
        props: {
          pageProps: { fallbackData: { comic: { id: 42, title: '星の旅' } } },
        },
      }),
    ],
    [
      'comic id mismatch',
      nextDataPage({
        props: {
          pageProps: {
            fallbackData: {
              comic: {
                ...coronaExNextData.props.pageProps.fallbackData.comic,
                id: 43,
              },
            },
          },
        },
      }),
    ],
    [
      'invalid published_at',
      nextDataPage({
        props: {
          pageProps: {
            fallbackData: {
              comic: {
                ...coronaExNextData.props.pageProps.fallbackData.comic,
                latest_episode: {
                  ...coronaExNextData.props.pageProps.fallbackData.comic.latest_episode,
                  published_at: 'not-a-date',
                },
              },
            },
          },
        },
      }),
    ],
  ])('returns an Error Result for %s', async (_name, html) => {
    mockResponses({ [pageUrl]: html });
    await expect(failedFeed('corona-ex', '42')).resolves.toBeInstanceOf(Error);
  });
});

describe('corona-ex schema contract', () => {
  const pageUrl = 'https://to-corona-ex.com/comics/42';
  const { comic } = coronaExNextData.props.pageProps.fallbackData;
  const pageWith = (override: Record<string, unknown>) =>
    nextDataPage({
      props: { pageProps: { fallbackData: { comic: { ...comic, ...override } } } },
    });
  const withoutKey = <T extends Record<string, unknown>>(value: T, key: string) =>
    Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));
  const episodeWith = (override: Record<string, unknown>) =>
    pageWith({ latest_episode: { ...comic.latest_episode, ...override } });
  const episodeWithout = (key: string) =>
    pageWith({ latest_episode: withoutKey(comic.latest_episode, key) });

  it.each([
    ['comic id', pageWith({ id: undefined })],
    ['comic title', pageWith({ title: undefined })],
    ['an empty comic title', pageWith({ title: '' })],
    ['latest episode id', episodeWithout('id')],
    ['latest episode title', episodeWithout('title')],
    ['an empty latest episode title', episodeWith({ title: '' })],
    ['latest episode published_at', episodeWithout('published_at')],
    ['an empty latest episode published_at', episodeWith({ published_at: '' })],
  ])('fails the feed with a schema error when %s is missing or empty', async (_name, html) => {
    mockResponses({ [pageUrl]: html });

    expect((await failedFeed('corona-ex', '42')).name).toBe('ZodError');
  });

  it('serves the latest episode when the comic has no description', async () => {
    mockResponses({ [pageUrl]: pageWith({ description: undefined }) });

    const feed = await successfulFeed('corona-ex', '42');

    expect(feed.description).toBe('');
    expect(feed.items.map(({ id }) => id)).toEqual(['9001']);
  });
});
