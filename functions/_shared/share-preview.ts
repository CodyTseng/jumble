import { findMetadata, shareFilter, type PreviewRoute } from './metadata'

const PRODUCTION_HOST = 'jumble.social'
const PREVIEW_HOST = 'jumble-social.pages.dev'
const CRAWLER =
  /\b(?:Discordbot|TelegramBot|Twitterbot|Slackbot(?:-LinkExpanding)?|facebookexternalhit|WhatsApp|LinkedInBot|Bluesky Cardyb)\b/i

type PageContext = {
  request: Request
  params: { id?: string | string[] }
  next: () => Promise<Response>
}

declare class HTMLRewriter {
  on(
    selector: string,
    handler: { element(element: { setAttribute(name: string, value: string): void }): void }
  ): this
  transform(response: Response): Response
}

export function sharePreview(route: PreviewRoute) {
  return async ({ request, params, next }: PageContext) => {
    const url = new URL(request.url)
    const previewHost = url.hostname === PREVIEW_HOST || url.hostname.endsWith(`.${PREVIEW_HOST}`)
    if (
      (url.hostname !== PRODUCTION_HOST && !previewHost) ||
      !CRAWLER.test(request.headers.get('user-agent') ?? '') ||
      typeof params.id !== 'string'
    ) {
      return next()
    }
    const filter = shareFilter(route, params.id)
    if (!filter) return next()

    const page = await next()
    if (!page.ok || !page.headers.get('content-type')?.includes('text/html') || !page.body)
      return page

    const metadata = await findMetadata(route, filter)
    if (!metadata) return page

    const tags = {
      title: metadata.title,
      description: metadata.description,
      image: metadata.image,
      url: `${url.origin}${url.pathname}`,
      type: route === 'profile' ? 'profile' : 'article'
    }
    const rewriter = new HTMLRewriter()
    for (const [name, value] of Object.entries(tags)) {
      if (!value) continue
      // HTMLRewriter escapes attribute quotes. Preserve literal ampersands as well.
      rewriter.on(`meta[property="og:${name}"]`, {
        element: (element) => element.setAttribute('content', value.replaceAll('&', '&amp;'))
      })
    }
    const response = new Response(page.body, page)
    response.headers.set('Cache-Control', 'private, no-store')
    response.headers.append('Vary', 'User-Agent')
    response.headers.delete('ETag')
    response.headers.delete('Last-Modified')
    response.headers.delete('Content-Length')
    return rewriter.transform(response)
  }
}
