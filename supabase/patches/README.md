# Database patches

Standalone, single-purpose SQL files for the live database, kept apart from the numbered migrations.
Each one is idempotent, changes no tables or data, and has a matching `_ROLLBACK.sql`.

| Patch | What it does | Rollback |
|---|---|---|
| `001_review_deposit_inactive_user_fix.sql` | `review_deposit_request` refuses a deactivated user (their role is NULL) | `001_ROLLBACK.sql` restores the 018 body |

Local regression test: `cd local-dev && node test-patch.mjs` (builds a database with migrations 001..020 only, shows the gap, applies the patch, checks the fix, rolls it back, re-applies).
Patches are never applied automatically; they need the owner's go-ahead.
