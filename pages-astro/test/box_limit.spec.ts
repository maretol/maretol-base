import { describe, expect, it } from 'vitest'
import { countKey, jstDate, postKey, rateLimitKey } from '@/lib/box_limit'

describe('jstDate', () => {
  it('UTC の 15 時に日本時間の日付が変わる', () => {
    expect(jstDate(new Date('2026-12-05T14:59:59.999Z'))).toBe('2026-12-05')
    expect(jstDate(new Date('2026-12-05T15:00:00.000Z'))).toBe('2026-12-06')
  })

  it('年をまたぐ', () => {
    expect(jstDate(new Date('2026-12-31T15:00:00.000Z'))).toBe('2027-01-01')
  })
})

describe('KV とレート制限のキー', () => {
  const now = new Date('2026-12-05T15:30:00.123Z')

  it('投稿数のキーは日本時間の日付と送信元で決まる', () => {
    expect(countKey(now, '192.0.2.1')).toBe('count:2026-12-06:192.0.2.1')
    expect(countKey(now, '2001:db8:0:1::/64')).toBe('count:2026-12-06:2001:db8:0:1::/64')
  })

  it('投稿のキーは受け付けた時刻（UTC）と ID で決まる', () => {
    expect(postKey(now, 'abc')).toBe('post:2026-12-05T15:30:00.123Z:abc')
  })

  it('レート制限のキーには接頭辞が付く（解錠のキーと重ならない）', () => {
    expect(rateLimitKey('192.0.2.1')).toBe('box:192.0.2.1')
  })
})
