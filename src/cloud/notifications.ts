import type { D1Database } from './db.ts'
import { decryptField, encryptField, randomHex } from '../shared/crypto.ts'
import { validateEmail, validateSafeHttpsUrl } from '../shared/validation.ts'

export type NotificationEventType = 'failure' | 'missed_run' | 'recovery'

export interface NotificationDeliveryMessage {
  channel: 'email' | 'discord'
  target: string
  project_id: string
  event_type: NotificationEventType
  summary: string
}

export interface NotificationTransport {
  send(msg: NotificationDeliveryMessage): Promise<void>
}

export class LocalTestTransport implements NotificationTransport {
  readonly sent: NotificationDeliveryMessage[] = []
  shouldFail = false

  async send(msg: NotificationDeliveryMessage): Promise<void> {
    if (this.shouldFail) throw new Error('Simulated transport failure')
    this.sent.push(msg)
  }
}

export class DiscordWebhookTransport implements NotificationTransport {
  private readonly fetcher: typeof fetch

  constructor(fetcher: typeof fetch = fetch) {
    this.fetcher = fetcher
  }

  async send(msg: NotificationDeliveryMessage): Promise<void> {
    const url = validateSafeHttpsUrl(
      msg.target,
      /^(discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)$/
    )
    const res = await this.fetcher(url.toString(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        content: `[WakeBase] ${msg.event_type.toUpperCase()} (${msg.project_id}): ${msg.summary}`
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(3000)
    })
    if (!res.ok) throw new Error(`Discord webhook HTTP ${res.status}`)
  }
}

export class HttpEmailTransport implements NotificationTransport {
  private readonly apiKey: string
  private readonly fromAddress: string
  private readonly fetcher: typeof fetch

  constructor(apiKey: string, fromAddress: string, fetcher: typeof fetch = fetch) {
    this.apiKey = apiKey
    this.fromAddress = fromAddress
    this.fetcher = fetcher
  }

  async send(msg: NotificationDeliveryMessage): Promise<void> {
    const res = await this.fetcher('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${this.apiKey}`,
        'content-type': 'application/json'
      },
      body: JSON.stringify({
        from: this.fromAddress,
        to: [msg.target],
        subject: `[WakeBase] ${msg.event_type}: ${msg.project_id}`,
        text: msg.summary
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(3000)
    })
    if (!res.ok) throw new Error(`Email API HTTP ${res.status}`)
  }
}

export async function upsertNotificationPreferences(
  db: D1Database,
  projectId: string,
  masterKeyHex: string,
  input: {
    email_enabled: boolean
    email_target?: string | null
    discord_enabled: boolean
    discord_webhook?: string | null
    cooldown_s: number
    failure_threshold: number
    notify_on_recovery: boolean
  },
  now: number
): Promise<void> {
  const aad = `project:${projectId}:notif`
  const emailEnc =
    input.email_target !== undefined && input.email_target !== null
      ? await encryptField(masterKeyHex, validateEmail(input.email_target), aad)
      : null
  const discordEnc =
    input.discord_webhook !== undefined && input.discord_webhook !== null
      ? await encryptField(
          masterKeyHex,
          validateSafeHttpsUrl(
            input.discord_webhook,
            /^(discord\.com|discordapp\.com|ptb\.discord\.com|canary\.discord\.com)$/
          ).toString(),
          aad
        )
      : null

  await db
    .prepare(
      `INSERT INTO notification_preferences
       (project_id, email_enabled, email_target_enc, discord_enabled, discord_webhook_enc, cooldown_s, failure_threshold, notify_on_recovery, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(project_id) DO UPDATE SET
         email_enabled = excluded.email_enabled,
         email_target_enc = COALESCE(excluded.email_target_enc, notification_preferences.email_target_enc),
         discord_enabled = excluded.discord_enabled,
         discord_webhook_enc = COALESCE(excluded.discord_webhook_enc, notification_preferences.discord_webhook_enc),
         cooldown_s = excluded.cooldown_s,
         failure_threshold = excluded.failure_threshold,
         notify_on_recovery = excluded.notify_on_recovery,
         updated_at = excluded.updated_at`
    )
    .bind(
      projectId,
      input.email_enabled ? 1 : 0,
      emailEnc,
      input.discord_enabled ? 1 : 0,
      discordEnc,
      input.cooldown_s,
      input.failure_threshold,
      input.notify_on_recovery ? 1 : 0,
      now
    )
    .run()
}

export async function dispatchNotification(
  db: D1Database,
  projectId: string,
  masterKeyHex: string,
  eventType: NotificationEventType,
  summary: string,
  now: number,
  transports: { email: NotificationTransport; discord: NotificationTransport },
  consecutiveFailures = 1
): Promise<Array<{ channel: 'email' | 'discord'; status: 'sent' | 'failed' | 'suppressed' }>> {
  const pref = await db
    .prepare(
      `SELECT email_enabled, email_target_enc, discord_enabled, discord_webhook_enc,
              cooldown_s, failure_threshold, notify_on_recovery
       FROM notification_preferences WHERE project_id = ?`
    )
    .bind(projectId)
    .first<{
      email_enabled: number
      email_target_enc: string | null
      discord_enabled: number
      discord_webhook_enc: string | null
      cooldown_s: number
      failure_threshold: number
      notify_on_recovery: number
    }>()

  if (!pref) return []
  if (eventType === 'recovery' && pref.notify_on_recovery !== 1) return []
  if (eventType === 'failure' && consecutiveFailures < pref.failure_threshold) return []

  const aad = `project:${projectId}:notif`
  const bucket = Math.floor(now / pref.cooldown_s)
  const outcomes: Array<{ channel: 'email' | 'discord'; status: 'sent' | 'failed' | 'suppressed' }> = []

  const channels: Array<{
    name: 'email' | 'discord'
    enabled: boolean
    enc: string | null
    transport: NotificationTransport
  }> = [
    {
      name: 'email',
      enabled: pref.email_enabled === 1,
      enc: pref.email_target_enc,
      transport: transports.email
    },
    {
      name: 'discord',
      enabled: pref.discord_enabled === 1,
      enc: pref.discord_webhook_enc,
      transport: transports.discord
    }
  ]

  for (const ch of channels) {
    if (!ch.enabled || !ch.enc) continue
    const dedupKey = `${ch.name}:${eventType}:${bucket}`
    const existing = await db
      .prepare('SELECT id FROM notification_deliveries WHERE project_id = ? AND dedup_key = ?')
      .bind(projectId, dedupKey)
      .first<{ id: string }>()
    if (existing) {
      outcomes.push({ channel: ch.name, status: 'suppressed' })
      continue
    }

    const target = await decryptField(masterKeyHex, ch.enc, aad)
    let sent = false
    let attempts = 0
    let lastError: string | null = null
    for (let i = 0; i < 2; i++) {
      attempts += 1
      try {
        await ch.transport.send({
          channel: ch.name,
          target,
          project_id: projectId,
          event_type: eventType,
          summary
        })
        sent = true
        break
      } catch (e) {
        lastError = e instanceof Error ? e.message.slice(0, 120) : 'delivery_error'
      }
    }

    const status = sent ? 'sent' : 'failed'
    await db
      .prepare(
        `INSERT OR IGNORE INTO notification_deliveries
         (id, project_id, channel, event_type, dedup_key, status, attempts, last_error, created_at, sent_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        'ntf_' + randomHex(12),
        projectId,
        ch.name,
        eventType,
        dedupKey,
        status,
        attempts,
        lastError,
        now,
        sent ? now : null
      )
      .run()
    outcomes.push({ channel: ch.name, status })
  }
  return outcomes
}
