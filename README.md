# manga-rss-bridge

This unofficial, self-hosted bridge turns public manga work and chapter metadata
into RSS feeds for personal use with readers such as FreshRSS.

## Supported Providers

- Gangan ONLINE: `/gangan-online/<title-id>.xml`
- カドコミ / ComicWalker: `/kadocomi/<work-code>.xml`
- コミックDAYS: `/comic-days/<series-id>.xml`
- ドリコミ＋: `/drecomi-plus/<series-code>.xml`
- ヤンマガWeb: `/yanmaga/<comic-slug>.xml`
- マンガワン: `/manga-one/<chapter-id>.xml`
- がうがうモンスター＋: `/gaugau/<work-id>.xml`
- ファイアCROSS: `/firecross/<series-id>.xml`
- ジャンプルーキー！: `/jump-rookie/<series-id>.xml`
- ハヤコミ: `/hayacomic/<series-id>.xml`
- マンガボックス: `/mangabox/<reader-id>.xml`
- pixivコミック: `/pixiv-comic/<work-id>.xml`
- コロナEX: `/corona-ex/<comic-id>.xml`

See [Provider Routes](.apm/skills/manga-rss-bridge/references/usage.md#provider-routes) for a complete example URL for each provider.

These providers link to the official episodes or viewer without fetching chapter text, images, paid content, or login-only previews:

- **ドリコミ＋** reads series and episode listings embedded in the series page.
- **pixivコミック** reads public work and episode metadata from an undocumented API.
- **コロナEX** reads only the latest episode from the comic page’s `__NEXT_DATA__` because the full list requires authentication. The feed contains one item, so a reader can miss episodes published between polls.

Changes to the Next.js payloads used by ドリコミ＋ and コロナEX or to the pixivコミック API can break these feeds.

**ファイアCROSS** fetches up to 50 pages newest first (`?sort=latest`) so the default oldest-first order does not hide new episodes. The listing provides an episode ID (`data-id`) rather than a direct link. Each item uses `firecross:<series-id>:<episode-id>` as its GUID and links to the series page at `#ep<episode-id>`. A failed or empty page fails the request rather than producing a partial feed.

## Failure behavior

- **404**: An unknown provider, missing identifier, or missing lowercase `.xml` suffix fails before any upstream request. A 404 from the primary work page or work metadata endpoint also returns 404.
- **502**: A 404 from an auxiliary request (such as a later page or episode list) returns 502, as do other upstream errors, network failures, invalid data, and empty episode lists. Even a 200 response from a bot wall or redesigned site can fail parsing.

The bridge never serves an empty feed with 200 or returns 410. Readers such as FreshRSS may stop polling after a 410.

## Development

```bash
pnpm install
pnpm dev
```

Check a feed:

```bash
curl http://localhost:8080/gangan-online/2061.xml
```

## Scripts

```bash
pnpm check
pnpm test
pnpm test:opml
pnpm build
```

`pnpm test` runs the service TypeScript suite and the build-runner regression.
`pnpm test:opml` runs the offline
TypeScript OPML generator suite, including the standalone Node.js CLI.
The repository targets Node 26 (see `engines` in `package.json`), and CI checks
the versions listed in the matrix in `.github/workflows/ci.yml`. The standalone
CLI itself needs Node.js 24.3 or later,
because earlier releases emit type-stripping warnings.
Neither suite requires Python. `pnpm check` typechecks the service, generator,
and tests. Service tests live beside their implementation as `*.test.ts`;
`pnpm build` first cleans the project’s `dist/`, then emits only the service,
excluding tests and fixtures. Both pnpm and mise use `scripts/build.mts`, including on Windows.

Install dependencies with `mise exec -- pnpm install --frozen-lockfile` before
running `mise run ci`. The read-only pull request workflow runs the same gate:
format, lint, typecheck, service tests, OPML tests, and build. The parallel
formatter and linter tasks never install packages. Missing or stale dependencies
stop scripts before they run; repeat the install after dependency changes or
if you see `ERR_PNPM_VERIFY_DEPS_BEFORE_RUN` after updating `main`.

On macOS, use `TMPDIR=/private/tmp mise run ci` to avoid a build test failure
caused by the `/var` and `/private/var` spellings of the temporary path.

### Diagnosing a slow CI gate

Record the OS, shell, `mise --version`, `mise exec -- node --version`, and
`mise exec -- pnpm --version`. A missing `pnpm` outside mise does not establish
why a mise task timed out.

Run the gate with labelled output and a bounded execution time:

```bash
mise run --output prefix --timeout 2m ci
```

If it stalls, run each leaf task separately with the same options:
`format:biome:check`, `lint:md`, `lint:biome`, `check`, `test`, `test:opml`, and
`build`. Keep the full output, elapsed times, and exit status. Compare
`mise run --jobs 1 --output prefix --timeout 2m ci` if the individual tasks pass
but the aggregate stalls. A timeout or task-start message is not a successful
gate; keep the original environment's failure open until it is reproduced or
verified there.

## FreshRSS OPML

The bundled generator creates an OPML file for one title. It supports only
`gangan-online`, `yanmaga`, `pixiv-comic`, and `corona-ex`. It defaults to
this user's `Comic - Manga RSS` category. Use `--category changedetection.io`
only when quarantine is explicitly requested; other setups can pass their own
category. Generating a file does not change existing FreshRSS feeds or categories.

```bash
node .apm/skills/manga-rss-bridge/scripts/generate_freshrss_opml.mts \
  --provider pixiv-comic \
  --work-id 8789 \
  --feed-title "楠木さんは高校デビューに失敗している" \
  --output /tmp/manga-feed.opml
```

Before an authorized import, check for the exact subscription URL to avoid
registering it twice. Follow the [FreshRSS operations guide](.apm/skills/manga-rss-bridge/references/usage.md#freshrss-homelab-operations)
for single-title import, refresh scope, and target-feed-only article checks.
The guide is the source of truth for copied skills and consumer documentation.

## Docker

```bash
docker build -t manga-rss-bridge .
docker run --rm -p 8080:8080 manga-rss-bridge
```

## GitHub Container Registry

Images are published to GHCR from `main` and `v*.*.*` tags.

```bash
docker pull ghcr.io/jey3dayo/manga-rss-bridge:latest
docker run --rm -p 8080:8080 ghcr.io/jey3dayo/manga-rss-bridge:latest
```

## Policy

The bridge uses only public metadata. It does not bypass authentication, paid content,
DRM, or access controls. Respect each source site's terms and set reasonable fetch intervals.
