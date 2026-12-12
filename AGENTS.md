# Manga RSS Bridge Agent Guide

Use [README.md](README.md) as the source of truth for product overview, setup, provider list, command details, and verification scope.
This file is the short repository-local workflow guide for agents.

## First Actions

- Check `git status --short` before editing. Preserve unrelated user or generated changes.
- Prefer existing files and local patterns. Keep changes scoped to the requested task.
- Default type verification before finishing: `mise run check`.
- Use `mise run ci` when broad confidence, PR handoff, release, or build-output validation matters.
- If mise is unavailable, fall back to the matching `pnpm` scripts. Note the scope differs: mise `format`/`format:check`/`lint` cover Biome plus Markdown, while the same-named pnpm scripts are Biome-only, so add `pnpm run format:md` / `pnpm run lint:md` as needed. There is no pnpm `ci` script; run `pnpm run format:check`, `pnpm run lint`, `pnpm run lint:md`, `pnpm run check`, `pnpm run test`, `pnpm run test:opml`, and `pnpm run build` instead.
- If a configured external notification tool is unavailable in the current agent runtime, report that limitation instead of blocking the task.

## Source Of Truth

| Target                                            | Source of truth                                            | Use                                                                                                       |
| ------------------------------------------------- | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Agent runtime entry, workflow, and source routing | [AGENTS.md](AGENTS.md)                                     | Repository-local workflow, quality gates, and source ownership                                            |
| Product scope, setup, usage, supported providers  | [README.md](README.md)                                     | User-facing overview, examples, commands, and policy                                                      |
| Tool versions and scripts                         | [mise.toml](mise.toml) and [package.json](package.json)    | Toolchain versions, mise task aliases, package manager, Node engine, scripts, and dependency contract     |
| Runtime constants                                 | `src/constants/*.ts`                                       | Shared literals such as headers, provider IDs, and stable defaults                                        |
| Service tests                                     | `src/**/*.test.ts`                                         | Co-locate tests with their implementation; keep shared provider contracts beside `src/providers/index.ts` |
| Test fixtures                                     | `src/fixtures/`                                            | Reusable sample inputs; provider-specific data and helpers live under `src/fixtures/providers/`           |
| Runtime schemas                                   | `src/schemas/*.ts`                                         | Zod schemas for external provider responses and runtime boundaries                                        |
| Result boundary                                   | `src/lib/result.ts` and `src/providers/create-provider.ts` | Provider errors should be returned as `Result`, not leaked as uncaught exceptions                         |
| HTTP routes and startup                           | `src/app.ts` and `src/server.ts`                           | Keep route handling testable without opening a listening socket                                           |
| RSS rendering                                     | `src/lib/rss.ts`                                           | XML escaping, RSS shape, guid, and pubDate formatting                                                     |
| Provider registry                                 | `src/providers/index.ts`                                   | Public provider IDs and dispatch routing                                                                  |
| Build entry point                                 | `scripts/build.mts`                                        | Clean only this project’s `dist/` before invoking TypeScript; shared by pnpm and mise                     |
| Generated artifacts                               | `dist/`                                                    | Build output only; do not edit directly                                                                   |

## Quality Gates

- `mise run check` is the TypeScript type gate.
- `mise run ci` is the full aggregate gate and runs `format:check`, `lint`, `check`, `test`, `test:opml`, and `build`.
- `mise run test` runs the service and build-runner Vitest suites. `mise run test:opml` runs the offline TypeScript OPML generator suite with the repository's Node 26 toolchain; no Python is required. `mise run check` typechecks both suites and the standalone generator.
- `mise run format` applies Biome formatting and Markdown lint autofix.
- `mise run format:check` and `mise run lint` are the Biome and Markdown read-only gates.
- `mise run format:biome`, `mise run format:md`, `mise run lint:biome`, and `mise run lint:md` run the individual formatter or linter tasks.
- Before publishing or Docker handoff, also build the Docker image or document why it was not run.

## High-Signal Rules

- Prefer TypeScript over Python for new OSS code in this repository.
- Prefer `type` aliases for object shapes, unions, and contracts. Use `interface` only for declaration merging or external augmentation.
- Keep service tests next to their implementation as `<module>.test.ts`; exclude tests and fixtures from the runtime build while including both in type checking.
- Keep external provider response validation in Zod schemas under `src/schemas/*.ts`.
- Derive runtime-boundary types from schemas with `z.infer` or `z.output`.
- Provider implementations should return `Result<MangaFeed, Error>` through the provider contract.
- Compose fallible HTTP, validation, and parsing steps with byethrow `andThen` or `bind`; use `map` for successful value conversion. Keep expected failures as `Result` values rather than unwrapping and rethrowing them.
- Avoid `as` assertions except at narrow boundary points after validation or filtering.
- Edit bundled skills under `.apm/skills/`, then run `apm install --only apm --target codex` (APM 0.31.0) from the repository root to regenerate `.agents/skills/` and `apm.lock.yaml`. Do not hand-edit generated skill copies.
- Do not add code that bypasses authentication, paid content, DRM, or access controls.
- Keep provider fetch intervals and README wording respectful of source-site terms.
- Put temporary research artifacts under `tmp/` when this repository has one; otherwise use `/tmp` and do not commit generated OPML or scraped dumps.

## Provider Pattern

When adding a provider:

1. Add a schema file in `src/schemas/<provider>.ts` for the external JSON boundary, if the provider uses JSON.
2. Add `src/providers/<provider>.ts` using `createProvider` to keep retrieval, validation, and conversion failures inside the `Provider` Result boundary.
3. Register it in `src/providers/index.ts`.
4. Add README examples and policy notes if user-facing behavior changes.
5. Add focused Vitest coverage for RSS rendering or provider parsing helpers. Prefer fixtures over live network tests.
6. Run `mise run ci`, or the equivalent `pnpm` script sequence listed under First Actions if mise is unavailable.

## Task Tracking

- Keep durable user-facing changes in README or release notes when those files exist.
- Do not grow TODO-style docs unless the repository has an explicit TODO file.
- If a durable answer is a rule, update this file instead of burying it in implementation notes.
