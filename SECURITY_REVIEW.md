# WakeBase Security Review

## Implemented Controls
1. **Authentication & Token Hygiene (`src/shared/crypto.ts`, `src/cloud/auth.ts`, `src/probe.mjs`)**:
   - `CRON_SECRET` verified with `crypto.timingSafeEqual` and minimum 32-char length before any network/DB call.
   - Owner passwords hashed with PBKDF2-HMAC-SHA256 (100,000 iterations, 16-byte random salt).
   - Project runtime tokens (`wb_tok_...`, 32 random bytes) and pairing invites (`wb_pair_...`, 32 random bytes) are shown once; only SHA-256 digests are persisted.
   - Token rotation (`POST /v1/projects/:id/tokens`) and revocation (`DELETE /v1/projects/:id/tokens/:tokenId`) are enforced on every authenticated request.
2. **Tenant Isolation & Authorization**:
   - Every owner endpoint calls `requireProjectOwner(db, projectId, session.user_id)`, returning `403 Forbidden` without disclosing project existence.
   - Project runtime tokens are scoped to a single `project_id` and cannot access owner/pairing/deletion endpoints.
3. **Field Encryption & SSRF Protection (`src/shared/crypto.ts`, `src/shared/validation.ts`)**:
   - Notification targets (emails, Discord webhooks) are encrypted with AES-256-GCM using `project:${projectId}:notif` AAD.
   - `validateSafeHttpsUrl()` enforces `https://`, rejects embedded URL credentials, blocks private/loopback/link-local/internal hosts (`127.0.0.0/8`, `10.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.168.0.0/16`, `localhost`, `::1`, `.local`, `.internal`), and allowlists Discord webhook hosts.
4. **Data Minimization & Payload Bounds**:
   - `readBoundedJson` enforces `Content-Type: application/json`, 1–2 KiB max body size, and strict key allowlists.
   - `wrapSupabaseClient` never inspects or transmits SQL, table names, or query rows.
   - Real `.env` files are never read by the CLI or tests.
