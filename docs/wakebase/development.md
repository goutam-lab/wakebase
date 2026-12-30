# Maintainer playbook

## Reproduce the package checks

In a checkout with the committed lockfile, use Node 24 and Python 3.12. On Windows use `py -3 tests/schema.py` if `python3` is unavailable.

```sh
npm ci
npm run typecheck
npm run lint
npm run test:node
python3 tests/schema.py
npm pack --dry-run
```

Check that every intended test file runs, including validation and observability suites. The beta's explicit script list may omit newer suites. Verify the packed artifact in a fresh app with a pre-existing cron entry. Review the tarball for secrets and unintended fixtures.

## Before a release

| Exercise | Required evidence |
|---|---|
| Install twice and remove | One schedule, preserved unrelated entries, refusal to delete modified files |
| Authorization | Missing or incorrect secret produces 401 and zero reads |
| Five-day interval | A controlled clock just below and at 120 hours produces the expected decision on fresh fixtures |
| Concurrent calls | One eligible lease. A stale result cannot replace a newer run |
| Cloud outage | Normal app queries still work. The paired route reports unknown |
| Live scheduler | Time-stamped production records. Document manual calls separately |
| End-to-end check | A real read succeeds and the result appears in cloud history |

## Documentation release

1. Update version pins and verify all CLI flags against the packed files. Confirm both paths work in a clean Next.js project.
2. Keep simulations labeled. Never convert a projection into a passed test without recorded evidence.
3. Review the generated route on upgrade. The installed copy is independent of the package version. Preserve local edits before regenerating it.
4. Preview the README on GitHub and npm. Relative images and guide links may require absolute repository URLs for npm. Verify the packed README before a future release.

[Source repository](https://github.com/goutam-lab/wakebase) · [Published beta](https://www.npmjs.com/package/wakebase/v/0.1.0-beta.1)
