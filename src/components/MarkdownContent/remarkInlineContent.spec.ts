import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import type { Node } from 'unist'
import { visit } from 'unist-util-visit'
import { describe, expect, it } from 'vitest'
import { remarkInlineContent } from './remarkInlineContent'

const uri = `blossom:${'a'.repeat(64)}.png?xs=https://cdn.example.com&sz=19`

describe('Markdown Blossom URI tokens', () => {
  it('keeps an explicit server hint intact in a bare URI after formatted text', () => {
    const parser = unified().use(remarkParse).use(remarkGfm).use(remarkInlineContent)
    const source = `**Image** ${uri}, then https://example.org`
    const tree = parser.runSync(parser.parse(source), source)
    const actual: unknown[] = []
    visit(tree, (node: Node) => {
      if (node.type === 'blossom' || node.type === 'link') actual.push(node)
    })
    expect(actual).toEqual([
      { type: 'blossom', data: { hName: 'blossom', hProperties: { value: uri } } },
      expect.objectContaining({ type: 'link', url: 'https://example.org' })
    ])
  })

  it('preserves a separately authored Markdown link after a Blossom reference', () => {
    const parser = unified().use(remarkParse).use(remarkGfm).use(remarkInlineContent)
    const source = `${uri.split('?')[0]}[website](https://example.org)`
    const tree = parser.runSync(parser.parse(source), source)
    const types: string[] = []
    visit(tree, (node) => {
      types.push(node.type)
    })
    expect(types).toContain('blossom')
    expect(types).toContain('link')
  })
})
