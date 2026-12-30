# CLI reference

Run from your app root after installing the pinned package. Prefix each example with `npx wakebase`. The beta prints the command list for unknown commands. Check the output before relying on the exit code alone.

| Command | Effect |
|---|---|
| `audit` | Print a local JSON inventory of app roots, detected clients, environment example names and cron entries. |
| `init` | Preview changes. Add `--apply` to install. |
| `doctor` | Inspect local files and variable formats. No proof of production execution. |
| `test` | Read the sentinel directly unless demo mode is set. Bypasses cloud decisions. |
| `connect --invite "$WB_INVITE"` | Run an initial check and redeem a one-use invite. Prints a sensitive project token. |
| `status` | Inspect local installation and request cloud timestamps when paired. |
| `logs` | Also print recent cloud runs. Timestamps are UTC. |
| `configure --schedule "0 9 * * *"` | With cloud URL unset, preview the local schedule. Add `--apply` to write. |
| `configure --project ID --interval 432000` | With cloud URL set, change the interval in seconds immediately. |
| `pause --project ID` | Disable the paired project. The Vercel schedule remains installed. |
| `resume --project ID` | Enable the paired project again. |
| `demo run` | Return a simulated success. `demo enable` also simulates locally. Other arguments print disable instructions. |
| `remove` | Preview removal. Add `--apply` to write and redeploy to retire the route. |
| `disconnect --project ID --confirm` | **Deletes the cloud project.** Check the ID and retain necessary history before use. |

There are 13 commands. The two forms of `configure` use different environments. Cloud configuration, pause, resume and deletion require `WAKEBASE_OWNER_TOKEN` and `WAKEBASE_CLOUD_URL`. Keep owner privileges out of the app deployment.

## Runtime tuning

| Setting | Beta behavior |
|---|---|
| `WAKEBASE_TIMEOUT_MS` | Per-attempt timeout. Default 3000 ms, range 500–5000. |
| `WAKEBASE_MAX_ATTEMPTS` | Use an integer from 1 to 4. Default 2. |
| `WAKEBASE_DEMO_MODE` | Literal `true` returns a synthetic success. Unset before verification or pairing. |
| `WAKEBASE_EXECUTION_SOURCE` | Optional source label on decision requests. A label alone cannot prove origin. |

**Schedule caveat.** This version checks installation integrity against `0 9 * * *`. A custom schedule can cause a changed-install warning and block removal. Restore only the WakeBase entry to its original schedule after reviewing the diff.
