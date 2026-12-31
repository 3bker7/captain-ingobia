# Problems and Solutions — Captain Ingobia

Record every problem, cause, solution, and preventive check so recurrence is solved from this record (احمد, 2026-12-31).

## Google return lands as guest / slow completion
- Cause: pending attempt only in sessionStorage; Worker schema/seed checks on every API request.
- Solution: mirror pending attempt to local+session storage, URL return marker, auth landing; schema init once per isolate, batched checks, JWKS cache.
- Prevention: google-return and google-speed tests.

## Blank home
- Cause: boot awaited API before first render; blocked localStorage crashed startup.
- Solution: render shell first, API timeout, safe storage, visible fallback.
- Prevention: blank-page regression test.

## android/local.properties published
- Cause: publish manifest included a gitignored local file.
- Solution: scripts/check-publish-manifest.mjs rejects local/secret paths.
- Prevention: publish-guard test; run checker before every push.

## Direct /trust returned home
- Cause: no physical route page/rewrite for direct load.
- Solution: public/trust/index.html, account-deletion page, redirects, route parser.
- Prevention: direct-route tests.

## Team idle / incomplete
- Cause: only one member tasked; replies without next task.
- Solution: different timed task per member, next task immediately on reply, silent self-check.
- Prevention: captain-ingobia-self-check schedule.

## وصلني unreadable in dark / bottom nav covers step 3 / auth empty space
- Cause: hero-ride inherited white text while dark `--primary-dark` is near-white (#cff7ec); wrap bottom padding did not clear nav + sticky actions; auth card floated centred in a full-height void; secondary text small/low contrast.
- Solution: explicit hero-ride colours both themes (dark #163a30/#123f35, text #f3f6f4, small #c9dcd4, all ≥4.5); `--safe-bottom` + scroll-padding 168px; sticky actions with live sticky total above nav; step 3 grouped المبلغ/مين ينفّذ/الملخص; auth surface card + benefits strip; muted #4d5f59 light / #c2d0c9 dark, body 17px, secondary .94rem. Home kept rich, rhythm tightened.
- Prevention: tests/instinct-ux.test.js contrast + safe-bottom + grouping assertions.
