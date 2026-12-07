import { describe, expect, it } from 'vitest'
import { parseInline } from './inline-markdown'

describe('parseInline', () => {
  it('turns bold markers into bold runs and bullets into dots', () => {
    expect(parseInline('Pair these:\n- **Cable Pushdown with Hammer Curl**\nDone.')).toEqual([
      { text: 'Pair these:\n• ', bold: false },
      { text: 'Cable Pushdown with Hammer Curl', bold: true },
      { text: '\nDone.', bold: false },
    ])
  })

  it('makes headings bold and drops an unmatched marker', () => {
    expect(parseInline('## Plan\nKeep **going')).toEqual([
      { text: 'Plan', bold: true },
      { text: '\nKeep going', bold: false },
    ])
  })

  it('leaves plain text and multiplication signs alone', () => {
    expect(parseInline('3 * 10 at 50 lb')).toEqual([{ text: '3 * 10 at 50 lb', bold: false }])
  })
})
