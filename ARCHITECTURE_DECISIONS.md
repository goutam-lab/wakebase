# Architecture Decisions

1. **Zero-Dependency Runtime**: Core CLI, probe, client wrapper, and Cloudflare Worker use only Node 24 / Web Standard APIs (`crypto.subtle`, `fetch`, `AbortSignal`, `node:sqlite` for local D1 emulation). Zero runtime npm dependencies.
2. **Cloudflare D1 over Redis**: D1 provides durable, strongly consistent conditional writes for 60s leases and 14-day run history without requiring developers or operators to provision Redis.
3. **Node 24 Built-in `node:sqlite` for Local D1**: Enables exact SQLite/D1 query execution, trigger verification, and `EXPLAIN QUERY PLAN` assertions in CI without native C++ build toolchains.
4. **AST / Static Project Audit without Mutation**: `src/ast.ts` inspects Next.js App Router layouts and server vs. `'use client'` Supabase usage read-only, never silently rewriting user application code.
