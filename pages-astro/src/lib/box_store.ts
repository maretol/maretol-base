import { env } from 'cloudflare:workers'
import { COUNT_TTL_SECONDS } from './box_limit'
import type { Moderation } from './box_moderation'

// 匿名投稿ボックスの KV（BOX_POSTS）の読み書き（astro_design.md「匿名投稿ボックス」）。
// 投稿（post:...）と、送信元ごとのその日の投稿数（count:...）を同じ KV に置く。キーは lib/box_limit.ts

// KV に残す投稿の記録。送信元の項目は、発信者情報の開示を求められたときのために残す
export type PostRecord = {
  message: string
  // 受け付けた時刻（ISO 8601）
  receivedAt: string
  ip: string
  userAgent: string | null
  country: string | null
  // Cloudflare のリクエスト ID。Cloudflare 側のログと突き合わせるときに使う
  ray: string | null
  // 送信元のポート。Cloudflare の Transform Rule を通ったリクエストだけ入る（pages/box/submit.ts）。
  // ルールが効かない staging と開発サーバーでは null
  clientPort: string | null
  // 分類の結果。受け付けた時点では null で、分類のあとに書き戻す
  moderation: (Moderation & { promptVersion: string }) | null
  // Discord への通知が成功したか。通知の前は null
  notified: boolean | null
}

// 投稿を保存する。expiration は失効する時刻（Unix 秒）。分類のあとの書き戻しでも同じ値を渡し、保持期間を延ばさない
export async function savePost(key: string, record: PostRecord, expiration: number): Promise<void> {
  await env.BOX_POSTS.put(key, JSON.stringify(record), { expiration })
}

// その日の投稿数。KV は反映に時間差があるので、ほぼ同時の送信では実際より少なく読めることがある（上限を少し超えるのは許容する）
export async function readCount(key: string): Promise<number> {
  const count = Number(await env.BOX_POSTS.get(key))
  return Number.isFinite(count) ? count : 0
}

export async function writeCount(key: string, count: number): Promise<void> {
  await env.BOX_POSTS.put(key, String(count), { expirationTtl: COUNT_TTL_SECONDS })
}
