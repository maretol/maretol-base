import { env } from 'cloudflare:workers'
import type { Channel, Notification } from '@/lib/box_notify'
import { cachedRead } from '@/lib/cached_read'

// 匿名投稿ボックスの通知を Discord の Webhook に送る。送る内容の組み立ては lib/box_notify.ts。
// Webhook の URL はそれだけで投稿できる秘密の値なので、ログには出さない

const TIMEOUT_MS = 5000

// 分類ごとのチャンネルの Webhook の URL（Secrets Store）
const getWebhookURL: Record<Channel, () => Promise<string | null>> = {
  normal: cachedRead('BOX_WEBHOOK_NORMAL', async () => (await env.BOX_WEBHOOK_NORMAL.get()) || null),
  insult: cachedRead('BOX_WEBHOOK_INSULT', async () => (await env.BOX_WEBHOOK_INSULT.get()) || null),
  spam: cachedRead('BOX_WEBHOOK_SPAM', async () => (await env.BOX_WEBHOOK_SPAM.get()) || null),
}

export type SendResult = { ok: true } | { ok: false; cause: string }

export async function sendNotification({ channel, payload }: Notification): Promise<SendResult> {
  const webhookURL = await getWebhookURL[channel]()
  if (webhookURL === null) {
    return { ok: false, cause: 'Webhook の URL を読めない' }
  }
  try {
    const response = await fetch(webhookURL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    return response.ok ? { ok: true } : { ok: false, cause: `Discord が ${response.status} を返した` }
  } catch (e) {
    // fetch の例外には URL が含まれることがあるので、種類だけを残す
    return { ok: false, cause: e instanceof Error ? e.name : '例外' }
  }
}
