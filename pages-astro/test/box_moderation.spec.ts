import { describe, expect, it } from 'vitest'
import { CATEGORIES, parseModeration, readTestModeration } from '@/lib/box_moderation'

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

describe('readTestModeration', () => {
  it.each(CATEGORIES)('先頭の印 [test:%s] でその分類にする', (category) => {
    expect(readTestModeration(`[test:${category}] 本文\n2 行目`)).toEqual({
      ok: true,
      category,
      reason: '動作確認用の指定',
    })
  })

  it('先頭の印 [test:fail] で判定失敗にする', () => {
    expect(readTestModeration('[test:fail]')).toEqual({ ok: false, cause: '動作確認用の指定' })
  })

  it.each([
    ['印が無い', '本文'],
    ['印が先頭に無い', '本文 [test:insult]'],
    ['決めていない印', '[test:other] 本文'],
    ['Object の既定のプロパティ名', 'constructor'],
  ])('それ以外は null: %s', (_, message) => {
    expect(readTestModeration(message)).toBeNull()
  })
})
