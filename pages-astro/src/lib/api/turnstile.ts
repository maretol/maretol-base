import { env } from 'cloudflare:workers'
import { cachedRead } from '@/lib/cached_read'

// 匿名投稿ボックスの bot 対策（Cloudflare Turnstile）。フォームのウィジェットが発行したトークンを、投稿の受付で検証する

const SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
const TIMEOUT_MS = 5000

// 開発サーバーで使う、Turnstile の公式のテスト用キー（必ず通る）。
// 開発サーバーは cloudflare.config.ts の本番の設定（本番のサイトキー）を読むが、本番のキーは localhost では動かない
const DEV_SITE_KEY = '1x00000000000000000000AA'
const DEV_SECRET = '1x0000000000000000000000000000000AA'

// フォームのウィジェットに渡すサイトキー
export function getSiteKey(): string {
  return import.meta.env.DEV ? DEV_SITE_KEY : env.TURNSTILE_SITE_KEY
}

const getSecret = cachedRead<string>('TURNSTILE_SECRET', async () => (await env.TURNSTILE_SECRET.get()) || null)

// passed: 通過 / rejected: トークンが無効（bot の疑い、期限切れ、使用済み）/ unavailable: 検証そのものができなかった
export type TurnstileResult = 'passed' | 'rejected' | 'unavailable'

// こちらの設定や Turnstile 側の問題を示すエラーコード。利用者のトークンのせいではないので unavailable にする
const UNAVAILABLE_CODES = ['missing-input-secret', 'invalid-input-secret', 'internal-error']

type SiteverifyResponse = { success: boolean; 'error-codes'?: string[] }

export async function verifyTurnstile(token: string, ip: string | null): Promise<TurnstileResult> {
  const secret = import.meta.env.DEV ? DEV_SECRET : await getSecret()
  if (secret === null) {
    return 'unavailable'
  }
  const body = new URLSearchParams({ secret, response: token })
  if (ip !== null) {
    body.set('remoteip', ip)
  }
  try {
    const response = await fetch(SITEVERIFY_URL, { method: 'POST', body, signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!response.ok) {
      console.error('[lib/api/turnstile.ts] siteverify failed', { status: response.status })
      return 'unavailable'
    }
    const result = await response.json<SiteverifyResponse>()
    if (result.success) {
      return 'passed'
    }
    const codes = result['error-codes'] ?? []
    if (codes.some((code) => UNAVAILABLE_CODES.includes(code))) {
      console.error('[lib/api/turnstile.ts] siteverify failed', { codes })
      return 'unavailable'
    }
    return 'rejected'
  } catch (e) {
    console.error('[lib/api/turnstile.ts] siteverify failed', e)
    return 'unavailable'
  }
}
