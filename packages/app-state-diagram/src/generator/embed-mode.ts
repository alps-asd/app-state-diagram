/**
 * `?embed=1` shows the diagram alone so another page can frame it.
 * These functions run in the generated page, embedded with toString(): keep them self-contained.
 */

export function isEmbedMode(search: string): boolean {
  return new URLSearchParams(search).get('embed') === '1';
}

/** The same view without `embed`, opened on the descriptor `id`. */
export function fullViewUrl(href: string, id: string): string {
  const url = new URL(href);
  url.searchParams.delete('embed');
  url.hash = '#' + encodeURIComponent(id);
  return url.toString();
}
