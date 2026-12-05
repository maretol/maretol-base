import type { APIRoute } from 'astro'
import { env, waitUntil } from 'cloudflare:workers'
import { sendNotification } from '@/lib/api/discord'
import { moderate } from '@/lib/api/moderation'
import { verifyTurnstile } from '@/lib/api/turnstile'
import { sendLogs } from '@/lib/axiom'
import { MAX_BODY_BYTES, readLimited } from '@/lib/box_body'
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
// 同じ Transform Rule が固定の値（Set static）で載せるヘッダ。ルールを通ったリクエストの印にする
const CLIENT_PORT_SOURCE_HEADER = 'X-Client-Port-Source'
const CLIENT_PORT_SOURCE = 'edge'

// 送信元のポート。Transform Rule を通った印があり、値がポート番号として読めるときだけ残す。
// ルールが効いていない環境（staging、開発サーバー、ルールを外した本番）では印が付かないので、送信者が自分で付けた値を記録しない。
// 印も送信者が付けられるので、ルールが効いていない環境での偽の値を防ぎきるものではない
function readClientPort(headers: Headers): string | null {
  if (headers.get(CLIENT_PORT_SOURCE_HEADER) !== CLIENT_PORT_SOURCE) {
    return null
  }
  const port = headers.get(CLIENT_PORT_HEADER)
  return port !== null && /^\d{1,5}$/.test(port) ? port : null
}

// フォームの内容を読む。ボディが大きすぎるときは 'too_large'、フォームとして読めないときは null。
// request.formData() はボディの全体をメモリに読み込むので、先に大きさを確かめる。
// Content-Length は送信者の申告なので、合わない値や、付いていない場合（chunked）に備えて、読みながらも数える
async function readForm(request: Request): Promise<FormData | 'too_large' | null> {
  if (Number(request.headers.get('Content-Length')) > MAX_BODY_BYTES) {
    return 'too_large'
  }
  const body = await readLimited(request.body, MAX_BODY_BYTES).catch(() => null)
  if (body === null) {
    return null
  }
  if (body === 'too_large') {
    return 'too_large'
  }
  const contentType = request.headers.get('Content-Type') ?? ''
  return new Response(body, { headers: { 'Content-Type': contentType } }).formData().catch(() => null)
}

// KV は同じキーへの書き込みが 1 秒に 1 回までで、超えた put は 429 の例外になる。
// 受付の保存から判定結果の書き戻しまで、これだけ空ける（1 秒ちょうどを避けて少し余裕を持たせる）
const KV_WRITE_INTERVAL_MS = 1100

function respond(status: number, result: SubmitResult): Response {
  return Response.json(result, { status })
}

// 分類して Discord に通知し、結果を KV の記録に書き戻す。応答を返したあとに waitUntil の中で動かす。
// 分類に失敗した投稿も「判定失敗」として通知するので、ここで投稿が失われることはない（通知に失敗しても KV には残っている）
async function moderateAndNotify(key: string, record: PostRecord, expiration: number, savedAt: number): Promise<void> {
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
  // 分類がすぐ失敗したとき（鍵を読めない、401 など）は、受付の保存から 1 秒経っていないことがある
  await scheduler.wait(Math.max(0, savedAt + KV_WRITE_INTERVAL_MS - Date.now()))
  try {
    const judged = {
      ...record,
      moderation: { ...moderation, promptVersion: MODERATION_PROMPT_VERSION },
      notified: sent.ok,
    }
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

  const form = await readForm(request)
  if (form === 'too_large') {
    return respond(413, { ok: false, error: '送信する内容が大きすぎます' })
  }
  // ボディを読めない、フォームとして解釈できない（途中で切れた multipart、Content-Type の誤りなど）。空の投稿と分けて残す
  if (form === null) {
    recordLogEvent(
      locals,
      createEvent('box_form_unreadable', {
        content_type: request.headers.get('Content-Type'),
        content_length: request.headers.get('Content-Length'),
      }),
    )
    return respond(400, { ok: false, error: '送信した内容を読み取れませんでした。もう一度お試しください' })
  }
  const checked = checkMessage(form.get('message'))
  if (!checked.ok) {
    return respond(400, { ok: false, error: checked.error })
  }

  const token = form.get(TURNSTILE_FIELD)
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
  const savedAt = Date.now()

  // 投稿数の加算に失敗しても、投稿は受け付ける
  await writeCount(dailyCountKey, count + 1).catch((e: unknown) => {
    console.error('[box/submit.ts] failed to count the post', e)
    recordLogEvent(locals, createEvent('box_store_failed', { post_key: key, stage: 'count', ...describeError(e) }))
  })

  recordLogEvent(locals, createEvent('box_post', { post_key: key }))
  waitUntil(moderateAndNotify(key, record, expiration, savedAt))
  return respond(200, { ok: true })
}
