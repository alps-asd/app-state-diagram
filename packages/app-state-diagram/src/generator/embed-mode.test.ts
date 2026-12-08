import { fullViewUrl, isEmbedMode, limitEmbedShrink } from './embed-mode';

describe('isEmbedMode', () => {
  it('is on only for embed=1', () => {
    expect(isEmbedMode('?tag=flow-buy&embed=1')).toBe(true);
    expect(isEmbedMode('?embed=0')).toBe(false);
    expect(isEmbedMode('?embed=true')).toBe(false);
    expect(isEmbedMode('?embed')).toBe(false);
    expect(isEmbedMode('')).toBe(false);
  });
});

describe('limitEmbedShrink', () => {
  it('keeps the diagram at 60% of its natural width or wider', () => {
    const svg = { width: { baseVal: { value: 1858.67 } }, style: { minWidth: '' } };

    limitEmbedShrink(svg);

    expect(svg.style.minWidth).toBe('1116px');
  });
});

describe('fullViewUrl', () => {
  it('keeps the view parameters, drops embed and points the hash at the descriptor', () => {
    const url = fullViewUrl('https://example.com/alps.json.html?tag=flow-buy&tagOnly=1&embed=1&label=title', 'goCart');

    expect(url).toBe('https://example.com/alps.json.html?tag=flow-buy&tagOnly=1&label=title#goCart');
  });

  it('replaces an existing hash', () => {
    expect(fullViewUrl('file:///docs/alps.html?embed=1#Home', 'Cart')).toBe('file:///docs/alps.html#Cart');
  });

  it('encodes the descriptor id', () => {
    expect(fullViewUrl('https://example.com/a.html?embed=1', 'a b#c')).toBe('https://example.com/a.html#a%20b%23c');
  });
});
