import { describe, expect, it } from 'vitest'
import { COOLDOWN_MS, isCoolingDown } from '@/lib/box_form'

const sentAt = Date.UTC(2026, 11, 5, 6, 0, 0)

describe('isCoolingDown', () => {
  it('送信の記録が無ければ送れる', () => {
    expect(isCoolingDown(null, sentAt)).toBe(false)
  })

  it('数値として読めない記録は無いものとして扱う', () => {
    expect(isCoolingDown(Number.NaN, sentAt)).toBe(false)
  })

  it('送信の直後から、決めた時間が経つ直前までは送れない', () => {
    expect(isCoolingDown(sentAt, sentAt)).toBe(true)
    expect(isCoolingDown(sentAt, sentAt + COOLDOWN_MS - 1)).toBe(true)
  })

  it('決めた時間が経てば送れる', () => {
    expect(isCoolingDown(sentAt, sentAt + COOLDOWN_MS)).toBe(false)
  })

  it('記録が未来の時刻（時計を戻したとき）なら送れる', () => {
    expect(isCoolingDown(sentAt, sentAt - 1)).toBe(false)
  })
})
