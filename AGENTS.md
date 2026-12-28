# WakeBase implementation instructions

Read README.md, docs/WakeBase-PRD.md, docs/WakeBase-HLD.md, docs/WakeBase-LLD.md, docs/SECURITY.md and docs/SPRINT.md. Follow the LLD for the current implementation boundary. Treat product targets as unverified until tested.

Work in small reviewable changes. Begin with npm test. Use local disposable fixtures and synthetic credentials. Never inspect real .env contents, deploy, publish, send data externally or modify a live database without explicit authorization. Keep the local CLI usable without cloud services. Preserve user code and existing schedules. Run tests and summarize changed files, evidence, risks and rollback after each milestone. No invented pass results.

Enforce scoped prepared queries, bounded result sets and constant query counts. No Redis dependency without a measured need. Preserve the distinction between app success, probe success and scheduler contact. Never report a skipped run as a success. Never claim guaranteed pause prevention.
