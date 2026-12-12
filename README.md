# manga-rss-bridge

Self-hosted RSS bridge for manga chapter feeds.

This project turns public manga work/chapter metadata into RSS feeds that can be
subscribed to from readers such as FreshRSS. It is intended for personal,
self-hosted use.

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

Examples:

```text
http://localhost:8080/gangan-online/2061.xml
http://localhost:8080/kadocomi/KC_000733_S.xml
http://localhost:8080/comic-days/10834108156754578626.xml
http://localhost:8080/drecomi-plus/CD00035.xml
http://localhost:8080/yanmaga/%E3%81%AD%E3%81%9A%E3%81%BF%E3%81%AE%E5%88%9D%E6%81%8B.xml
http://localhost:8080/manga-one/157056.xml
http://localhost:8080/gaugau/5f500f137765618260000000.xml
http://localhost:8080/firecross/331.xml
http://localhost:8080/jump-rookie/zGZPbQ9GPgM.xml
http://localhost:8080/hayacomic/a947a3d0ec0a1.xml
http://localhost:8080/mangabox/251785.xml
http://localhost:8080/pixiv-comic/8789.xml
http://localhost:8080/corona-ex/20000000054623.xml
```

The ドリコミ＋ provider reads publicly embedded series/episode listing metadata from the series page only. It links to the official episode pages and does not fetch episode text, paid content, or login-required data; the site may change its Next.js payload shape.

The pixivコミック provider reads publicly exposed work and episode metadata only. It links to the official viewer and does not fetch episode text, images, or login-required preview data; Pixiv may change its undocumented web API.

The コロナEX provider reads the publicly embedded `__NEXT_DATA__` payload of the comic page and emits a single item for the latest episode, because the site's full episode list is only available through its authenticated web API. A new item appears when the latest episode changes; if two episodes are published between two reader polls, the earlier one is not emitted. It links to the official episode page and does not fetch episode text, images, paid content, or login-required data. If the page payload, the comic metadata, or the latest episode cannot be parsed, the provider fails the feed request instead of returning an empty feed; the site may change its Next.js payload shape.

The ファイアCROSS provider reads the series page in newest-first order (`?sort=latest`) and fetches up to 50 pages, because the default oldest-first first page alone would pin the feed to the earliest episodes forever. Episode entries no longer expose per-episode links, so each item is identified by the episode ID in the listing (`data-id`), which forms the last component of the RSS GUID (`firecross:<series-id>:<episode-id>`). Each item links to the series page anchor `#ep<episode-id>`. If any page fails to load or lists no episodes, the provider fails the feed request instead of returning a partial feed.

## Failure behavior

A feed request never returns an empty feed with a 200 status. When the source site answers 404 (the work does not exist), the bridge answers 404 as well; this applies only to the work page itself, so a 404 from a later page, chapter list API, or other auxiliary request answers 502. Every other failure — network errors, other upstream statuses, unparsable pages, and pages whose episode list comes back empty (for example after a site redesign or a bot wall served with 200) — answers 502. The bridge never answers 410, because readers such as FreshRSS stop polling feeds that return it.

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
The repository targets Node 26 (`engines` is `>=26.12.0 <27`), and CI checks
26.12.0 and 26.15.0. The standalone CLI itself needs Node.js 24.3 or later,
because earlier releases emit type-stripping warnings.
Neither suite requires Python. `pnpm check` typechecks the service, generator,
and tests. Service tests live beside their implementation as `*.test.ts`;
`pnpm build` first cleans the project’s `dist/`, then emits only the service,
excluding tests and fixtures. Both pnpm and mise use `scripts/build.mts`, including on Windows.

Use `mise run ci` for the full format, lint, typecheck, service test,
OPML test, and build gate. Install dependencies first with
`mise exec -- pnpm install --frozen-lockfile`.

On macOS, run it as `TMPDIR=/private/tmp mise run ci`; otherwise the build test
fails on the `/var` versus `/private/var` temp path spelling. If
`ERR_PNPM_VERIFY_DEPS_BEFORE_RUN` appears after updating `main`, run
`mise exec -- pnpm install --frozen-lockfile` again.
Pull requests run this same aggregate gate in the read-only CI workflow.
Stale or missing dependencies fail before scripts run. Run the explicit install
command above after a dependency change; quality gates do not implicitly install
packages from parallel formatter or linter tasks.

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

The bundled generator creates an OPML file for one manga title. It defaults to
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

This is an unofficial bridge. It does not bypass authentication, paid content,
DRM, or access controls. It only emits RSS from publicly available work/chapter
metadata. Users are responsible for respecting each source site's terms and for
setting reasonable fetch intervals.
