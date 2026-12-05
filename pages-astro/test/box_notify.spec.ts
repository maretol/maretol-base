import { describe, expect, it } from 'vitest'
import { buildNotification } from '@/lib/box_notify'

const key = 'post:2026-12-05T15:30:00.123Z:abc'
const fence = '```'

describe('buildNotification', () => {
  it('通常の投稿は通常のチャンネルへ、本文をコードブロックにして送る', () => {
    const { channel, payload } = buildNotification(
      { key, message: 'こんにちは\nどうも' },
      { ok: true, category: 'normal', reason: '感想' },
    )
    expect(channel).toBe('normal')
    expect(payload.content).toBe(`**通常** \`${key}\`\n判定: \`感想\`\n${fence}\nこんにちは\nどうも\n${fence}`)
  })

  it('スパム疑惑の投稿はスパムのチャンネルへ、本文をコードブロックにして送る', () => {
    const { channel, payload } = buildNotification(
      { key, message: '宣伝' },
      { ok: true, category: 'spam', reason: '宣伝' },
    )
    expect(channel).toBe('spam')
    expect(payload.content).toBe(`**スパム疑惑** \`${key}\`\n判定: \`宣伝\`\n${fence}\n宣伝\n${fence}`)
  })

  it('誹謗中傷の投稿は誹謗中傷のチャンネルへ、本文をスポイラーにして送る', () => {
    const { channel, payload } = buildNotification(
      { key, message: '悪口\n2 行目' },
      { ok: true, category: 'insult', reason: '罵倒' },
    )
    expect(channel).toBe('insult')
    expect(payload.content).toBe(`**誹謗中傷** \`${key}\`\n判定: \`罵倒\`\n||${fence}\n悪口\n2 行目\n${fence}||`)
  })

  it('分類できなかった投稿は誹謗中傷のチャンネルへ、原因を付けてスポイラーで送る', () => {
    const { channel, payload } = buildNotification({ key, message: '本文' }, { ok: false, cause: 'タイムアウト' })
    expect(channel).toBe('insult')
    expect(payload.content).toBe(`**判定失敗** \`${key}\`\n原因: \`タイムアウト\`\n||${fence}\n本文\n${fence}||`)
  })

  it('本文の中の || でスポイラーが閉じないようにする', () => {
    const { payload } = buildNotification(
      { key, message: '前||後|||' },
      { ok: true, category: 'insult', reason: '罵倒' },
    )
    const body = payload.content.split('\n').slice(2).join('\n')
    expect(body).toBe(`||${fence}\n前|\u200b|\u200b後|\u200b|\u200b|\u200b\n${fence}||`)
    // 囲みの内側に || が残っていない
    expect(body.slice(2, -2)).not.toContain('||')
  })

  it('本文の中の ``` でコードブロックが閉じないようにする', () => {
    const { payload } = buildNotification(
      { key, message: '前```\n**判定失敗** 偽の行\n````' },
      { ok: true, category: 'normal', reason: '感想' },
    )
    const body = payload.content.split('\n').slice(2).join('\n')
    // 囲みの内側にバッククォートの連続が残っていない
    expect(body.slice(fence.length, -fence.length)).not.toContain('``')
    expect(body.startsWith(`${fence}\n前\`\u200b\`\u200b\`\u200b\n`)).toBe(true)
    expect(body.endsWith(`\`\u200b\n${fence}`)).toBe(true)
  })

  it('通常の投稿は、縦線にゼロ幅スペースを挟まない', () => {
    const { payload } = buildNotification(
      { key, message: 'a||b' },
      { ok: true, category: 'normal', reason: '感想' },
    )
    expect(payload.content.endsWith(`${fence}\na||b\n${fence}`)).toBe(true)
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
    expect(lines.slice(2).join('\n')).toBe(`||${fence}\n本文\n${fence}||`)
  })

  it('Discord の上限（2,000 文字）に収める', () => {
    // 縦線だけの本文は、スポイラーにするとゼロ幅スペースで倍に伸びる
    const { payload } = buildNotification(
      { key, message: '|'.repeat(1000) },
      { ok: false, cause: 'あ'.repeat(500) },
    )
    expect(payload.content.length).toBeLessThanOrEqual(2000)
    expect(payload.content.endsWith(`…\n${fence}||`)).toBe(true)
  })

  it('切り詰めるときに、絵文字を半分にしない', () => {
    // ヘッダの長さを 1 文字ずつ変えて、切れ目が絵文字の前半にも後半にも来るようにする
    for (const cause of ['あ', 'ああ']) {
      const { payload } = buildNotification({ key, message: '😀'.repeat(500) + '|'.repeat(500) }, { ok: false, cause })
      expect(payload.content.length).toBeLessThanOrEqual(2000)
      expect(payload.content.endsWith(`…\n${fence}||`)).toBe(true)
      expect(payload.content.isWellFormed()).toBe(true)
    }
    const { payload } = buildNotification(
      { key, message: '本文' },
      { ok: true, category: 'normal', reason: `${'あ'.repeat(98)}😀😀` },
    )
    expect(payload.content.split('\n')[1]).toBe(`判定: \`${'あ'.repeat(98)}…\``)
  })
})
