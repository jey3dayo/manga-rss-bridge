# Manga RSS Bridge Agent Guide

Use [README.md](README.md) as the source of truth for product overview, setup, provider list, command details, and verification scope.
This file is the short repository-local workflow guide for agents.

## First Actions

- Check `git status --short` before editing. Preserve unrelated user or generated changes.
- Prefer existing files and local patterns. Keep changes scoped to the requested task.
- Run `mise run check` before finishing, and `mise run ci` for PR handoff, release, or build-output validation. See [Quality Gates](#quality-gates).
- If a configured external notification tool is unavailable in the current agent runtime, report that limitation instead of blocking the task.

## Source Of Truth

| Target                                           | Source of truth                                            | Use                                                                                                       |
| ------------------------------------------------ | ---------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Product scope, setup, usage, supported providers | [README.md](README.md)                                     | User-facing overview, examples, commands, and policy                                                      |
| Tool versions and scripts                        | [mise.toml](mise.toml) and [package.json](package.json)    | Toolchain versions, mise task aliases, package manager, Node engine, scripts, and dependency contract     |
| Runtime constants                                | `src/constants/*.ts`                                       | Shared literals such as headers, provider IDs, and stable defaults                                        |
| Service tests                                    | `src/**/*.test.ts`                                         | Co-locate tests with their implementation; keep shared provider contracts beside `src/providers/index.ts` |
| Test fixtures                                    | `src/fixtures/`                                            | Reusable sample inputs; provider-specific data and helpers live under `src/fixtures/providers/`           |
| Runtime schemas                                  | `src/schemas/*.ts`                                         | Zod schemas for external provider responses and runtime boundaries                                        |
| Result boundary                                  | `src/lib/result.ts` and `src/providers/create-provider.ts` | Provider errors should be returned as `Result`, not leaked as uncaught exceptions                         |
| HTTP routes and startup                          | `src/app.ts` and `src/server.ts`                           | Keep route handling testable without opening a listening socket                                           |
| RSS rendering                                    | `src/lib/rss.ts`                                           | XML escaping, RSS shape, guid, and pubDate formatting                                                     |
| Provider registry                                | `src/providers/index.ts`                                   | Public provider IDs and dispatch routing                                                                  |
| Build entry point                                | `scripts/build.mts`                                        | Clean only this project’s `dist/` before invoking TypeScript; shared by pnpm and mise                     |
| Generated artifacts                              | `dist/`                                                    | Build output only; do not edit directly                                                                   |

## Quality Gates

- See [Scripts](README.md#scripts) for the test suites, build scope, full CI gate, dependency setup, and macOS workaround.
- `mise run format` applies Biome formatting and Markdown lint autofix; `mise run format:check` and `mise run lint` are the read-only Biome and Markdown gates. Individual tasks: `format:biome`, `format:biome:check`, `format:md`, `lint:biome`, `lint:md`, `lint:fix`.
- Without mise, use the matching `pnpm` scripts. The pnpm `format`/`format:check`/`lint` scripts are Biome-only, so add `pnpm run format:md` / `pnpm run lint:md`. There is no pnpm `ci` script; run `format:check`, `lint`, `lint:md`, `check`, `test`, `test:opml`, and `build` with `pnpm run`.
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
- Edit bundled skills under `.apm/skills/`, then run `apm install --only apm --target codex` from the repository root with the APM version recorded as `apm_version` in `apm.lock.yaml` to regenerate `.agents/skills/` and `apm.lock.yaml`. Do not hand-edit generated skill copies.
- Do not add code that bypasses authentication, paid content, DRM, or access controls.
- Keep provider fetch intervals and README wording respectful of source-site terms.
- Put temporary research artifacts under `tmp/` when this repository has one; otherwise use `/tmp` and do not commit generated OPML or scraped dumps.

## Provider Pattern

When adding a provider:

1. Add a schema file in `src/schemas/<provider>.ts` for the external JSON boundary, if the provider uses JSON.
2. Add `src/providers/<provider>.ts` using `createProvider` to keep retrieval, validation, and conversion failures inside the `Provider` Result boundary.
3. Register it in `src/providers/index.ts`.
4. Add README examples and policy notes if user-facing behavior changes.
5. Add focused test coverage with `vite-plus/test` (run via `vp test`) for RSS rendering or provider parsing helpers. Prefer fixtures over live network tests.
6. Run `mise run ci`, or the `pnpm` sequence under [Quality Gates](#quality-gates) if mise is unavailable.

## Task Tracking

- Keep durable user-facing changes in README or release notes when those files exist.
- Do not grow TODO-style docs unless the repository has an explicit TODO file.
- If a durable answer is a rule, update this file instead of burying it in implementation notes.
