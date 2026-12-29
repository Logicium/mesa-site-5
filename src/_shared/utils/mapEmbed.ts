const GOOGLE_HOST = /(^|\.)google\.[a-z.]+$|(^|\.)goo\.gl$|^g\.co$/

/** Keyless Google embed that geocodes the place and pins it. Works on any domain with no API key. */
export function addressEmbedUrl(place: string): string {
  return `https://www.google.com/maps?q=${encodeURIComponent(place)}&z=16&output=embed`
}

/**
 * The URL a map iframe can actually load. Owners paste whatever Google gives them: a share link
 * (maps.app.goo.gl), a place page, or the whole iframe tag. Google only allows its embed URLs inside
 * a frame, so anything else from Google is replaced by an embed of the street address.
 */
export function mapEmbedSrc(saved: string | undefined, address: string | undefined): string {
  const fromAddress = address?.trim() ? addressEmbedUrl(address.trim()) : ''
  const raw = saved?.trim() ?? ''
  const pasted = /<iframe[^>]*\ssrc=["']([^"']+)["']/i.exec(raw)?.[1] ?? raw
  if (!pasted) return fromAddress

  let url: URL
  try { url = new URL(pasted) } catch { return fromAddress }
  if (url.protocol !== 'https:') return fromAddress
  if (!GOOGLE_HOST.test(url.hostname)) return pasted

  const embeddable = url.pathname.startsWith('/maps/embed') || url.searchParams.get('output') === 'embed'
    || url.pathname.startsWith('/maps/d/embed')
  return embeddable ? pasted : fromAddress
}
