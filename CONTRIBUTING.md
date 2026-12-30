# Contributing to WakeBase

Thank you for contributing to WakeBase! Please keep pull requests focused, small, and verified.

## Prerequisites
- **Node.js** `>= 22.18.0` (CI tests Node `22` and `24`)
- **Python** `>= 3.11` with `sqlite3` (for `tests/schema.py`)

## Local Verification
```sh
npm ci
npm run typecheck
npm run lint
npm test
npm pack --dry-run
```
*(On Windows where `python3` is not aliased, run `npm run test:node` and `py -3 tests/schema.py` separately.)*

## Engineering Rules
- **Zero runtime dependencies**: Keep `dependencies` empty in `package.json`.
- **No secrets or real `.env` files**: Use synthetic fixtures and local `:memory:` SQLite / `SqliteD1Adapter` in tests.
- **No N+1 queries**: Any new list/dashboard query must have bounded results, indexed access paths, and a query-count assertion.
- **Strict TypeScript & ESLint**: All `.ts` files in `src/cloud/` and `src/shared/` must pass `tsc --noEmit` and `eslint` with zero errors.
