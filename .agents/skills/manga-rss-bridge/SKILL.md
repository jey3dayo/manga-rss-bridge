---
name: manga-rss-bridge
description: "Use when working on the manga-rss-bridge repository or its self-hosted FreshRSS feed operations: summarizing usage, adding or verifying providers, checking route examples, generating FreshRSS OPML, checking homelab manga-feeds subscriptions, running local development commands, or applying the repository's TypeScript quality gates."
---

# Manga RSS Bridge

## Overview

Use this skill for the `manga-rss-bridge` repository and the related self-hosted FreshRSS feed workflow. It captures the practical usage of the tool, repository workflow, and minimal homelab subscription checks needed to modify or operate it safely.

Source order:

1. Read repository-local `AGENTS.md`.
2. Use `README.md` as the source of truth for product usage, supported providers, setup, Docker, and policy.
3. Use `mise.toml` and `package.json` for current command definitions.

## Tool Usage Summary

Manga RSS Bridge is a self-hosted RSS bridge for public manga episode metadata. It exposes provider routes that return RSS XML for readers such as FreshRSS.

Local development (`pnpm install`, `pnpm dev`), Docker, and the published GHCR image are covered in `references/usage.md`.

Supported route patterns:

```text
/gangan-online/<title-id>.xml
/kadocomi/<work-code>.xml
/comic-days/<series-id>.xml
/drecomi-plus/<series-code>.xml
/yanmaga/<comic-slug>.xml
/manga-one/<chapter-id>.xml
/gaugau/<work-id>.xml
/firecross/<series-id>.xml
/jump-rookie/<series-id>.xml
/hayacomic/<series-id>.xml
/mangabox/<reader-id>.xml
/pixiv-comic/<work-id>.xml
/corona-ex/<comic-id>.xml
```

Policy boundary: do not add code that bypasses authentication, paid content, DRM, or access controls. The bridge should only emit RSS from publicly available work or episode metadata.

## Development Workflow

Before editing:

1. Check `git status --short` and preserve unrelated changes.
2. Prefer existing files and local patterns.
3. Keep temporary research artifacts under `tmp/` when the repository has one; otherwise use `/tmp`.

When adding a provider:

1. Add a Zod schema in `src/schemas/<provider>.ts` for external JSON boundaries, when JSON is used.
2. Add `src/providers/<provider>.ts` using `createProvider` to implement the `Provider` contract, returning `Result<MangaFeed, Error>` and composing fallible steps with byethrow `andThen`/`bind`/`map`.
3. Register the provider in `src/providers/index.ts`.
4. Add README examples and policy notes if user-facing behavior changes.
5. Add focused test coverage with `vite-plus/test` (run via `vp test`) for RSS rendering or provider parsing helpers. Prefer fixtures over live network tests.
6. Run the relevant quality gate.

Repository patterns:

- Prefer TypeScript for new OSS code.
- Prefer `type` aliases for object shapes, unions, and contracts.
- Derive runtime-boundary types from Zod schemas with `z.infer` or `z.output`.
- Provider implementations should return `Result<MangaFeed, Error>` through the provider contract.
- Avoid `as` assertions except at narrow boundary points after validation or filtering.
- Do not edit generated `dist/` output directly.

## Quality Gates

Prefer mise tasks when available:

```bash
mise run format
mise run check
mise run ci
```

Use `mise run check` as the default TypeScript gate. Use `mise run ci` for broad confidence, PR handoff, release, or build-output validation. Before push or PR creation, run `mise run format`; if auto-format is unavailable, use the format check as the fallback.

pnpm scripts exist for fallback (`pnpm check`, `pnpm test`, `pnpm test:opml`, `pnpm build`, `pnpm format`, `pnpm format:check`, `pnpm format:md`, `pnpm lint`, `pnpm lint:md`), but they are not exact equivalents: the pnpm `format`, `format:check`, and `lint` scripts cover Biome only, while the mise tasks also run the Markdown gates, so add `pnpm format:md` / `pnpm lint:md` to match mise. There is no single pnpm `ci` script; the pnpm equivalent of `mise run ci` is the seven-script sequence listed under Quality Gates in `AGENTS.md`.

## Reference

Read `references/usage.md` when the task is primarily about explaining current tool usage, route examples, Docker usage, or policy to a user. Do not read it for provider implementation workflow unless the user also asks for current route examples.

For FreshRSS OPML import or homelab `manga-feeds` subscription checks, read `references/usage.md` and use [the OPML generator](scripts/generate_freshrss_opml.mts) instead of hand-writing OPML. The script uses Node built-ins only and works as a standalone copied skill without installing repository packages. On the machine running the script, check `node --version` against the requirement at the top of the script. Do not assume Node.js is installed on the FreshRSS host.

OPML defaults to this user's `Comic - Manga RSS` category. Use `--category changedetection.io` only when quarantine is explicitly requested. Check the exact feed URL before importing one title; never move existing feeds or categories automatically.
