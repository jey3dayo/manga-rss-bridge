import type { z } from 'zod';
import { BROWSER_USER_AGENT, HTTP_HEADERS, MIME_TYPES } from '../constants/http.ts';
import { MANGA_ONE_CHAPTER_FIELDS, MANGA_ONE_CHAPTER_LIST_FIELDS } from '../constants/manga-one.ts';
import { PROVIDERS } from '../constants/providers.ts';
import { fallbackFeedTitle } from '../lib/feed-title.ts';
import { extractMetaContent } from '../lib/html.ts';
import { asAuxiliaryRequest, fetchBytes, fetchText } from '../lib/http.ts';
import { Result, type ResultAsync, toError } from '../lib/result.ts';
import { mangaOnePageMetadataSchema } from '../schemas/manga-one.ts';
import { parseSchema } from '../schemas/parse.ts';
import type { FeedItem, MangaFeed } from '../types/feed.ts';
import { createProvider } from './create-provider.ts';

const browserHeaders = {
  [HTTP_HEADERS.userAgent]: BROWSER_USER_AGENT,
};

type ProtobufField = {
  field: number;
  wireType: number;
  value: number | Uint8Array;
};

type MangaOneChapter = {
  id: string;
  title: string;
  date?: string;
  thumbnail?: string;
};

type ChapterPage = {
  chapters: MangaOneChapter[];
  totalCount: number;
};

type MangaOneMetadata = z.infer<typeof mangaOnePageMetadataSchema> & { titleId: number };

type CachedChapters = {
  metadata: MangaOneMetadata;
  metadataFetchedAt: number;
  items: FeedItem[];
  firstPageKey: string;
  fetchedAt: number;
};

const MAX_CACHED_SUBSCRIPTIONS = 200;
const CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const chapterCache = new Map<string, CachedChapters>();

const extractTitleId = (html: string): number | undefined => {
  const match = /\/manga\/(\d+)\/chapter\/\d+|\\"title_id\\":(\d+)|"title_id":(\d+)/.exec(html);
  const value = match?.[1] ?? match?.[2] ?? match?.[3];
  return value ? Number(value) : undefined;
};

