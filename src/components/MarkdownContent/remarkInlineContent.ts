import { EMOJI_SHORT_CODE_REGEX, HASHTAG_REGEX, LN_INVOICE_REGEX } from '@/constants'
import { BLOSSOM_URI_TOKEN } from '@/lib/blossom-uri'
import type { PhrasingContent, Root, Text } from 'mdast'
import type { Plugin } from 'unified'
import type { Node } from 'unist'
import { SKIP, visit } from 'unist-util-visit'

interface InlineContentNode extends Node {
  type: 'hashtag' | 'emoji' | 'invoice' | 'blossom'
  data: {
    hName: string
    hProperties: { value: string }
  }
}

const PATTERNS: { type: InlineContentNode['type']; regex: RegExp }[] = [
  { type: 'blossom', regex: BLOSSOM_URI_TOKEN },
  { type: 'invoice', regex: LN_INVOICE_REGEX },
  { type: 'hashtag', regex: HASHTAG_REGEX },
  { type: 'emoji', regex: EMOJI_SHORT_CODE_REGEX }
]

export const remarkInlineContent: Plugin<[], Root> = () => {
  return (tree, file) => {
    const source = String(file)
    visit(tree, 'text', (node: Text, index, parent) => {
      if (!parent || typeof index !== 'number') return

      let value = node.value
      let consumed = 1
      // GFM may turn an explicit server hint inside a bare Blossom query into
      // an autolink before this visitor runs. Claim it back only if the URL
      // token spans that boundary and the source contains no Markdown markup.
      let next = parent.children[index + consumed]
      while (next?.type === 'link' && next.position) {
        const label = next.children.length === 1 ? next.children[0] : undefined
        if (label?.type !== 'text') break
        const raw = source.slice(next.position.start.offset, next.position.end.offset)
        if (raw !== label.value) break
        const combined = value + label.value
        const spansLink = [...combined.matchAll(BLOSSOM_URI_TOKEN)].some(
          (match) => match.index < value.length && match.index + match[0].length === combined.length
        )
        if (!spansLink) break
        value = combined
        consumed++
        next = parent.children[index + consumed]
      }

      let segments: (Text | InlineContentNode)[] = [{ type: 'text', value }]

      for (const { type, regex } of PATTERNS) {
        const nextSegments: (Text | InlineContentNode)[] = []

        for (const segment of segments) {
          if (segment.type !== 'text' || (type === 'blossom' && parent.type === 'link')) {
            nextSegments.push(segment)
            continue
          }

          const text = (segment as Text).value
          const localRegex = new RegExp(regex.source, regex.flags)
          const matches = Array.from(text.matchAll(localRegex))

          if (matches.length === 0) {
            nextSegments.push(segment)
            continue
          }

          let lastIndex = 0
          for (const match of matches) {
            const matchStart = match.index!
            if (matchStart > lastIndex) {
              nextSegments.push({ type: 'text', value: text.slice(lastIndex, matchStart) })
            }
            nextSegments.push({
              type,
              data: {
                hName: type,
                hProperties: { value: match[0] }
              }
            } as InlineContentNode)
            lastIndex = matchStart + match[0].length
          }
          if (lastIndex < text.length) {
            nextSegments.push({ type: 'text', value: text.slice(lastIndex) })
          }
        }

        segments = nextSegments
      }

      if (segments.length > 1 || (segments.length === 1 && segments[0].type !== 'text')) {
        parent.children.splice(index, consumed, ...(segments as PhrasingContent[]))
        return [SKIP, index + segments.length]
      }
    })
  }
}
