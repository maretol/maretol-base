import { describe, expect, it } from 'vitest'
import { buildNotification } from '@/lib/box_notify'

const key = 'post:2026-12-05T15:30:00.123Z:abc'

describe('buildNotification', () => {
  it('通常の投稿は通常のチャンネルへ、本文をそのまま送る', () => {
    const { channel, payload } = buildNotification(
      { key, message: 'こんにちは\nどうも' },
      { ok: true, category: 'normal', reason: '感想' },
    )
    expect(channel).toBe('normal')
    expect(payload.content).toBe(`**通常** \`${key}\`\n判定: \`感想\`\nこんにちは\nどうも`)
  })

  it('スパム疑惑の投稿はスパムのチャンネルへ、本文をそのまま送る', () => {
    const { channel, payload } = buildNotification(
      { key, message: '宣伝' },
      { ok: true, category: 'spam', reason: '宣伝' },
    )
    expect(channel).toBe('spam')
    expect(payload.content).toBe(`**スパム疑惑** \`${key}\`\n判定: \`宣伝\`\n宣伝`)
  })

  it('誹謗中傷の投稿は誹謗中傷のチャンネルへ、本文をスポイラーにして送る', () => {
    const { channel, payload } = buildNotification(
      { key, message: '悪口\n2 行目' },
      { ok: true, category: 'insult', reason: '罵倒' },
    )
    expect(channel).toBe('insult')
    expect(payload.content).toBe(`**誹謗中傷** \`${key}\`\n判定: \`罵倒\`\n||悪口\n2 行目||`)
  })

  it('分類できなかった投稿は誹謗中傷のチャンネルへ、原因を付けてスポイラーで送る', () => {
    const { channel, payload } = buildNotification({ key, message: '本文' }, { ok: false, cause: 'タイムアウト' })
    expect(channel).toBe('insult')
    expect(payload.content).toBe(`**判定失敗** \`${key}\`\n原因: \`タイムアウト\`\n||本文||`)
  })

  it('本文の中の || でスポイラーが閉じないようにする', () => {
    const { payload } = buildNotification(
      { key, message: '前||後|||' },
      { ok: true, category: 'insult', reason: '罵倒' },
    )
    const body = payload.content.split('\n').slice(2).join('\n')
    expect(body).toBe('||前|\u200b|\u200b後|\u200b|\u200b|\u200b||')
    // 囲みの内側に || が残っていない
    expect(body.slice(2, -2)).not.toContain('||')
  })

  it('本文が \\ で終わっても、閉じる側の || がエスケープされないようにする', () => {
    const { payload } = buildNotification(
      { key, message: '悪口\\' },
      { ok: true, category: 'insult', reason: '罵倒' },
    )
    expect(payload.content.endsWith('悪口\\\u200b||')).toBe(true)
  })

  it('スポイラーにしない本文は、\\ で終わってもそのまま送る', () => {
    const { payload } = buildNotification(
      { key, message: '感想\\' },
      { ok: true, category: 'normal', reason: '感想' },
    )
    expect(payload.content.endsWith('感想\\')).toBe(true)
  })

  it('メンションを無効にし、URL のプレビューを出さない', () => {
    const { payload } = buildNotification(
      { key, message: '@everyone https://example.com' },
      { ok: true, category: 'normal', reason: '感想' },
    )
    expect(payload.allowed_mentions).toEqual({ parse: [] })
    expect(payload.flags).toBe(4)
  })

  it('長い判定理由は切り詰める', () => {
    const { payload } = buildNotification(
      { key, message: '本文' },
      { ok: true, category: 'normal', reason: 'あ'.repeat(500) },
    )
    expect(payload.content.split('\n')[1]).toBe(`判定: \`${'あ'.repeat(99)}…\``)
  })

  it('判定理由は 1 行のインラインコードにして、Discord の記法が効かないようにする', () => {
    const { payload } = buildNotification(
      { key, message: '本文' },
      { ok: true, category: 'insult', reason: '# 見出し\r\n[リンク](https://example.com) `コード` ||隠す||' },
    )
    const lines = payload.content.split('\n')
    expect(lines[1]).toBe("判定: `# 見出し  [リンク](https://example.com) 'コード' ||隠す||`")
    // 理由の中の改行で行が増えていない（3 行目からが本文）
    expect(lines[2]).toBe('||本文||')
  })

  it('Discord の上限（2,000 文字）に収める', () => {
    // 縦線だけの本文は、スポイラーにするとゼロ幅スペースで倍に伸びる
    const { payload } = buildNotification(
      { key, message: '|'.repeat(1000) },
      { ok: false, cause: 'あ'.repeat(500) },
    )
    expect(payload.content.length).toBeLessThanOrEqual(2000)
    expect(payload.content.endsWith('…||')).toBe(true)
  })
})
