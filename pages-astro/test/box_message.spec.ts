import { describe, expect, it } from 'vitest'
import { checkMessage, MAX_MESSAGE_LENGTH, normalizeMessage } from '@/lib/box_message'

describe('normalizeMessage', () => {
  it('CRLF と CR を LF に揃える', () => {
    expect(normalizeMessage('a\r\nb\rc')).toBe('a\nb\nc')
  })

  it('前後の空白と空行を落とす', () => {
    expect(normalizeMessage('\n\n  こんにちは \n\n')).toBe('こんにちは')
  })

  it('連続する空行を 1 行にまとめる（空白だけの行も空行として扱う）', () => {
    expect(normalizeMessage('a\n\n\n \n　\nb')).toBe('a\n\nb')
  })

  it('1 行だけの空行と、行の中の空白は残す', () => {
    expect(normalizeMessage('a  b\n\nc')).toBe('a  b\n\nc')
  })
})

describe('checkMessage', () => {
  it('正規化した本文を返す', () => {
    expect(checkMessage('こんにちは\r\nどうも')).toEqual({ ok: true, message: 'こんにちは\nどうも' })
  })

  it('文字列でない値は受け付けない', () => {
    expect(checkMessage(null).ok).toBe(false)
    expect(checkMessage(new File([], 'a.txt')).ok).toBe(false)
  })

  it('空と、空白だけの本文は受け付けない', () => {
    expect(checkMessage('').ok).toBe(false)
    expect(checkMessage(' \r\n　\n').ok).toBe(false)
  })

  it('上限ちょうどは受け付け、1 文字でも超えたら受け付けない', () => {
    expect(checkMessage('あ'.repeat(MAX_MESSAGE_LENGTH)).ok).toBe(true)
    expect(checkMessage('あ'.repeat(MAX_MESSAGE_LENGTH + 1)).ok).toBe(false)
  })

  it('文字数は正規化のあとで数える（CRLF の改行を 1 文字と数える）', () => {
    const lines = Array.from({ length: MAX_MESSAGE_LENGTH / 2 }, () => 'a').join('\r\n')
    expect(checkMessage(lines).ok).toBe(true)
  })
})
