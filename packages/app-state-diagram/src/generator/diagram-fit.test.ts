import { Box, DiagramSvg, fitViewBoxToContent } from './diagram-fit';

function svgDrawing(view: Box, drawn: Box, width: number, height: number) {
  const attributes: Record<string, string> = {};
  const svg: DiagramSvg = {
    viewBox: { baseVal: view },
    width: { baseVal: { valueInSpecifiedUnits: width } },
    height: { baseVal: { valueInSpecifiedUnits: height } },
    getBBox: () => drawn,
    setAttribute: (name, value) => {
      attributes[name] = value;
    },
  };

  return { svg, attributes };
}

describe('fitViewBoxToContent', () => {
  it('grows the viewBox over a label drawn past its edges and keeps the scale', () => {
    const { svg, attributes } = svgDrawing({ x: 0, y: 0, width: 285, height: 132 }, { x: -6, y: 0, width: 330, height: 130 }, 380, 176);

    fitViewBoxToContent(svg);

    expect(attributes.viewBox).toBe('-6 0 330 132');
    expect(svg.width.baseVal.valueInSpecifiedUnits).toBeCloseTo(440);
    expect(svg.height.baseVal.valueInSpecifiedUnits).toBe(176);
  });

  it('keeps a viewBox that already holds the drawing', () => {
    const { svg, attributes } = svgDrawing({ x: 0, y: 0, width: 400, height: 200 }, { x: 4, y: 4, width: 392, height: 192 }, 400, 200);

    fitViewBoxToContent(svg);

    expect(attributes.viewBox).toBe('0 0 400 200');
    expect(svg.width.baseVal.valueInSpecifiedUnits).toBe(400);
    expect(svg.height.baseVal.valueInSpecifiedUnits).toBe(200);
  });

  it('leaves a diagram that is not rendered as it is', () => {
    const { svg, attributes } = svgDrawing({ x: 0, y: 0, width: 400, height: 200 }, { x: 0, y: 0, width: 0, height: 0 }, 400, 200);

    fitViewBoxToContent(svg);

    expect(attributes.viewBox).toBeUndefined();
    expect(svg.width.baseVal.valueInSpecifiedUnits).toBe(400);
  });

  it('leaves an SVG without a viewBox as it is', () => {
    const { svg, attributes } = svgDrawing({ x: 0, y: 0, width: 0, height: 0 }, { x: 0, y: 0, width: 10, height: 10 }, 100, 100);

    fitViewBoxToContent(svg);

    expect(attributes.viewBox).toBeUndefined();
    expect(svg.width.baseVal.valueInSpecifiedUnits).toBe(100);
  });
});
