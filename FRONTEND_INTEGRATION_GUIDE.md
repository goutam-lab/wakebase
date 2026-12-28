# Frontend Integration Guide

The WakeBase backend is ready for consumption by a future frontend/dashboard UI.

- **Shared TypeScript Types**: Import request/response contracts from `src/shared/types.ts` (`ProjectStatusSnapshot`, `DecisionResponse`, `HealthStatus`, `PaginatedResponse`, `ApiErrorEnvelope`).
- **OpenAPI Spec**: Fetch `GET /v1/openapi.json` for full schema generation.
- **Auth Flow**:
  1. `POST /v1/auth/register` -> `POST /v1/auth/login` -> store `wb_usr_...` bearer token in memory/httpOnly cookie.
  2. `GET /v1/stats` returns `counts_by_health` and the owner's project list in 2 SQL queries.
  3. `GET /v1/projects/:id/monitoring?limit=20&cursor=...&status=verified|degraded|failed|unknown` provides cursor-paginated history.
  4. `PUT /v1/projects/:id/notifications` and `PATCH /v1/projects/:id/settings` manage alerts, intervals (`86400..604800`), pause/resume, and Demo Mode.
  5. `GET /v1/projects/:id/badge.svg` renders an embeddable GitHub README health badge.
