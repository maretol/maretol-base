import type { Category, Moderation } from './box_moderation'

// 匿名投稿ボックスの投稿を Discord に知らせる内容の組み立て（astro_design.md「匿名投稿ボックス」）。送信は lib/api/discord.ts。
// - 分類ごとにチャンネルを分ける。分類できなかった投稿は、誹謗中傷と同じチャンネルへ送る
// - 誹謗中傷と、分類できなかった投稿は、本文をスポイラーにして開くまで見えないようにする
// - 送信元（IP や User-Agent）は載せない。Discord には期限なく残るので、送信元は KV（90 日で消える）にだけ置く。
//   KV のキーを載せるので、必要なときは通知から KV の記録を引ける

// 通知先のチャンネル。分類と同じ 3 つ
export type Channel = Category

// Discord の Webhook に送る本文
export type DiscordPayload = {
  content: string
  // 投稿の本文に @everyone などが書かれていても通知を飛ばさない
  allowed_mentions: { parse: [] }
  // SUPPRESS_EMBEDS。本文の URL のプレビューを出さない（スパムの URL を Discord に取得させない）
  flags: 4
}

export type Notification = { channel: Channel; payload: DiscordPayload }

// Discord の content の上限
const CONTENT_LIMIT = 2000
// 通知に載せる判定理由・失敗の原因の長さの上限
const REASON_LIMIT = 200
const SPOILER_MARK = '||'

const LABELS: Record<Category, string> = { normal: '通常', insult: '誹謗中傷', spam: 'スパム疑惑' }

function truncate(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit - 1)}…` : text
}

// スポイラーの中に入れる本文。本文の中の `||` で囲みが閉じないよう、縦線の間にゼロ幅スペースを挟む
function escapeSpoiler(message: string): string {
  return message.replace(/\|(?=\|)/g, '|​')
}

export function buildNotification(post: { key: string; message: string }, moderation: Moderation): Notification {
  const channel = moderation.ok ? moderation.category : 'insult'
  const label = moderation.ok ? LABELS[moderation.category] : '判定失敗'
  const reason = truncate(moderation.ok ? moderation.reason : moderation.cause, REASON_LIMIT)
  const header = `**${label}** \`${post.key}\`\n${moderation.ok ? '判定' : '原因'}: ${reason}\n`

  const hidden = channel === 'insult'
  const mark = hidden ? SPOILER_MARK : ''
  // 上限に収まるよう、本文に使える長さを先に決める。本文は 1,000 文字までなので、切れるのは縦線ばかりの本文を
  // スポイラーにしたとき（ゼロ幅スペースで倍近くに伸びる）くらい。切れても全文は KV にある
  const body = truncate(hidden ? escapeSpoiler(post.message) : post.message, CONTENT_LIMIT - header.length - mark.length * 2)

  return {
    channel,
    payload: { content: `${header}${mark}${body}${mark}`, allowed_mentions: { parse: [] }, flags: 4 },
  }
}
