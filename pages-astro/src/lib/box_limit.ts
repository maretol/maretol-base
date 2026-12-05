// 匿名投稿ボックスの、投稿数の制限と KV のキー（astro_design.md「匿名投稿ボックス」）

// 同じ送信元（IP。IPv6 は /64）から 1 日に受け付ける投稿の数。日付は日本時間で区切る
export const DAILY_LIMIT = 5
// 投稿を KV に残す秒数（90 日）。発信者情報の開示に備えて送信元を残す期間でもある
export const POST_TTL_SECONDS = 90 * 24 * 60 * 60
// 投稿数のカウンタを KV に残す秒数。日付が変われば使わないので、翌日まで残れば足りる
export const COUNT_TTL_SECONDS = 2 * 24 * 60 * 60

const JST_OFFSET_MS = 9 * 60 * 60 * 1000

// 日本時間の日付（YYYY-MM-DD）
export function jstDate(now: Date): string {
  return new Date(now.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10)
}

// その日の投稿数を数える KV のキー。ipKey は lib/rate_limit.ts の ipRateLimitKey() の値
export function countKey(now: Date, ipKey: string): string {
  return `count:${jstDate(now)}:${ipKey}`
}

// 投稿を保存する KV のキー。時刻を先に置くので、接頭辞で期間を絞って一覧できる。
// Discord の通知にも載せ、通知から KV の記録（送信元を含む）を引けるようにする
export function postKey(now: Date, id: string): string {
  return `post:${now.toISOString()}:${id}`
}

// Rate Limiting バインディングのキー。限定公開記事の解錠と同じバインディングを使うので、接頭辞を付けて別々に数える
export function rateLimitKey(ipKey: string): string {
  return `box:${ipKey}`
}
