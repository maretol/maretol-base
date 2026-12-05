import type { APIRoute } from 'astro'
import { env, waitUntil } from 'cloudflare:workers'
import { sendNotification } from '@/lib/api/discord'
import { moderate } from '@/lib/api/moderation'
import { verifyTurnstile } from '@/lib/api/turnstile'
import { sendLogs } from '@/lib/axiom'
import { countKey, DAILY_LIMIT, POST_TTL_SECONDS, postKey, rateLimitKey } from '@/lib/box_limit'
import { checkMessage } from '@/lib/box_message'
import { MODERATION_PROMPT_VERSION } from '@/lib/box_moderation'
import { buildNotification } from '@/lib/box_notify'
import { readCount, savePost, writeCount, type PostRecord } from '@/lib/box_store'
import { createEvent, describeError, recordLogEvent } from '@/lib/log'
import { ipRateLimitKey } from '@/lib/rate_limit'

// 匿名投稿ボックスの投稿の受付（astro_design.md「匿名投稿ボックス」）。
// フォーム（components/box/BoxForm.astro、lib/box_form.ts）が fetch で POST し、結果を JSON で受け取る。
// 日本国外からの POST は WAF が止めるので、ここには届かない。他オリジンからの POST は Astro（checkOrigin）が 403 にする

export type SubmitResult = { ok: true } | { ok: false; error: string }

// Turnstile のウィジェットがフォームに足す入力欄の名前
const TURNSTILE_FIELD = 'cf-turnstile-response'
// 送信元のポートを載せるヘッダ。Cloudflare の Transform Rule（Set dynamic で to_string(cf.edge.client_port)）が上書きして載せる。
// IPv4 を複数の契約者で共有している回線では、発信者の特定に IP と時刻のほかにポートが要る
const CLIENT_PORT_HEADER = 'X-Client-Port'

// ヘッダの値がポート番号として読めるときだけ残す。Transform Rule が無い環境（staging や開発サーバー）では、
// 送信者が自分で付けた値がそのまま届くので、数字でないものは捨てる
function readClientPort(headers: Headers): string | null {
  const port = headers.get(CLIENT_PORT_HEADER)
  return port !== null && /^\d{1,5}$/.test(port) ? port : null
}

function respond(status: number, result: SubmitResult): Response {
  return Response.json(result, { status })
}

// 分類して Discord に通知し、結果を KV の記録に書き戻す。応答を返したあとに waitUntil の中で動かす。
// 分類に失敗した投稿も「判定失敗」として通知するので、ここで投稿が失われることはない（通知に失敗しても KV には残っている）
async function moderateAndNotify(key: string, record: PostRecord, expiration: number): Promise<void> {
  const moderation = await moderate(record.message)
  const sent = await sendNotification(buildNotification({ key, message: record.message }, moderation))

  const events = []
  if (!moderation.ok) {
    console.error('[box/submit.ts] moderation failed', { key, cause: moderation.cause })
    events.push(createEvent('box_moderation_failed', { post_key: key, cause: moderation.cause }))
  }
  if (!sent.ok) {
    console.error('[box/submit.ts] notification failed', { key, cause: sent.cause })
    events.push(createEvent('box_notify_failed', { post_key: key, cause: sent.cause }))
  }
  try {
    const judged = { ...record, moderation: { ...moderation, promptVersion: MODERATION_PROMPT_VERSION }, notified: sent.ok }
    await savePost(key, judged, expiration)
  } catch (e) {
    console.error('[box/submit.ts] failed to save the moderation result', { key }, e)
    events.push(createEvent('box_store_failed', { post_key: key, stage: 'moderation', ...describeError(e) }))
  }
  if (events.length > 0) {
    sendLogs({ waitUntil }, events)
  }
}

export const POST: APIRoute = async ({ request, locals }) => {
  const ip = request.headers.get('CF-Connecting-IP')
  const ipKey = ipRateLimitKey(ip ?? 'unknown')
  const now = new Date()

  // 連打を止める。失敗した送信も数える（60 秒で 5 回まで。制限は colo 単位の近似）
  const { success } = await env.POST_RATE_LIMIT.limit({ key: rateLimitKey(ipKey) })
  if (!success) {
    return respond(429, { ok: false, error: '送信が多すぎます。しばらく待ってからお試しください' })
  }

  // 1 日の投稿数。数えるのは受け付けた投稿だけなので、判定は先頭で行い、加算は保存のあとに行う
  const dailyCountKey = countKey(now, ipKey)
  const count = await readCount(dailyCountKey)
  if (count >= DAILY_LIMIT) {
    return respond(429, { ok: false, error: '本日の受付は上限に達しました。明日またお試しください' })
  }

  const form = await request.formData().catch(() => null)
  const checked = checkMessage(form?.get('message'))
  if (!checked.ok) {
    return respond(400, { ok: false, error: checked.error })
  }

  const token = form?.get(TURNSTILE_FIELD)
  if (typeof token !== 'string' || token === '') {
    return respond(403, { ok: false, error: '確認が完了していません。少し待ってからもう一度お試しください' })
  }
  const verified = await verifyTurnstile(token, ip)
  if (verified === 'unavailable') {
    return respond(503, { ok: false, error: '確認ができませんでした。時間をおいて再送してください' })
  }
  if (verified === 'rejected') {
    return respond(403, { ok: false, error: '確認に失敗しました。もう一度お試しください' })
  }

  const key = postKey(now, crypto.randomUUID())
  const expiration = Math.floor(now.getTime() / 1000) + POST_TTL_SECONDS
  const record: PostRecord = {
    message: checked.message,
    receivedAt: now.toISOString(),
    ip: ip ?? 'unknown',
    userAgent: request.headers.get('User-Agent'),
    country: request.headers.get('CF-IPCountry'),
    ray: request.headers.get('CF-Ray'),
    clientPort: readClientPort(request.headers),
    moderation: null,
    notified: null,
  }
  try {
    await savePost(key, record, expiration)
  } catch (e) {
    console.error('[box/submit.ts] failed to save the post', e)
    recordLogEvent(locals, createEvent('box_store_failed', { stage: 'post', ...describeError(e) }))
    return respond(500, { ok: false, error: '保存に失敗しました。時間をおいて再送してください' })
  }

  // 投稿数の加算に失敗しても、投稿は受け付ける
  await writeCount(dailyCountKey, count + 1).catch((e: unknown) => {
    console.error('[box/submit.ts] failed to count the post', e)
    recordLogEvent(locals, createEvent('box_store_failed', { post_key: key, stage: 'count', ...describeError(e) }))
  })

  recordLogEvent(locals, createEvent('box_post', { post_key: key }))
  waitUntil(moderateAndNotify(key, record, expiration))
  return respond(200, { ok: true })
}
