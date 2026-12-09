import { extractGraph, findPaths, formatPath, findContainers, getDescriptorIdsByTags, filterGraphByTags } from './graph';
import type { AlpsDocument } from '../parser/alps-parser';

const DOC: AlpsDocument = {
  alps: {
    title: 'Store',
    descriptor: [
      { id: 'Home', type: 'semantic', descriptor: [{ href: '#goCatalog' }, { href: '#goCart' }] },
      {
        id: 'Catalog',
        type: 'semantic',
        descriptor: [{ href: '#goHome' }, { href: '#doAddToCart' }],
      },
      { id: 'Cart', type: 'semantic', descriptor: [{ href: '#goCheckout' }] },
      { id: 'Checkout', type: 'semantic' },
      { id: 'goCatalog', type: 'safe', rt: '#Catalog' },
      { id: 'goCart', type: 'safe', rt: '#Cart' },
      { id: 'goHome', type: 'safe', rt: '#Home' },
      { id: 'doAddToCart', type: 'unsafe', rt: '#Cart' },
      { id: 'goCheckout', type: 'safe', rt: '#Checkout' },
      { id: 'price', type: 'semantic' },
    ],
  },
};

describe('extractGraph', () => {
  const graph = extractGraph(DOC);

  it('extracts states (rt targets and transition containers)', () => {
    expect(graph.states.map(s => s.id).sort()).toEqual(['Cart', 'Catalog', 'Checkout', 'Home']);
  });

  it('extracts transitions with from/to', () => {
    const addToCart = graph.transitions.find(t => t.id === 'doAddToCart');
    expect(addToCart).toEqual({
      id: 'doAddToCart',
      type: 'unsafe',
      title: undefined,
      from: ['Catalog'],
      to: 'Cart',
    });
  });

  it('does not treat plain semantic descriptors as states', () => {
    expect(graph.states.find(s => s.id === 'price')).toBeUndefined();
  });

  it('handles missing ALPS descriptors', () => {
    expect(extractGraph({} as AlpsDocument)).toEqual({ states: [], transitions: [] });
  });

  it('excludes transitions with external rt references', () => {
    const doc: AlpsDocument = {
      alps: {
        descriptor: [
          { id: 'Home', type: 'semantic', descriptor: [{ href: '#goExt' }, { href: '#goSelf' }] },
          { id: 'goExt', type: 'safe', rt: 'other.json#Remote' },
          { id: 'goSelf', type: 'safe', rt: '#Home' },
        ],
      },
    };
    const g = extractGraph(doc);
    expect(g.transitions.map(t => t.id)).toEqual(['goSelf']);
    expect(g.states.map(s => s.id)).toEqual(['Home']);
  });
});

describe('findContainers', () => {
  it('finds all containers of a descriptor', () => {
    expect(findContainers('goHome', DOC.alps.descriptor!)).toEqual(['Catalog']);
  });

  it('returns an empty array when not contained', () => {
    expect(findContainers('price', DOC.alps.descriptor!)).toEqual([]);
  });
});

describe('findPaths', () => {
  const graph = extractGraph(DOC);

  it('enumerates all paths between two states', () => {
    const paths = findPaths(graph, 'Home', 'Checkout');
    const formatted = paths.map(p => formatPath('Home', p)).sort();
    expect(formatted).toEqual([
      'Home --goCart(safe)--> Cart --goCheckout(safe)--> Checkout',
      'Home --goCatalog(safe)--> Catalog --doAddToCart(unsafe)--> Cart --goCheckout(safe)--> Checkout',
    ]);
  });

  it('does not revisit states (no infinite loops on cycles)', () => {
    const paths = findPaths(graph, 'Catalog', 'Checkout');
    const formatted = paths.map(p => formatPath('Catalog', p)).sort();
    expect(formatted).toEqual([
      'Catalog --doAddToCart(unsafe)--> Cart --goCheckout(safe)--> Checkout',
      'Catalog --goHome(safe)--> Home --goCart(safe)--> Cart --goCheckout(safe)--> Checkout',
    ]);
  });

  it('returns an empty array when no path exists', () => {
    expect(findPaths(graph, 'Checkout', 'Home')).toEqual([]);
  });

  it('respects maxPaths', () => {
    expect(findPaths(graph, 'Home', 'Checkout', 1).length).toBe(1);
  });

  it('respects maxDepth', () => {
    expect(findPaths(graph, 'Home', 'Checkout', 10, 0)).toEqual([]);
  });
});

