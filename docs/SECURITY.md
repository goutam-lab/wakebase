# Security and coding standard

## Data boundaries

| Data | Protection | Verification |
|---|---|---|
| Application records | Never read business tables or forward application data. Read a dedicated non-sensitive integer only | Inspect query and outbound payloads using fake data |
| Supabase endpoint and publishable key | Keep configuration on the deployment. Treat this key as public. Enforce grants and RLS | Staging anon can read only the sentinel within the dedicated table and cannot write it. Review existing exposed tables separately |
| Cron bearer secret | Generate at least 32 random bytes using a secure generator. Store as server-only platform secret | Missing, wrong and rotated secrets must fail before any DB call |
| Cloud project tokens | Generate 32 random bytes, show once, store SHA-256 digest of high-entropy token only | Reject revoked credentials. Never reuse token digesting for passwords |
| Usage metadata | HTTPS in transit, provider-managed D1 encryption at rest, scoped authorization, 14-day run history | Review retention, scheduled cleanup and restoration procedures |
| Future recoverable secrets | Avoid collecting. If essential, use a managed KMS and reviewed authenticated encryption library | Require rotation and tamper tests before enabling |

Encryption at rest protects stored media. Authorized service code can still read runtime data. This design does not provide end-to-end encryption. Require TLS certificate validation, prohibit HTTP fallback and never put secrets in URLs. If field encryption becomes necessary, use envelope encryption with AES-256-GCM via an established library, fresh unique nonce per key, authenticated project and field context, key version and authentication tag. Keep master keys outside the database. Do not write custom cryptography.

## Engineering gates

- Never paste production credentials into Antigravity. Exclude .env files from source control and agent context. Never use service-role keys or expose secrets in NEXT_PUBLIC variables.
- Authenticate first. Bind SQL values, allowlist identifiers and enum values, reject unbounded input and avoid user-supplied probe destinations. No global state carrying request credentials across users.
- Log only request ID, duration, outcome and coarse reason. Keep headers, raw provider errors, full URLs, stack traces, SQL values and request bodies out of telemetry. Inspect hosting logs separately.
- Use strict TypeScript for new cloud modules. Keep adapters separate from policy decisions. Add tests for every bug. Use pinned dependencies, lockfiles and review package contents before public distribution.
- Run local installation only in a trusted clean checkout. No concurrent edits during install. Preview all changes. Current rollback is best effort and cannot recover a process crash. Restore only reviewed files from version control if interrupted.
- Before public beta test two independent tenants, token revocation, cross-project reads and writes, replayed leases, payload limits, quota exhaustion and worker outages with controlled fixtures. Authentication failures must not disclose project existence.
- On suspected exposure disable the affected integration, rotate its secret, redeploy and confirm old credentials fail. Review redacted audit records, identify affected owners and document the incident. After database recovery reapply revocations and deletions before serving traffic.
