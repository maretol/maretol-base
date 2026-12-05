// 匿名投稿ボックスのリクエストボディを、上限を付けて読む（pages/box/submit.ts）

// ボディの大きさの上限（バイト）。本文は 1,000 文字までで、Turnstile のトークンと multipart の区切りを足しても数 KB に収まる
export const MAX_BODY_BYTES = 32 * 1024

// ストリームを最後まで読んで 1 つにまとめる。合計が limit を超えたら、そこで読むのをやめて 'too_large' を返す
export async function readLimited(
  stream: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<Uint8Array<ArrayBuffer> | 'too_large'> {
  if (stream === null) {
    return new Uint8Array()
  }
  const reader = stream.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) {
      break
    }
    total += value.byteLength
    if (total > limit) {
      await reader.cancel()
      return 'too_large'
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  chunks.reduce((offset, chunk) => {
    bytes.set(chunk, offset)
    return offset + chunk.byteLength
  }, 0)
  return bytes
}
