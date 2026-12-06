import { BLOSSOM_URI_TOKEN, hasBlossomScheme } from './blossom-uri'
import {
  EMBEDDED_EVENT_REGEX,
  EMBEDDED_MENTION_REGEX,
  EMOJI_SHORT_CODE_REGEX,
  HASHTAG_REGEX,
  LN_INVOICE_REGEX,
  URL_REGEX,
  WS_URL_REGEX,
  X_URL_REGEX,
  YOUTUBE_URL_REGEX
} from '@/constants'
import { LinkifyIt } from 'linkify-it'
import { nip19 } from 'nostr-tools'
import tlds from 'tlds'
import { isImage, isMedia } from './url'

export type TEmbeddedNodeType =
  | 'text'
  | 'image'
  | 'images'
  | 'media'
  | 'event'
  | 'mention'
  | 'nip-cd-invocation'
  | 'hashtag'
  | 'websocket-url'
  | 'url'
  | 'web-preview'
  | 'bare-url'
  | 'blossom'
  | 'emoji'
  | 'invoice'
  | 'youtube'
  | 'x-post'

export type TEmbeddedNode =
  | {
      type: Exclude<TEmbeddedNodeType, 'images'>
      data: string
    }
  | {
      type: 'images'
      data: string[]
    }

type TContentParser =
  | { type: Exclude<TEmbeddedNodeType, 'images'>; regex: RegExp }
  | ((content: string) => TEmbeddedNode[])

export const EmbeddedHashtagParser: TContentParser = {
  type: 'hashtag',
  regex: HASHTAG_REGEX
}

export const EmbeddedMentionParser: TContentParser = {
  type: 'mention',
  regex: EMBEDDED_MENTION_REGEX
}

// Some clients publish references without the `nostr:` prefix. These parsers
// pick those up so they render like any other reference instead of as a wall of
// bech32. They must run after EmbeddedUrlParser, so that a reference inside a
// link has already been claimed as a URL.
const BARE_MENTION_REGEX = /(?:npub1|nprofile1)[023456789acdefghjklmnpqrstuvwxyz]{20,}/g
const BARE_EVENT_REGEX = /(?:nevent1|note1|naddr1)[023456789acdefghjklmnpqrstuvwxyz]{20,}/g

