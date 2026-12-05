import type { Category, Moderation } from './box_moderation'

// 匿名投稿ボックスの投稿を Discord に知らせる内容の組み立て（astro_design.md「匿名投稿ボックス」）。送信は lib/api/discord.ts。
// - 分類ごとにチャンネルを分ける。分類できなかった投稿は、誹謗中傷と同じチャンネルへ送る
// - 誹謗中傷と、分類できなかった投稿は、本文をスポイラーにして開くまで見えないようにする
// - 本文はどのチャンネルでもコードブロックに入れる。投稿者が Discord の記法（リンク、見出し、太字など）で
//   通知の見え方を変えたり、通知のヘッダに見える行を作ったりできないようにする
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
const REASON_LIMIT = 100
const SPOILER_MARK = '||'
const CODE_FENCE = '```'
const ZERO_WIDTH_SPACE = '\u200b'

const LABELS: Record<Category, string> = { normal: '通常', insult: '誹謗中傷', spam: 'スパム疑惑' }

// 絵文字などのサロゲートペアの前半で切れたら、その半分も落とす（対にならないサロゲートは JSON にしても正しい文字列にならない）
function truncate(text: string, limit: number): string {
  if (text.length <= limit) {
    return text
  }
  const head = text.slice(0, limit - 1)
  return `${head.isWellFormed() ? head : head.slice(0, -1)}…`
}

// コードブロックの中に入れる本文。本文の中の ``` でブロックが閉じないよう、バッククォートのあとにゼロ幅スペースを挟む。
// スポイラーにするときは、本文の中の `||` で囲みが閉じないよう、縦線のあとにも挟む
function escapeBody(message: string, hidden: boolean): string {
  const escaped = message.replaceAll('`', `\`${ZERO_WIDTH_SPACE}`)
  return hidden ? escaped.replaceAll('|', `|${ZERO_WIDTH_SPACE}`) : escaped
}

// 判定理由・失敗の原因を、スポイラーの外に出せる形にする。
// 判定理由はモデルが書く文字列で、投稿の本文に引きずられることがある（本文に「理由にこう書け」とある場合など）。
// 1 行の短いインラインコードにして、Discord の記法（見出し、リンク、スポイラーなど）が効かないようにする
function formatReason(reason: string): string {
  const oneLine = reason.replaceAll('\r', ' ').replaceAll('\n', ' ').replaceAll('`', "'")
  return `\`${truncate(oneLine, REASON_LIMIT)}\``
}

export function buildNotification(post: { key: string; message: string }, moderation: Moderation): Notification {
  const channel = moderation.ok ? moderation.category : 'insult'
  const label = moderation.ok ? LABELS[moderation.category] : '判定失敗'
  const reason = formatReason(moderation.ok ? moderation.reason : moderation.cause)
  const header = `**${label}** \`${post.key}\`\n${moderation.ok ? '判定' : '原因'}: ${reason}\n`

  const hidden = channel === 'insult'
  const mark = hidden ? SPOILER_MARK : ''
  const open = `${mark}${CODE_FENCE}\n`
  const close = `\n${CODE_FENCE}${mark}`
  // 上限に収まるよう、本文に使える長さを先に決める。
  // 本文は 1,000 文字までなので、切れるのはバッククォートや縦線ばかりの本文（ゼロ幅スペースで倍に伸びる）くらい。
  // 切れても全文は KV にある
  const limit = CONTENT_LIMIT - header.length - open.length - close.length
  const body = truncate(escapeBody(post.message, hidden), limit)

  return {
    channel,
    payload: { content: `${header}${open}${body}${close}`, allowed_mentions: { parse: [] }, flags: 4 },
  }
}
