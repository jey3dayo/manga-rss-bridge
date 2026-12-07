import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.ts';
import { firecrossFixture } from './fixtures/providers/firecross.ts';
import { nextDataPage } from './fixtures/providers/gangan-online.ts';
import {
  mangaOneApiUrl,
  mangaOneChapterList,
  mangaOnePage,
} from './fixtures/providers/manga-one.ts';
import { pixivEpisodesUrl, pixivWork, pixivWorkUrl } from './fixtures/providers/pixiv-comic.ts';
import { listProviders } from './providers/index.ts';

type Upstream = { status?: number; body?: string | Uint8Array; delayMs?: number };

const serveUpstream = (routes: Record<string, Upstream>) =>
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input) => {
      const route = routes[String(input)];
      if (!route) throw new Error(`Unexpected request: ${String(input)}`);
      if (route.delayMs) await new Promise((resolve) => setTimeout(resolve, route.delayMs));
      const status = route.status ?? 200;
      return new Response(status === 200 ? (route.body ?? '') : null, { status });
    }),
  );

const statusOf = async (path: string): Promise<number> =>
  (await createApp(listProviders()).request(path)).status;

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const firecrossPage = (page: number) =>
  `https://firecross.jp/ebook/series/42?sort=latest&page=${page}`;
const firecrossHtml = (page: number): string => {
  const html = firecrossFixture.responses[firecrossPage(page)];
  if (typeof html !== 'string') throw new Error(`Missing Firecross fixture page ${page}`);
  return html;
};

const ganganPage = 'https://www.ganganonline.com/title/42';
const ganganData = 'https://www.ganganonline.com/_next/data/build-42/title/42.json';
const mangaOneViewer = 'https://manga-one.com/viewer/303';

describe('upstream 404 means a missing work only for the work page itself', () => {
  describe('firecross', () => {
    it('answers 404 when the series page is missing', async () => {
      serveUpstream({ [firecrossPage(1)]: { status: 404 } });

      expect(await statusOf('/firecross/42.xml')).toBe(404);
    });

    it('answers 502 when a later page is missing', async () => {
      serveUpstream({
        [firecrossPage(1)]: { body: firecrossHtml(1) },
        [firecrossPage(2)]: { status: 404 },
      });

      expect(await statusOf('/firecross/42.xml')).toBe(502);
    });

    it('serves the feed when every page is available', async () => {
      serveUpstream({
        [firecrossPage(1)]: { body: firecrossHtml(1) },
        [firecrossPage(2)]: { body: firecrossHtml(2) },
      });

      expect(await statusOf('/firecross/42.xml')).toBe(200);
    });
  });

  describe('manga-one', () => {
    it('answers 404 when the viewer page is missing', async () => {
      serveUpstream({ [mangaOneViewer]: { status: 404 } });

      expect(await statusOf('/manga-one/303.xml')).toBe(404);
    });

    it('answers 502 when the chapter list API is missing', async () => {
      serveUpstream({
        [mangaOneViewer]: { body: mangaOnePage },
        [mangaOneApiUrl(1)]: { status: 404 },
      });

      expect(await statusOf('/manga-one/303.xml')).toBe(502);
    });

    it('answers 502 when a later chapter list page is missing', async () => {
      serveUpstream({
        [mangaOneViewer]: { body: mangaOnePage },
        [mangaOneApiUrl(1)]: { body: mangaOneChapterList([{ id: 303, title: '第3話' }], 50) },
        [mangaOneApiUrl(2)]: { status: 404 },
      });

      expect(await statusOf('/manga-one/303.xml')).toBe(502);
    });
  });

  describe('gangan-online', () => {
    it('answers 404 when the title page is missing', async () => {
      serveUpstream({ [ganganPage]: { status: 404 } });

      expect(await statusOf('/gangan-online/42.xml')).toBe(404);
    });

    it('answers 502 when the data endpoint is missing', async () => {
      serveUpstream({
        [ganganPage]: { body: nextDataPage({ buildId: 'build-42' }) },
        [ganganData]: { status: 404 },
      });

      expect(await statusOf('/gangan-online/42.xml')).toBe(502);
    });
  });

  describe('pixiv-comic', () => {
    const work = { body: JSON.stringify(pixivWork) };

    it.each([
      ['work answers first', { status: 404 }, { status: 404, delayMs: 20 }],
      ['episodes answer first', { status: 404, delayMs: 20 }, { status: 404 }],
    ])(
      'answers 404 when the work is missing and the %s',
      async (_name, workRoute, episodesRoute) => {
        serveUpstream({ [pixivWorkUrl]: workRoute, [pixivEpisodesUrl]: episodesRoute });

        expect(await statusOf('/pixiv-comic/42.xml')).toBe(404);
      },
    );

    it('answers 404 when the work is missing but the episode list exists', async () => {
      serveUpstream({
        [pixivWorkUrl]: { status: 404, delayMs: 20 },
        [pixivEpisodesUrl]: { body: JSON.stringify({ data: { episodes: [] } }) },
      });

      expect(await statusOf('/pixiv-comic/42.xml')).toBe(404);
    });

    it.each([
      ['work answers first', { status: 404 }, { status: 503, delayMs: 20 }],
      ['episodes answer first', { status: 404, delayMs: 20 }, { status: 503 }],
    ])(
      'answers 404 when the work is missing and the episode list fails with 503 and the %s',
      async (_name, workRoute, episodesRoute) => {
        serveUpstream({ [pixivWorkUrl]: workRoute, [pixivEpisodesUrl]: episodesRoute });

        expect(await statusOf('/pixiv-comic/42.xml')).toBe(404);
      },
    );

    it.each([
      ['work answers first', work, { status: 404, delayMs: 20 }],
      ['episodes answer first', { ...work, delayMs: 20 }, { status: 404 }],
    ])(
      'answers 502 when only the episode list is missing and the %s',
      async (_name, workRoute, episodesRoute) => {
        serveUpstream({ [pixivWorkUrl]: workRoute, [pixivEpisodesUrl]: episodesRoute });

        expect(await statusOf('/pixiv-comic/42.xml')).toBe(502);
      },
    );
  });
});
