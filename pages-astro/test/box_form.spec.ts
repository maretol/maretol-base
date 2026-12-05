import { describe, expect, it } from 'vitest'
import { COOLDOWN_MS, cooldownRemaining } from '@/lib/box_form'

const sentAt = 1_800_000_000_000

describe('cooldownRemaining', () => {
  it('送信したことが無ければ 0', () => {
    expect(cooldownRemaining(null, sentAt)).toBe(0)
  })

  it('送信の直後は、待ち時間の全部が残る', () => {
    expect(cooldownRemaining(sentAt, sentAt)).toBe(COOLDOWN_MS / 1000)
  })

  it('残りの秒数は切り上げる', () => {
    expect(cooldownRemaining(sentAt, sentAt + 1)).toBe(60)
    expect(cooldownRemaining(sentAt, sentAt + 59_001)).toBe(1)
  })

  it('待ち時間を過ぎたら 0', () => {
    expect(cooldownRemaining(sentAt, sentAt + COOLDOWN_MS)).toBe(0)
    expect(cooldownRemaining(sentAt, sentAt + COOLDOWN_MS * 10)).toBe(0)
  })

  it('送信の時刻が未来でも、待ち時間は上限を超えない', () => {
    expect(cooldownRemaining(sentAt + 3_600_000, sentAt)).toBe(COOLDOWN_MS / 1000)
  })

  it('数値として読めない値は、送信したことが無いものとして扱う', () => {
    expect(cooldownRemaining(Number.NaN, sentAt)).toBe(0)
  })
})
