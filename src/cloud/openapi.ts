export function buildOpenApiSpec(serverUrl = 'https://api.wakebase.dev'): Record<string, unknown> {
  return {
    openapi: '3.1.0',
    info: {
      title: 'WakeBase Cloud API',
      version: '1.0.0',
      description:
        'Activity-aware database heartbeat, lease coordination, monitoring, and notification API.'
    },
    servers: [{ url: serverUrl }],
    components: {
      securitySchemes: {
        ProjectBearer: { type: 'http', scheme: 'bearer', description: 'Project runtime token (wb_tok_...)' },
        OwnerBearer: { type: 'http', scheme: 'bearer', description: 'Owner session token (wb_usr_...)' }
      }
    },
    paths: {
      '/v1/health': { get: { summary: 'Service health', responses: { '200': { description: 'OK' } } } },
      '/v1/auth/register': { post: { summary: 'Register owner account', responses: { '201': { description: 'Created' } } } },
      '/v1/auth/login': { post: { summary: 'Authenticate owner account', responses: { '200': { description: 'Session token' } } } },
      '/v1/pairing/invites': { post: { summary: 'Create one-time pairing invite', security: [{ OwnerBearer: [] }], responses: { '201': { description: 'Invite created' } } } },
      '/v1/pair': { post: { summary: 'Complete one-time project pairing', responses: { '201': { description: 'Project paired' } } } },
      '/v1/activity': { post: { summary: 'Record observed server-side app activity', security: [{ ProjectBearer: [] }], responses: { '204': { description: 'Recorded' } } } },
      '/v1/decision': { post: { summary: 'Evaluate heartbeat eligibility and acquire lease', security: [{ ProjectBearer: [] }], responses: { '200': { description: 'Decision' } } } },
      '/v1/result': { post: { summary: 'Report probe result for active lease', security: [{ ProjectBearer: [] }], responses: { '204': { description: 'Accepted' }, '409': { description: 'Stale or duplicate lease' } } } },
      '/v1/status': { get: { summary: 'Get current project status and 14-day run history', security: [{ ProjectBearer: [] }], responses: { '200': { description: 'Status snapshot' } } } },
      '/v1/stats': { get: { summary: 'Get owner dashboard aggregate statistics', security: [{ OwnerBearer: [] }], responses: { '200': { description: 'Dashboard stats' } } } },
      '/v1/projects': { get: { summary: 'List owner projects', security: [{ OwnerBearer: [] }], responses: { '200': { description: 'Project list' } } } },
      '/v1/projects/{id}/settings': { patch: { summary: 'Update project settings', security: [{ OwnerBearer: [] }], responses: { '200': { description: 'Updated' } } } },
      '/v1/projects/{id}/tokens': { post: { summary: 'Rotate or issue project runtime token', security: [{ OwnerBearer: [] }], responses: { '201': { description: 'Token issued' } } } },
      '/v1/projects/{id}/tokens/{tokenId}': { delete: { summary: 'Revoke a project runtime token', security: [{ OwnerBearer: [] }], responses: { '204': { description: 'Revoked' } } } },
      '/v1/projects/{id}/monitoring': { get: { summary: 'List paginated monitoring checks', security: [{ OwnerBearer: [] }], responses: { '200': { description: 'Monitoring history' } } } },
      '/v1/projects/{id}/executions': { get: { summary: 'List paginated scheduler execution history', security: [{ OwnerBearer: [] }], responses: { '200': { description: 'Scheduler executions' } } } },
      '/v1/projects/{id}/recoveries': { get: { summary: 'List failure and recovery history', security: [{ OwnerBearer: [] }], responses: { '200': { description: 'Failure/recovery history' } } } },
      '/v1/maintenance': { get: { summary: 'List Cloudflare scheduled maintenance executions', security: [{ OwnerBearer: [] }], responses: { '200': { description: 'Maintenance logs' } } } },
      '/v1/projects/{id}/badge.svg': { get: { summary: 'Get SVG health badge', responses: { '200': { description: 'SVG image' } } } },
      '/v1/projects/{id}/notifications': {
        get: { summary: 'Get notification preferences and deliveries', security: [{ OwnerBearer: [] }], responses: { '200': { description: 'Preferences and history' } } },
        put: { summary: 'Update notification preferences', security: [{ OwnerBearer: [] }], responses: { '200': { description: 'Updated' } } }
      },
      '/v1/projects/{id}/export': { get: { summary: 'Export project data', security: [{ OwnerBearer: [] }], responses: { '200': { description: 'JSON export' } } } },
      '/v1/projects/{id}': { delete: { summary: 'Delete project and cascade data', security: [{ OwnerBearer: [] }], responses: { '204': { description: 'Deleted' } } } }
    }
  }
}
