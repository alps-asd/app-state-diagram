/**
 * html-generator embeds this function into the page with toString(): keep it self-contained.
 */

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DiagramSvg {
  viewBox: { baseVal: Box };
  width: { baseVal: { valueInSpecifiedUnits: number } };
  height: { baseVal: { valueInSpecifiedUnits: number } };
  getBBox(): Box;
  setAttribute(name: string, value: string): void;
}

/**
 * Grows the viewBox over everything drawn, keeping the scale. Graphviz in WebAssembly estimates
 * text widths, so a Japanese label can be drawn past the viewBox it computed and be clipped.
 * A diagram that is not rendered (display:none) has an empty bounding box and is left as it is.
 */
export function fitViewBoxToContent(svg: DiagramSvg): void {
  const view = svg.viewBox.baseVal;
  const drawn = svg.getBBox();
  if (!view.width || !view.height || !drawn.width || !drawn.height) return;
  const left = Math.min(view.x, drawn.x);
  const top = Math.min(view.y, drawn.y);
  const width = Math.max(view.x + view.width, drawn.x + drawn.width) - left;
  const height = Math.max(view.y + view.height, drawn.y + drawn.height) - top;
  svg.width.baseVal.valueInSpecifiedUnits *= width / view.width;
  svg.height.baseVal.valueInSpecifiedUnits *= height / view.height;
  svg.setAttribute('viewBox', [left, top, width, height].join(' '));
}
