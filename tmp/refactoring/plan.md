## Refactoring Plan (26/11/25, manga-rss-bridge, Muse VM)

### Diagnostics Summary
- react-doctor score: not run (non-React project; skill prerequisites say similarity + dead-code only)
- Duplicate code pairs: 90%+ = 0 pairs, types 95%+ = 0 pairs (similarity-ts 0.5.0)
- Default threshold (87%): 2 pairs
  - extractNextData corona-ex <-> gangan-online 89.16% -> REAL (identical __NEXT_DATA__ regex + JSON.parse + parseSchema)
  - mockResponses (test helper) <-> createHtmlListProvider 89.78% -> REJECT (semantics differ, test stub vs provider factory)
- --no-size-penalty 90%: 733 pairs -> measurement noise (createApp vs everything), rejected as evidence
- Boundary ownership findings: schemas/ is the validation owner (parse.ts owns parseSchema);
  __NEXT_DATA__ extraction duplicated in 2 providers outside the owner -> consolidate into schemas/parse.ts
- Dead code (knip): unused exports 6, unused exported type 1, unused file 1 (APM generated copy -> reject)

### Priority Actions
1. [High] Boundary/duplication: add parseNextData to src/schemas/parse.ts; corona-ex and gangan-online use it.
   Note: gangan not-found log message gains the provider prefix (log-only, feed response unchanged).
2. [Low] Dead exports: un-export 4 internal sub-schemas (drecomiPlusEpisodeSchema,
   drecomiPlusDehydratedQuerySchema, ganganTitleSchema, kadocomiEpisodeSchema) and 2 fixture
   helpers (flightScripts, splitFlightEntry) - matches existing house pattern of non-exported
   sub-schemas (coronaExIdSchema, chapterSchema, pixivEpisodeSchema...).
3. [Low] Remove unused exported type MangaOnePageMetadata (no references anywhere).

### Estimated Scope
- Immediate fixes: 1 item / Planned fixes: 2 items / Future candidates: 0
