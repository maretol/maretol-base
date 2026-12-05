import { describe, expect, it } from 'vitest'
import { readLimited } from '@/lib/box_body'

function streamOf(...chunks: number[][]): ReadableStream<Uint8Array> {
  return new ReadableStream({
    start(controller) {
      chunks.forEach((chunk) => controller.enqueue(new Uint8Array(chunk)))
      controller.close()
    },
  })
}

describe('readLimited', () => {
  it('ボディが無ければ空を返す', async () => {
    expect(await readLimited(null, 10)).toEqual(new Uint8Array())
  })

  it('複数のチャンクを順につなげて返す', async () => {
    expect(await readLimited(streamOf([1, 2], [3], [4, 5]), 10)).toEqual(new Uint8Array([1, 2, 3, 4, 5]))
  })

  it('上限ちょうどまでは読む', async () => {
    expect(await readLimited(streamOf([1, 2], [3]), 3)).toEqual(new Uint8Array([1, 2, 3]))
  })

  it('上限を超えたら too_large を返し、残りを読まない', async () => {
    let pulled = 0
    const endless = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          pulled += 1
          controller.enqueue(new Uint8Array(4))
        },
      },
      { highWaterMark: 0 },
    )
    expect(await readLimited(endless, 10)).toBe('too_large')
    expect(pulled).toBe(3)
  })
})
