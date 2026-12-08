/**
 * `?embed=1` shows the diagram alone so another page can frame it.
 * These functions run in the generated page, embedded with toString(): keep them self-contained.
 */

export function isEmbedMode(search: string): boolean {
  return new URLSearchParams(search).get('embed') === '1';
}

/** The diagram shrinks to fit the frame down to 60% of its natural width, which keeps labels near 10px, then scrolls sideways. */
export function limitEmbedShrink(svg: { width: { baseVal: { value: number } }; style: { minWidth: string } }): void {
  const minZoom = 0.6;
  svg.style.minWidth = Math.ceil(svg.width.baseVal.value * minZoom) + 'px';
}

/** The same view without `embed`, opened on the descriptor `id`. */
export function fullViewUrl(href: string, id: string): string {
  const url = new URL(href);
  url.searchParams.delete('embed');
  url.hash = '#' + encodeURIComponent(id);
  return url.toString();
}