const extractCanonical = (html: string): string | undefined => {
  const match = /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["'][^>]*>/i.exec(html);
  return match?.[1];
};

const MAX_VARINT_BYTES = 10;

const readVarint = (data: Uint8Array, startOffset: number): [number, number] => {
  let offset = startOffset;
  let value = 0;
  for (let index = 0; index < MAX_VARINT_BYTES; index += 1) {
    const byte = data[offset];
    if (byte === undefined) throw new Error('unterminated protobuf varint');
    offset += 1;
    value += (byte & 0x7f) * 2 ** (7 * index);
    if (value > Number.MAX_SAFE_INTEGER)
      throw new Error('protobuf varint exceeds safe integer range');
    if ((byte & 0x80) === 0) return [value, offset];
  }
  throw new Error('protobuf varint too long');
};

const takeBytes = (data: Uint8Array, offset: number, size: number): Uint8Array => {
  if (!Number.isSafeInteger(size) || size < 0 || size > data.length - offset) {
    throw new Error('protobuf length out of range');
  }
  return data.slice(offset, offset + size);
};

const readFields = (data: Uint8Array): ProtobufField[] => {
  const fields: ProtobufField[] = [];
  let offset = 0;
  while (offset < data.length) {
    const [key, keyOffset] = readVarint(data, offset);
    offset = keyOffset;
    const field = Math.floor(key / 8);
    const wireType = key % 8;
    if (wireType === 0) {
      const [value, nextOffset] = readVarint(data, offset);
      fields.push({ field, wireType, value });
      offset = nextOffset;
    } else if (wireType === 1 || wireType === 5) {
      const size = wireType === 1 ? 8 : 4;
      fields.push({ field, wireType, value: takeBytes(data, offset, size) });
      offset += size;
    } else if (wireType === 2) {
      const [size, valueOffset] = readVarint(data, offset);
      offset = valueOffset;
      fields.push({ field, wireType, value: takeBytes(data, offset, size) });
      offset += size;
    } else {
      throw new Error(`unsupported protobuf wire type: ${wireType}`);
    }
  }
  return fields;
};

const textDecoder = new TextDecoder();

const decodeText = (value: number | Uint8Array): string =>
  typeof value === 'number' ? '' : textDecoder.decode(value).trim();

const parseChapter = (data: Uint8Array): MangaOneChapter | undefined => {
  const chapter: Partial<MangaOneChapter> = {};
  for (const field of readFields(data)) {
    if (
      field.field === MANGA_ONE_CHAPTER_FIELDS.id &&
      field.wireType === 0 &&
      typeof field.value === 'number'
    ) {
      chapter.id = String(field.value);
    } else if (field.field === MANGA_ONE_CHAPTER_FIELDS.title && field.wireType === 2) {
      chapter.title = decodeText(field.value);
    } else if (field.field === MANGA_ONE_CHAPTER_FIELDS.thumbnail && field.wireType === 2) {
      chapter.thumbnail = decodeText(field.value);
    } else if (field.field === MANGA_ONE_CHAPTER_FIELDS.date && field.wireType === 2) {
      chapter.date = decodeText(field.value);
    }
  }
  return chapter.id && chapter.title
    ? { id: chapter.id, title: chapter.title, ...chapter }
    : undefined;
};

const parseChapterList = Result.fn({
  try: (data: Uint8Array): ChapterPage => {
    const chapters: MangaOneChapter[] = [];
    let totalCount = 0;
    for (const field of readFields(data)) {
      if (
        field.field !== MANGA_ONE_CHAPTER_LIST_FIELDS.payload ||
        field.wireType !== 2 ||
        !(field.value instanceof Uint8Array)
      )
        continue;
      for (const child of readFields(field.value)) {
        if (
          child.field === MANGA_ONE_CHAPTER_LIST_FIELDS.chapter &&
          child.wireType === 2 &&
          child.value instanceof Uint8Array
        ) {
          const chapter = parseChapter(child.value);
          if (chapter) chapters.push(chapter);
        } else if (
          child.field === MANGA_ONE_CHAPTER_LIST_FIELDS.totalCount &&
          child.wireType === 0 &&
          typeof child.value === 'number'
        ) {
          totalCount = child.value;
        }
      }
    }
    return { chapters, totalCount };
  },
  catch: toError,
});

const fetchChapterPage = (
  titleId: number,
  chapterId: string,
  page: number,
): ResultAsync<ChapterPage, Error> => {
  const params = new URLSearchParams({
    rq: 'viewer/chapter_list',
    title_id: String(titleId),
    type: 'chapter',
    page: String(page),
    limit: '100',
    sort_type: 'desc',
  });
  return Result.pipe(
    asAuxiliaryRequest(
      fetchBytes(`${PROVIDERS.mangaOne.baseUrl}/api/client?${params}`, {
        headers: {
          ...browserHeaders,
          [HTTP_HEADERS.accept]: MIME_TYPES.any,
          [HTTP_HEADERS.referer]: `${PROVIDERS.mangaOne.baseUrl}/manga/${titleId}/chapter/${chapterId}`,
        },
      }),
    ),
    Result.andThen(parseChapterList),
  );
};

const fetchChapters = async (
  titleId: number,
  chapterId: string,
  firstPage: ChapterPage,
): ResultAsync<FeedItem[], Error> => {
  const seen = new Set<string>();
  const items: FeedItem[] = [];
  for (let page = 1; page <= 10; page += 1) {
    const pageResult =
      page === 1 ? Result.succeed(firstPage) : await fetchChapterPage(titleId, chapterId, page);
    if (Result.isFailure(pageResult)) return pageResult;
    const { chapters, totalCount } = pageResult.value;
    let newCount = 0;
    for (const chapter of chapters) {
      if (seen.has(chapter.id)) continue;
      seen.add(chapter.id);
      newCount += 1;
      items.push({
        id: chapter.id,
        title: chapter.title,
        url: `${PROVIDERS.mangaOne.baseUrl}/manga/${titleId}/chapter/${chapter.id}`,
        ...(chapter.date ? { date: chapter.date } : {}),
        ...(chapter.thumbnail ? { thumbnail: chapter.thumbnail } : {}),
      });
    }
    if (newCount === 0 || (totalCount > 0 && items.length >= totalCount)) break;
  }
  return Result.succeed(items.sort((a, b) => (a.date ?? '').localeCompare(b.date ?? '')));
};

const fetchMetadata = (identifier: string): ResultAsync<MangaOneMetadata, Error> => {
  const viewerUrl = `${PROVIDERS.mangaOne.baseUrl}/viewer/${encodeURIComponent(identifier)}`;
  return Result.pipe(
    fetchText(viewerUrl, { headers: browserHeaders }),
    Result.andThen((html) =>
      parseSchema(mangaOnePageMetadataSchema, {
        title: extractMetaContent(html, 'og:title') ?? extractMetaContent(html, 'twitter:title'),
        description:
          extractMetaContent(html, 'description') ?? extractMetaContent(html, 'og:description'),
        canonical: extractCanonical(html) ?? extractMetaContent(html, 'og:url'),
        image: extractMetaContent(html, 'og:image') ?? extractMetaContent(html, 'twitter:image'),
        titleId: extractTitleId(html),
      }),
    ),
    Result.andThen((metadata) => {
      const { titleId } = metadata;
      if (!titleId) return Result.fail(new Error('MangaONE title id not found'));
      return Result.succeed({ ...metadata, titleId });
    }),
  );
};

const buildFeed = (
  identifier: string,
  metadata: MangaOneMetadata,
  items: FeedItem[],
): MangaFeed => {
  const itemUrl =
    metadata.canonical ??
    `${PROVIDERS.mangaOne.baseUrl}/manga/${metadata.titleId}/chapter/${encodeURIComponent(identifier)}`;
  return {
    title:
      metadata.title?.replace(/\s+第.+$/, '') ??
      fallbackFeedTitle(PROVIDERS.mangaOne.siteName, identifier),
    link: itemUrl,
    description: metadata.description ?? '',
    items:
      items.length > 0
        ? items.map((item) => ({ ...item }))
        : [
            {
              id: identifier,
              title: metadata.title ?? `chapter ${identifier}`,
              url: itemUrl,
              ...(metadata.image ? { thumbnail: metadata.image } : {}),
            },
          ],
  };
};

export const mangaOneProvider = createProvider(PROVIDERS.mangaOne, async (identifier) => {
  const cached = chapterCache.get(identifier);
  const chaptersFresh =
    cached && Date.now() - cached.fetchedAt <= CACHE_MAX_AGE_MS ? cached : undefined;
  const metadataFresh =
    cached && Date.now() - cached.metadataFetchedAt <= CACHE_MAX_AGE_MS ? cached : undefined;
  const metadataResult = metadataFresh
    ? Result.succeed(metadataFresh.metadata)
    : await fetchMetadata(identifier);
  if (Result.isFailure(metadataResult)) return metadataResult;
  const metadata = metadataResult.value;
  const metadataFetchedAt = metadataFresh ? metadataFresh.metadataFetchedAt : Date.now();

  const firstPageResult = await fetchChapterPage(metadata.titleId, identifier, 1);
  if (Result.isFailure(firstPageResult)) return firstPageResult;
  const firstPage = firstPageResult.value;
  const firstPageKey = JSON.stringify([
    firstPage.totalCount,
    firstPage.chapters.map(({ id, title, date, thumbnail }) => [id, title, date, thumbnail]),
  ]);
  if (metadataFresh && chaptersFresh && chaptersFresh.firstPageKey === firstPageKey) {
    return Result.succeed(buildFeed(identifier, metadata, chaptersFresh.items));
  }

  const itemsResult = await fetchChapters(metadata.titleId, identifier, firstPage);
  if (Result.isFailure(itemsResult)) return itemsResult;
  const items = itemsResult.value;
  const feed = Result.succeed(buildFeed(identifier, metadata, items));

  if (chapterCache.get(identifier) !== cached) return feed;

  chapterCache.delete(identifier);
  if (items.length > 0) {
    chapterCache.set(identifier, {
      metadata,
      metadataFetchedAt,
      items,
      firstPageKey,
      fetchedAt: Date.now(),
    });
    if (chapterCache.size > MAX_CACHED_SUBSCRIPTIONS) {
      const oldest = chapterCache.keys().next();
      if (!oldest.done) chapterCache.delete(oldest.value);
    }
  }

  return feed;
});
