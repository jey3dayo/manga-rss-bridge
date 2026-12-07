import {
  ACCEPT_LANGUAGES,
  BROWSER_USER_AGENT,
  HTTP_HEADERS,
  MIME_TYPES,
} from '../constants/http.ts';
import { PROVIDERS } from '../constants/providers.ts';
import { requireFeedItems } from '../lib/feed.ts';
import { titleBeforeSeparator } from '../lib/feed-title.ts';
import { asAuxiliaryRequest, fetchText } from '../lib/http.ts';
import { absoluteUrl, extractBlocksByClass, extractMetaContent, stripTags } from '../lib/html.ts';
import { Result, toError } from '../lib/result.ts';
import type { FeedItem } from '../types/feed.ts';
import { createProvider } from './create-provider.ts';

const browserHeaders = {
  [HTTP_HEADERS.accept]: MIME_TYPES.browserHtml,
  [HTTP_HEADERS.acceptLanguage]: ACCEPT_LANGUAGES.japaneseBrowser,
  [HTTP_HEADERS.referer]: `${PROVIDERS.firecross.baseUrl}/`,
  [HTTP_HEADERS.userAgent]: BROWSER_USER_AGENT,
};

const init: RequestInit = { headers: browserHeaders };

const MAX_PAGES = 50;
const MAX_CACHED_SERIES = 200;
const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

type CachedEpisodes = {
  items: FeedItem[];
  firstPageKey: { lastPage: number; episodes: string };
  fetchedAt: number;
};

const episodeCache = new Map<string, CachedEpisodes>();

const pageUrl = (seriesId: string, page: number): string =>
  `${PROVIDERS.firecross.baseUrl}/ebook/series/${encodeURIComponent(seriesId)}?sort=latest&page=${page}`;

const parseLastPage = (html: string): number => {
  // Pagination hrefs escape the query separator as &amp;, so accept ';' too.
  const pages = [...html.matchAll(/[?&;]page=(\d+)/g)].map((match) => Number(match[1]));
  return Math.max(1, ...pages);
};

const parseEpisodes = (html: string, seriesUrl: string): FeedItem[] =>
  extractBlocksByClass(html, 'shop-item--episode').flatMap((block) => {
    // Episode entries no longer expose a per-episode link; the stable
    // identity is the episode ID in the block's data-id attribute, and the
    // block itself is anchored as #ep<id> on the series page.
    const episodeId = /data-id="(\d+)"/.exec(block)?.[1];
    if (!episodeId) return [];
    const title = /shop-item-info-name">([^<]+)/.exec(block)?.[1];
    const release = /shop-item-info-release">([^<]+)/
      .exec(block)?.[1]
      ?.replace(/^公開：/, '')
      .trim();
    const thumbnail = /<img[^>]+src="([^"]+)"/i.exec(block)?.[1];
    return {
      id: episodeId,
      title: title ? stripTags(title) : episodeId,
      url: `${seriesUrl}#ep${episodeId}`,
      ...(release ? { date: release } : {}),
      ...(thumbnail ? { thumbnail: absoluteUrl(thumbnail, seriesUrl) } : {}),
    };
  });

const fetchRemainingPages = async (
  seriesId: string,
  lastPage: number,
): Promise<Result<string[], Error>> => {
  const pages: string[] = [];
  const maxPage = Math.min(lastPage, MAX_PAGES);
  for (let page = 2; page <= maxPage; page += 1) {
    const result = await asAuxiliaryRequest(fetchText(pageUrl(seriesId, page), init));
    if (Result.isFailure(result)) return result;
    pages.push(result.value);
  }
  return Result.succeed(pages);
};

const getEpisodeItems = async (
  seriesId: string,
  seriesUrl: string,
  firstPage: string,
): Promise<Result<FeedItem[], Error>> => {
  const lastPage = parseLastPage(firstPage);
  const parsedFirstPage = Result.try({
    try: () => {
      const items = parseEpisodes(firstPage, seriesUrl);
      const key = {
        lastPage,
        episodes: JSON.stringify(
          items.map(({ id, title, date, thumbnail }) => [id, title, date, thumbnail]),
        ),
      };
      return { items, key };
    },
    catch: toError,
  });
  const cached = episodeCache.get(seriesId);
  if (
    cached &&
    Result.isSuccess(parsedFirstPage) &&
    cached.firstPageKey.lastPage === parsedFirstPage.value.key.lastPage &&
    cached.firstPageKey.episodes === parsedFirstPage.value.key.episodes &&
    Date.now() - cached.fetchedAt <= CACHE_MAX_AGE_MS
  ) {
    return Result.succeed(cached.items);
  }

  // Preserve later HTTP errors when page one also fails to parse.
  const pages = await fetchRemainingPages(seriesId, lastPage);
  if (Result.isFailure(pages)) return pages;
  if (Result.isFailure(parsedFirstPage)) return parsedFirstPage;
  const episodesByPage = [
    parsedFirstPage.value.items,
    ...pages.value.map((html) => parseEpisodes(html, seriesUrl)),
  ];
  const emptyPage = episodesByPage.findIndex((episodes) => episodes.length === 0);
  if (emptyPage >= 0) {
    return Result.fail(
      new Error(`firecross: episode list is empty on page ${emptyPage + 1} of series ${seriesId}`),
    );
  }
  const seen = new Set<string>();
  const items = episodesByPage.flat().filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });

  episodeCache.delete(seriesId);
  episodeCache.set(seriesId, {
    items,
    firstPageKey: parsedFirstPage.value.key,
    fetchedAt: Date.now(),
  });
  if (episodeCache.size > MAX_CACHED_SERIES) {
    const oldest = episodeCache.keys().next();
    if (!oldest.done) episodeCache.delete(oldest.value);
  }
  return Result.succeed(items);
};

export const firecrossProvider = createProvider(PROVIDERS.firecross, async (seriesId) => {
  const seriesUrl = `${PROVIDERS.firecross.baseUrl}/ebook/series/${encodeURIComponent(seriesId)}`;
  const first = await fetchText(pageUrl(seriesId, 1), init);
  if (Result.isFailure(first)) return first;
  const firstPage = first.value;
  const items = await getEpisodeItems(seriesId, seriesUrl, firstPage);
  if (Result.isFailure(items)) return items;
  return requireFeedItems('firecross', {
    title: titleBeforeSeparator(firstPage, PROVIDERS.firecross.siteName, seriesId),
    link: seriesUrl,
    description: extractMetaContent(firstPage, 'description') ?? '',
    items: items.value.map((item) => ({ ...item })),
  });
});
