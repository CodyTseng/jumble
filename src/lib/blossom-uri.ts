const BLOSSOM_SCHEME = /^blossom:/i
const BLOSSOM_REFERENCE = /^blossom:([a-f\d]{64})\.([a-z\d]+)(?:\?([^\s#]*))?$/i

const QUERY_CHAR = /[^\s<>"'\x60[\]{}()，。；：！？】）]/.source
const QUERY_END = /[^\s<>"'\x60[\]{}().,;:!?，。；：！？】）]/.source
const QUERY_GROUP = String.raw`\(${QUERY_CHAR}*\)|\[[a-f\d.]*:[a-f\d:.]*\]`

// Claim the whole query, including paired parentheses and bracketed IPv6 hosts,
// while leaving surrounding prose punctuation outside the token.
export const BLOSSOM_URI_TOKEN = new RegExp(
  String.raw`\bblossom:[a-f\d]{64}\.[a-z\d]+(?![\w/-])(?:\?(?:${QUERY_CHAR}|${QUERY_GROUP})*(?:${QUERY_END}|${QUERY_GROUP}))?`,
  'gi'
)

export function hasBlossomScheme(url: string): boolean {
  return BLOSSOM_SCHEME.test(url)
}

export function parseBlossomUri(url: string) {
  const match = BLOSSOM_REFERENCE.exec(url)
  if (!match) return null

  const [, hash, extension, query] = match
  const params = new URLSearchParams(query)
  const sizeHint = params.get('sz')
  const bytes = sizeHint && /^\d+$/.test(sizeHint) ? Number(sizeHint) : 0

  return {
    hash: hash.toLowerCase(),
    extension: extension.toLowerCase(),
    servers: params.getAll('xs'),
    authors: params
      .getAll('as')
      .filter((author) => /^[a-f\d]{64}$/i.test(author))
      .map((author) => author.toLowerCase()),
    size: Number.isSafeInteger(bytes) && bytes > 0 ? bytes : undefined
  }
}