describe('getDescriptorIdsByTags', () => {
  const doc = {
    alps: {
      descriptor: [
        { id: 'Home', type: 'semantic' as const, tag: 'front nav' },
        { id: 'Cart', type: 'semantic' as const, tag: 'cart' },
        { id: 'goCart', type: 'safe' as const, rt: '#Cart', tag: 'cart flow-purchase' },
        { id: 'untagged', type: 'semantic' as const },
      ],
    },
  };

  it('collects ids whose space-separated tags intersect the requested tags', () => {
    expect([...getDescriptorIdsByTags(doc, ['cart'])].sort()).toEqual(['Cart', 'goCart']);
    expect([...getDescriptorIdsByTags(doc, ['flow-purchase', 'nav'])].sort()).toEqual(['Home', 'goCart']);
  });

  it('returns an empty set for unknown tags', () => {
    expect(getDescriptorIdsByTags(doc, ['nope']).size).toBe(0);
  });

  it('handles missing ALPS descriptors when collecting tags', () => {
    expect(getDescriptorIdsByTags({} as AlpsDocument, ['cart']).size).toBe(0);
  });
});

describe('filterGraphByTags', () => {
  const doc: AlpsDocument = {
    alps: {
      descriptor: [
        { id: 'name', tag: 'data' },
        { href: 'https://example.com/common.json#Footer', tag: 'shop' },
        { id: 'Home', tag: 'shop home-page', descriptor: [{ href: '#name' }, { href: '#goList' }, { href: '#goCart' }] },
        { id: 'List', tag: 'browse', descriptor: [{ href: '#goProduct' }, { href: '#goHome' }] },
        { id: 'Product', tag: 'browse', descriptor: [{ href: '#goList' }, { href: '#goCart' }] },
        { id: 'Cart', tag: 'shop cart-page', descriptor: [{ href: '#goHome' }] },
        { id: 'goList', type: 'safe', rt: '#List', tag: 'browse' },
        { id: 'goProduct', type: 'safe', rt: '#Product', tag: 'browse' },
        { id: 'goCart', type: 'unsafe', rt: '#Cart', tag: 'buy' },
        { id: 'goHome', type: 'safe', rt: '#Home' },
      ],
    },
  };

  const slice = (tags: string[]) => {
    const graph = filterGraphByTags(doc, tags);
    return {
      states: graph.states.map(state => state.id),
      edges: graph.transitions.flatMap(trans => trans.from.map(from => `${from} ${trans.id} ${trans.to}`)).sort(),
    };
  };

  it('draws a tagged transition only from the sources that carry a selected tag', () => {
    expect(slice(['browse'])).toEqual({
      states: ['List', 'Product'],
      edges: ['List goProduct Product', 'Product goList List'],
    });
  });

  it('draws a tagged transition from all its sources when none of them carries its tag', () => {
    expect(slice(['buy'])).toEqual({
      states: ['Home', 'Product', 'Cart'],
      edges: ['Home goCart Cart', 'Product goCart Cart'],
    });
  });

  it('draws the transitions between the states of a tag that no transition carries', () => {
    expect(slice(['shop'])).toEqual({
      states: ['Home', 'Cart'],
      edges: ['Cart goHome Home', 'Home goCart Cart'],
    });
  });

  it('combines tags on transitions with tags only on states', () => {
    expect(slice(['browse', 'shop'])).toEqual({
      states: ['Home', 'List', 'Product', 'Cart'],
      edges: ['Cart goHome Home', 'Home goCart Cart', 'Home goList List', 'List goProduct Product', 'Product goList List'],
    });
  });

  it('draws the transitions between states that carry different tags no transition carries', () => {
    expect(slice(['home-page', 'cart-page'])).toEqual({
      states: ['Home', 'Cart'],
      edges: ['Cart goHome Home', 'Home goCart Cart'],
    });
  });

  it('keeps a tagged state on its own', () => {
    expect(slice(['cart-page'])).toEqual({ states: ['Cart'], edges: [] });
  });

  it('is empty for tags only on descriptors that are not states', () => {
    expect(slice(['data'])).toEqual({ states: [], edges: [] });
  });

  it('never draws a transition with an external rt as a source', () => {
    const external: AlpsDocument = {
      alps: {
        descriptor: [
          { id: 'Home', descriptor: [{ href: '#goRemote' }] },
          { id: 'goRemote', type: 'safe', rt: 'other.json#Remote', tag: 'x', descriptor: [{ href: '#goHome' }] },
          { id: 'goHome', type: 'safe', rt: '#Home', tag: 'x' },
        ],
      },
    };
    const graph = filterGraphByTags(external, ['x']);
    expect(graph.states.map(state => state.id)).toEqual(['Home']);
    expect(graph.transitions).toEqual([]);
  });

  it('is empty for a profile without descriptors', () => {
    expect(filterGraphByTags({ alps: {} }, ['shop'])).toEqual({ states: [], transitions: [] });
  });
});
