import { Hono } from 'hono';
import { HTTP_HEADERS, MIME_TYPES } from './constants/http.ts';
import {
  APP_NAME,
  FEED_FILE_EXTENSION,
  LOG_EVENTS,
  RESPONSE_TEXT,
  ROUTES,
} from './constants/server.ts';
import { HttpStatusError } from './lib/http.ts';
import { Result } from './lib/result.ts';
import { renderRss } from './lib/rss.ts';
import type { Provider } from './types/feed.ts';

const CACHE_TTL_MS = 60_000;
const CACHE_LIMIT = 500;

type FeedResponse = { status: 200 | 404 | 502; body: string };

export const createApp = (providers: readonly Provider[]) => {
  const registry = new Map(providers.map((provider) => [provider.id, provider]));
  const cache = new Map<string, { xml: string; expiresAt: number }>();
  const inFlight = new Map<string, Promise<FeedResponse>>();
  const app = new Hono();

  app.get(ROUTES.health, (c) => c.text(RESPONSE_TEXT.ok));

  app.get(ROUTES.root, (c) =>
    c.json({
      name: APP_NAME,
      providers: [...registry.keys()],
    }),
  );

  async function fetchResponse(
    provider: Provider,
    identifier: string,
    key: string,
  ): Promise<FeedResponse> {
    const feed = await provider.fetchFeed(identifier);
    if (Result.isFailure(feed)) {
      console.error(LOG_EVENTS.feedError, { provider: provider.id, identifier, error: feed.error });
      // A work that does not exist upstream is a plain 404; every other
      // failure is a bad gateway. 410 is never used: readers such as
      // FreshRSS stop polling feeds that answer 410.
      if (feed.error instanceof HttpStatusError && feed.error.status === 404) {
        return { status: 404, body: RESPONSE_TEXT.notFound };
      }
      return { status: 502, body: RESPONSE_TEXT.feedFetchFailed };
    }

    if (feed.value.items.length === 0) {
      console.error(LOG_EVENTS.feedError, {
        provider: provider.id,
        identifier,
        error: new Error('episode list is empty'),
      });
      return { status: 502, body: RESPONSE_TEXT.feedFetchFailed };
    }

    const xml = renderRss(feed.value, provider.id, identifier, provider.siteName);
    cache.set(key, { xml, expiresAt: Date.now() + CACHE_TTL_MS });
    if (cache.size > CACHE_LIMIT) {
      const oldest = cache.keys().next();
      if (!oldest.done) cache.delete(oldest.value);
    }
    return { status: 200, body: xml };
  }

  app.get(ROUTES.feed, async (c) => {
    const providerId = c.req.param('provider');
    const feedPath = c.req.param('feedPath');
    if (!providerId || !feedPath.endsWith(FEED_FILE_EXTENSION)) {
      return c.text(RESPONSE_TEXT.notFound, 404);
    }
    const identifier = feedPath.slice(0, -FEED_FILE_EXTENSION.length).trim();
    if (!identifier) return c.text(RESPONSE_TEXT.notFound, 404);

    const provider = registry.get(providerId);
    if (!provider) return c.text(RESPONSE_TEXT.notFound, 404);

    const key = JSON.stringify([providerId, identifier]);
    const cached = cache.get(key);
    const headers = { [HTTP_HEADERS.contentType]: MIME_TYPES.rssXml };
    if (cached && Date.now() < cached.expiresAt) return c.body(cached.xml, 200, headers);
    if (cached) cache.delete(key);

    let pending = inFlight.get(key);
    if (!pending) {
      pending = fetchResponse(provider, identifier, key).finally(() => inFlight.delete(key));
      inFlight.set(key, pending);
    }
    const { status, body } = await pending;
    return status === 200 ? c.body(body, status, headers) : c.text(body, status);
  });

  return app;
};
