import Anthropic from '@anthropic-ai/sdk'
import { env } from 'cloudflare:workers'
import {
  MODERATION_MODEL,
  MODERATION_SCHEMA,
  MODERATION_SYSTEM_PROMPT,
  parseModeration,
  readTestModeration,
  type Moderation,
} from '@/lib/box_moderation'
import { cachedRead } from '@/lib/cached_read'
import { isProduction } from '@/lib/site'

// 匿名投稿ボックスの投稿を Claude API で分類する。判定基準（プロンプト）と出力の形は lib/box_moderation.ts。
// 分類できなかったとき（API の失敗、判定の拒否、形式の違う出力）は例外にせず、ok: false を返す。
// 呼び出し側（pages/box/submit.ts）は、その投稿を「判定失敗」として通知する

// 応答を返したあとの waitUntil の中で呼ぶので、リトライを含めて waitUntil の時間（30 秒ほど）に収める
const TIMEOUT_MS = 8000
const MAX_RETRIES = 1
// 分類と 1 文の理由だけを出させる。thinking の分も含まれるので、出力そのものよりずっと大きく取る。
// 足りないと stop_reason が max_tokens になり、普通の投稿まで「判定失敗」になる。上限を上げても、課金は実際に出力した分だけ
const MAX_TOKENS = 4096

const getClient = cachedRead<Anthropic>('CLAUDE_API_KEY_FOR_BOX', async () => {
  const apiKey = await env.CLAUDE_API_KEY_FOR_BOX.get()
  return apiKey ? new Anthropic({ apiKey, timeout: TIMEOUT_MS, maxRetries: MAX_RETRIES }) : null
})

// 例外を、通知とログに出す原因の文言にする。鍵の失効や残高切れは、直すまで全部の投稿が失敗するので見分けられるようにする
function describeFailure(error: unknown): string {
  if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
    return `API キーが無効（${error.status}）`
  }
  if (error instanceof Anthropic.RateLimitError) {
    return 'レート制限（429）'
  }
  if (error instanceof Anthropic.APIConnectionTimeoutError) {
    return 'タイムアウト'
  }
  if (error instanceof Anthropic.APIConnectionError) {
    return '接続エラー'
  }
  if (error instanceof Anthropic.APIError) {
    return `API エラー（${error.status}）: ${error.message}`
  }
  return `例外: ${String(error)}`
}

export async function moderate(message: string): Promise<Moderation> {
  // staging と開発サーバーでは、本文の先頭の印（`[test:insult]` など）で分類を指定できる。本番では印も本文として分類する
  const specified = isProduction() ? null : readTestModeration(message)
  if (specified !== null) {
    return specified
  }
  const client = await getClient()
  if (client === null) {
    return { ok: false, cause: 'API キーを読めない' }
  }
  try {
    const response = await client.messages.create({
      model: MODERATION_MODEL,
      max_tokens: MAX_TOKENS,
      system: MODERATION_SYSTEM_PROMPT,
      // 投稿の本文は信頼できない入力なので、ユーザーメッセージにだけ入れる
      messages: [{ role: 'user', content: message }],
      output_config: { effort: 'low', format: { type: 'json_schema', schema: MODERATION_SCHEMA } },
    })
    // 判定の拒否（refusal）や、出力の途中での打ち切り（max_tokens）は、本文があっても使わない
    if (response.stop_reason !== 'end_turn') {
      return { ok: false, cause: `stop_reason: ${response.stop_reason}` }
    }
    const text = response.content.find((block) => block.type === 'text')
    return text ? parseModeration(text.text) : { ok: false, cause: '出力に本文が無い' }
  } catch (e) {
    return { ok: false, cause: describeFailure(e) }
  }
}
