// 匿名投稿ボックス（/box）の投稿の本文の正規化と検証（astro_design.md「匿名投稿ボックス」）。
// フォーム（components/box/BoxForm.astro）と投稿の受付（pages/box/submit.ts）の両方が使う

// 本文の文字数の上限。textarea の maxlength と同じ数え方（UTF-16 の長さ。絵文字の多くは 2 と数える）にする
export const MAX_MESSAGE_LENGTH = 1000

// 空白だけの行かどうか。全角の空白も空白として扱う
function isBlankLine(line: string): boolean {
  return line.trim() === ''
}

// 本文を保存する形に揃える。
// - フォームの送信では改行が CRLF になるので LF に揃える（揃えないと、フォームの残り文字数とここでの文字数がずれる）
// - 前後の空白と空行を落とす
// - 空行だけを大量に送れないよう、連続する空行は 1 行にまとめる
export function normalizeMessage(input: string): string {
  const lines = input.replace(/\r\n?/g, '\n').split('\n')
  const kept = lines.filter((line, index) => !isBlankLine(line) || !isBlankLine(lines[index - 1] ?? ''))
  return kept
    .map((line) => (isBlankLine(line) ? '' : line))
    .join('\n')
    .trim()
}

export type MessageCheck = { ok: true; message: string } | { ok: false; error: string }

// フォームから受け取った値を検証する。通ったときは、正規化した本文を返す
export function checkMessage(input: unknown): MessageCheck {
  if (typeof input !== 'string') {
    return { ok: false, error: 'メッセージを入力してください' }
  }
  const message = normalizeMessage(input)
  if (message === '') {
    return { ok: false, error: 'メッセージを入力してください' }
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    return { ok: false, error: `メッセージは ${MAX_MESSAGE_LENGTH} 文字以内で入力してください` }
  }
  return { ok: true, message }
}