function createBareReferenceParser(
  regex: RegExp,
  type: 'mention' | 'event'
): (content: string) => TEmbeddedNode[] {
  return (content: string) => {
    const result: TEmbeddedNode[] = []
    let lastIndex = 0

    for (const match of content.matchAll(regex)) {
      let start = match.index!
      const end = start + match[0].length
      // Some clients write a mention as `@npub1…`. The mention already renders
      // its own `@`, so consume that prefix instead of leaving it as text.
      if (type === 'mention' && content[start - 1] === '@') start--
      const before = start === 0 ? '' : content[start - 1]
      const after = content.slice(end)

      // Only treat it as a reference when it stands on its own. A bech32 id
      // wedged between other characters usually belongs to something else —
      // most often a URL, e.g. npub1….blossom.band/image.png.
      const isolated = before === '' || /[\s([<"']/.test(before)
      const runsIntoUrl = /^(?:\.[a-zA-Z0-9-]|\/)/.test(after)
      if (!isolated || runsIntoUrl) continue

      try {
        nip19.decode(match[0])
      } catch {
        continue
      }

      if (start > lastIndex) {
        result.push({ type: 'text', data: content.slice(lastIndex, start) })
      }
      // Normalize to the prefixed form so everything downstream — rendering,
      // layout, block detection — treats it exactly like a prefixed reference.
      result.push({ type, data: `nostr:${match[0]}` })
      lastIndex = end
    }

    if (lastIndex < content.length) {
      result.push({ type: 'text', data: content.slice(lastIndex) })
    }
    return result
  }
}

export const EmbeddedLegacyMentionParser: TContentParser = createBareReferenceParser(
  BARE_MENTION_REGEX,
  'mention'
)

export const EmbeddedLegacyEventParser: TContentParser = createBareReferenceParser(
  BARE_EVENT_REGEX,
  'event'
)

export const EmbeddedEventParser: TContentParser = {
  type: 'event',
  regex: EMBEDDED_EVENT_REGEX
}

export const EmbeddedWebsocketUrlParser: TContentParser = {
  type: 'websocket-url',
  regex: WS_URL_REGEX
}

export const EmbeddedEmojiParser: TContentParser = {
  type: 'emoji',
  regex: EMOJI_SHORT_CODE_REGEX
}

export const EmbeddedLNInvoiceParser: TContentParser = {
  type: 'invoice',
  regex: LN_INVOICE_REGEX
}

// Match both in one pass so a server hint inside a Blossom reference and
// a Blossom reference inside an HTTP URL stay part of their outer token.
const CONTENT_LINK_TOKEN = new RegExp(
  `${URL_REGEX.source}|${BLOSSOM_URI_TOKEN.source}`,
  URL_REGEX.flags
)

export const EmbeddedUrlParser: TContentParser = (content: string) => {
  const matches = content.matchAll(CONTENT_LINK_TOKEN)
  const result: TEmbeddedNode[] = []
  let lastIndex = 0
  for (const match of matches) {
    const matchStart = match.index!
    // Add text before the match
    if (matchStart > lastIndex) {
      result.push({
        type: 'text',
        data: content.slice(lastIndex, matchStart)
      })
    }

    let url = match[0]
    if (url.endsWith(')')) {
      // Handle case where URL is wrapped in parentheses
      const openParens = (url.match(/\(/g) || []).length
      const closeParens = (url.match(/\)/g) || []).length
      if (closeParens > openParens) {
        // More closing parens than opening, likely the last char is not part of URL
        url = url.slice(0, -1)
      }
    }

    let type: TEmbeddedNodeType = 'url'
    if (hasBlossomScheme(url)) {
      type = 'blossom'
    } else if (isImage(url)) {
      type = 'image'
    } else if (isMedia(url)) {
      type = 'media'
    } else if (url.match(YOUTUBE_URL_REGEX)) {
      type = 'youtube'
    } else if (url.match(X_URL_REGEX)) {
      type = 'x-post'
    }

    // Add the match as specific type
    result.push({
      type,
      data: url
    })

    lastIndex = matchStart + url.length
  }
  // Add text after the last match
  if (lastIndex < content.length) {
    result.push({
      type: 'text',
      data: content.slice(lastIndex)
    })
  }
  return result
}

// Profile descriptions keep all HTTP URLs inline, including media and embeds.
export const EmbeddedInlineUrlParser = (content: string): TEmbeddedNode[] =>
  EmbeddedUrlParser(content).map((node) =>
    node.type === 'text' ? node : { type: 'url', data: node.data as string }
  )

// Bare domains (jumble.social/notes, www.habla.news) link the way people expect
// from other apps. Only scheme-less matches count, on the full IANA TLD list;
// explicit URLs are EmbeddedUrlParser's. A match is an inference, so it
// renders as an inline link, never a preview card. Run this parser last, so
// URLs and nostr references claim their text first.
const bareDomainLinkify = new LinkifyIt({
  fuzzyLink: true,
  fuzzyEmail: false,
  fuzzyIP: false
}).tlds(tlds, true)

export const EmbeddedBareDomainParser: TContentParser = (content: string) => {
  const result: TEmbeddedNode[] = []
  let lastIndex = 0
  for (const match of bareDomainLinkify.match(content) ?? []) {
    if (match.schema !== '' || match.index < lastIndex) continue
    if (match.index > lastIndex) {
      result.push({ type: 'text', data: content.slice(lastIndex, match.index) })
    }
    result.push({ type: 'bare-url', data: match.raw })
    lastIndex = match.lastIndex
  }
  if (lastIndex < content.length) {
    result.push({ type: 'text', data: content.slice(lastIndex) })
  }
  return result
}

function tokenizeContent(content: string, parsers: TContentParser[]) {
  let nodes: TEmbeddedNode[] = [{ type: 'text', data: content.trim() }]

  parsers.forEach((parser) => {
    nodes = nodes
      .flatMap((node) => {
        if (node.type !== 'text') return [node]

        if (typeof parser === 'function') {
          return parser(node.data)
        }

        const matches = node.data.matchAll(parser.regex)
        const result: TEmbeddedNode[] = []
        let lastIndex = 0
        for (const match of matches) {
          const matchStart = match.index!
          const nodeStart =
            parser.type === 'mention' && node.data[matchStart - 1] === '@'
              ? matchStart - 1
              : matchStart
          // Add text before the match
          if (nodeStart > lastIndex) {
            result.push({
              type: 'text',
              data: node.data.slice(lastIndex, nodeStart)
            })
          }

          // Add the match as specific type
          result.push({
            type: parser.type,
            data: match[0] // The whole matched string
          })

          lastIndex = matchStart + match[0].length
        }

        // Add text after the last match
        if (lastIndex < node.data.length) {
          result.push({
            type: 'text',
            data: node.data.slice(lastIndex)
          })
        }

        return result
      })
      .filter((n) => n.data !== '')
  })

  return nodes
}

function groupParsedNodes(nodes: TEmbeddedNode[]) {
  return removeExtraNewlines(mergeConsecutiveImageNodes(mergeConsecutiveTextNodes(nodes)))
}

export function parseContent(content: string, parsers: TContentParser[]) {
  return groupParsedNodes(tokenizeContent(content, parsers))
}

// Media renderers resolve Blossom nodes before grouping so they share the
// existing galleries, layout and media visibility rules.
export function parseContentForRendering(content: string, parsers: TContentParser[]) {
  const nodes = tokenizeContent(content, parsers).map((node): TEmbeddedNode => {
    if (node.type !== 'blossom') return node
    if (isImage(node.data)) return { ...node, type: 'image' }
    if (isMedia(node.data)) return { ...node, type: 'media' }
    return node
  })
  return groupParsedNodes(nodes)
}

function mergeConsecutiveTextNodes(nodes: TEmbeddedNode[]) {
  const merged: TEmbeddedNode[] = []
  let currentText = ''

  nodes.forEach((node) => {
    if (node.type === 'text') {
      currentText += node.data
    } else {
      if (currentText) {
        merged.push({ type: 'text', data: currentText })
        currentText = ''
      }
      merged.push(node)
    }
  })

  if (currentText) {
    merged.push({ type: 'text', data: currentText })
  }

  return merged
}

function mergeConsecutiveImageNodes(nodes: TEmbeddedNode[]) {
  const merged: TEmbeddedNode[] = []
  nodes.forEach((node, i) => {
    if (node.type === 'image') {
      const lastNode = merged[merged.length - 1]
      if (lastNode && lastNode.type === 'images') {
        lastNode.data.push(node.data)
      } else {
        merged.push({ type: 'images', data: [node.data] })
      }
    } else if (node.type === 'text' && node.data.trim() === '') {
      // Only remove whitespace-only text nodes if they are sandwiched between image nodes.
      const prev = merged[merged.length - 1]
      const next = nodes[i + 1]
      if (prev && prev.type === 'images' && next && next.type === 'image') {
        return // skip this whitespace node
      } else {
        merged.push(node)
      }
    } else {
      merged.push(node)
    }
  })

  return merged
}

function removeExtraNewlines(nodes: TEmbeddedNode[]) {
  const isBlockNode = (node: TEmbeddedNode) => {
    return ['image', 'images', 'video', 'event'].includes(node.type)
  }

  const newNodes: TEmbeddedNode[] = []
  nodes.forEach((node, i) => {
    if (isBlockNode(node)) {
      newNodes.push(node)
      return
    }

    const prev = nodes[i - 1]
    const next = nodes[i + 1]
    let data = node.data as string
    if (prev && isBlockNode(prev)) {
      data = data.replace(/^[ ]*\n/, '')
    }
    if (next && isBlockNode(next)) {
      data = data.replace(/\n[ ]*$/, '')
    }
    newNodes.push({
      type: node.type as Exclude<TEmbeddedNodeType, 'images'>,
      data
    })
  })
  return newNodes
}
