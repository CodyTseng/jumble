const BLOSSOM_SCHEME = /^blossom:/i
const BLOSSOM_REFERENCE = /^blossom:([a-f\d]{64})\.([a-z\d]+)(?:\?([^\s#]*))?$/i

// Claim the query along with the reference so its server hints aren't linkified separately.
export const BLOSSOM_URI_TOKEN =
  /\bblossom:[a-f\d]{64}\.[a-z\d]+(?![\w/-])(?:\?[^\s<>"'\x60[\]{}()，。；：！？】）]*[^\s<>"'\x60[\]{}().,;:!?，。；：！？】）])?/gi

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
