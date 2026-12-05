import { describe, expect, it } from 'vitest'
import { CATEGORIES, parseModeration } from '@/lib/box_moderation'

describe('parseModeration', () => {
  it.each(CATEGORIES)('分類 %s を読む', (category) => {
    expect(parseModeration(JSON.stringify({ category, reason: '理由' }))).toEqual({
      ok: true,
      category,
      reason: '理由',
    })
  })

  it('JSON でない出力は失敗にする', () => {
    expect(parseModeration('normal です')).toEqual({ ok: false, cause: '出力が JSON ではない' })
  })

  it.each([
    ['分類が決めた値でない', { category: 'ok', reason: '理由' }],
    ['分類が無い', { reason: '理由' }],
    ['理由が無い', { category: 'normal' }],
    ['理由が文字列でない', { category: 'normal', reason: 1 }],
    ['オブジェクトでない', 'normal'],
    ['null', null],
  ])('形式の違う出力は失敗にする: %s', (_, output) => {
    expect(parseModeration(JSON.stringify(output))).toEqual({ ok: false, cause: '出力の形式が違う' })
  })
})
