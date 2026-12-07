export interface Run {
  text: string
  bold: boolean
}

/**
 * The little markdown a chat reply uses, as plain runs: **bold** and __bold__ become bold runs,
 * "- " and "* " bullets become "• ", "# " headings become bold lines, and stray markers are dropped.
 */
export function parseInline(src: string): Run[] {
  const lines = src.replace(/\r\n/g, '\n').split('\n').map((line) => {
    const heading = /^\s{0,3}#{1,6}\s+(.*)$/.exec(line)
    if (heading) return `**${heading[1].replace(/\*\*/g, '')}**`
    return line.replace(/^(\s*)[-*]\s+/, '$1• ')
  })
  const runs: Run[] = []
  const re = /(\*\*|__)(.+?)\1/g
  const text = lines.join('\n')
  let last = 0
  for (let m = re.exec(text); m; m = re.exec(text)) {
    if (m.index > last) runs.push({ text: text.slice(last, m.index), bold: false })
    runs.push({ text: m[2], bold: true })
    last = m.index + m[0].length
  }
  if (last < text.length) runs.push({ text: text.slice(last), bold: false })
  return runs.map((r) => ({ ...r, text: r.text.replace(/\*\*|__/g, '') })).filter((r) => r.text.length > 0)
}
