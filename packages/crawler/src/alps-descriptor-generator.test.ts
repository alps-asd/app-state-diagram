import {
  parseAIResponse,
  generatePrompt,
  buildHeuristicAlps,
  reconcileAlpsDocument,
  deriveStateIdFromPattern,
} from './alps-descriptor-generator.js';
import { DomSkeletonExtractor } from './dom-skeleton-extractor.js';
import { UrlPatternClassifier } from './url-pattern-classifier.js';
import { AlpsValidator } from '@alps-asd/app-state-diagram/validator/index.js';
import { generateDot } from '@alps-asd/app-state-diagram/generator/dot-generator.js';

describe('alps-descriptor-generator', () => {
  describe('parseAIResponse', () => {
    it('extracts JSON wrapped in prose and markdown fences and normalizes ALPS fields', () => {
      const response = `
Sure! Here is the extracted ALPS profile for this page:

\`\`\`json
{
  "state": {
    "id": "ProductDetail",
    "title": "Product Detail",
    "tag": ["domain-product", "flow-purchase"]
  },
  "semantics": [
    { "id": "productId", "title": "Product ID" },
    { "id": "quantity", "title": "Quantity" }
  ],
  "transitions": [
    {
      "id": "goCart",
      "type": "safe",
      "rt": "Cart",
      "tag": ["domain-cart"]
    },
    {
      "id": "doAddToCart",
      "type": "unsafe",
      "rt": "#Cart",
      "descriptor": [{ "href": "productId" }, { "href": "#quantity" }]
    }
  ]
}
\`\`\`

Hope this helps!
`;

      const parsed = parseAIResponse(response);
      expect(parsed.state.id).toBe('ProductDetail');
      expect(parsed.state.type).toBe('semantic');
      expect(parsed.state.tag).toBe('domain-product flow-purchase');
      expect(parsed.state.descriptor).toEqual([
        { href: '#productId' },
        { href: '#quantity' },
        { href: '#goCart' },
        { href: '#doAddToCart' },
      ]);
      expect(parsed.transitions[0].rt).toBe('#Cart');
      expect(parsed.transitions[0].tag).toBe('domain-cart');
      expect(parsed.transitions[1].descriptor).toEqual([
        { href: '#productId' },
        { href: '#quantity' },
      ]);
    });

    it('extracts JSON wrapped in prose without markdown fences', () => {
      const response = `Result: {"state":{"id":"Home"},"semantics":[],"transitions":[]} Done.`;
      const parsed = parseAIResponse(response);
      expect(parsed.state.id).toBe('Home');
    });

    it('throws a clear error when state.id is missing', () => {
      expect(() => parseAIResponse('{"state":{}}')).toThrow(/missing required "id"/);
      expect(() => parseAIResponse('No JSON here')).toThrow(/does not contain a JSON object/);
    });
  });

  describe('generatePrompt', () => {
    it('includes knownContext and extracted skeleton metadata', () => {
      const extractor = new DomSkeletonExtractor();
      const skeleton = extractor.extract(
        '<html><head><title>Cart</title></head><body><h1>Shopping Cart</h1><a href="/checkout">Checkout</a></body></html>',
        'https://example.com/cart'
      );

      const prompt = generatePrompt(skeleton, '/cart', {
        knownStates: [{ id: 'Home', urlPattern: '/', title: 'Home Page' }],
        knownSemantics: ['productId'],
      });

      expect(prompt).toContain('"knownStates"');
      expect(prompt).toContain('"Home"');
      expect(prompt).toContain('"productId"');
      expect(prompt).toContain('h1: Shopping Cart');
      expect(prompt).toContain('"text": "Checkout"');
    });
  });

  describe('deriveStateIdFromPattern & buildHeuristicAlps', () => {
    it('derives readable PascalCase state IDs', () => {
      expect(deriveStateIdFromPattern('/')).toBe('Home');
      expect(deriveStateIdFromPattern('/products')).toBe('Products');
      expect(deriveStateIdFromPattern('/products/{id}')).toBe('ProductDetail');
      expect(deriveStateIdFromPattern('/private/bookmark/lawyer')).toBe('PrivateBookmarkLawyer');
      expect(deriveStateIdFromPattern('/about.html')).toBe('About');
      expect(deriveStateIdFromPattern('/catalogue/{slug}')).toBe('CatalogueDetail');
      expect(deriveStateIdFromPattern('/catalogue/page-{page_id}.html')).toBe('CataloguePageDetail');
      expect(deriveStateIdFromPattern('/tokyo/a_{a_id}/l_{l_id}')).toBe('TokyoDetail');
    });

    it('drops a GET form that reloads its own page without inputs and keeps one that sends a query', () => {
      const extractor = new DomSkeletonExtractor();
      const build = (form: string) => buildHeuristicAlps(
        [{ url: 'https://example.com/', urlPattern: '/', depth: 0, skeleton: extractor.extract(`<html><body>${form}</body></html>`, 'https://example.com/') }],
        [],
        { startUrl: 'https://example.com/' }
      );

      const basket = build('<form><button type="submit">Add to basket</button></form>');
      expect(basket.alps.descriptor!.find(d => d.id === 'goHome')).toBeUndefined();

      const search = build('<form><input name="q"><button type="submit">Search</button></form>');
      expect(search.alps.descriptor!.find(d => d.id === 'goHome')).toMatchObject({
        type: 'safe',
        rt: '#Home',
        descriptor: [{ href: '#q' }],
      });

      // On a page with a query, an empty GET form leads to the page without it
      const results = 'https://example.com/?q=foo';
      const clear = buildHeuristicAlps(
        [{ url: results, urlPattern: '/', depth: 0, skeleton: extractor.extract('<form><button>Clear search</button></form>', results) }],
        [],
        { startUrl: 'https://example.com/' }
      );
      expect(clear.alps.descriptor!.find(d => d.id === 'goHome')).toMatchObject({ type: 'safe', rt: '#Home' });
    });

    it('keeps an empty GET form that leads to another page of the same pattern', () => {
      const extractor = new DomSkeletonExtractor();
      const url = 'https://example.com/products/123';
      const classifier = new UrlPatternClassifier();
      classifier.classify(url);
      const alps = buildHeuristicAlps(
        [{
          url,
          urlPattern: '/products/{id}',
          depth: 0,
          skeleton: extractor.extract('<html><body><form action="/products/456"><button type="submit">Next product</button></form></body></html>', url),
        }],
        [],
        { startUrl: url, classifier }
      );

      expect(alps.alps.descriptor!.find(d => d.rt === '#ProductDetail')).toMatchObject({ type: 'safe' });
    });

    it('adds the form heading and submit text to a transition a link created first', () => {
      const extractor = new DomSkeletonExtractor();
      const url = 'https://example.com/';
      const alps = buildHeuristicAlps(
        [{
          url,
          urlPattern: '/',
          depth: 0,
          skeleton: extractor.extract(
            '<html><body><a href="/search">Search</a><form action="/search"><input name="q"><button type="submit">Find</button></form></body></html>',
            url
          ),
        }, {
          url: 'https://example.com/search',
          urlPattern: '/search',
          depth: 1,
          skeleton: extractor.extract('<html><body><h1>Results</h1></body></html>', 'https://example.com/search'),
        }],
        [{ fromPattern: '/', toPattern: '/search', href: 'https://example.com/search', linkText: 'Search', type: 'navigation' }],
        { startUrl: url }
      );

      const doc = alps.alps.descriptor!.find(d => d.id === 'goSearch')?.doc;
      expect(typeof doc === 'object' ? doc.value : doc).toContain('Submit button: "Find"');
    });

    it('leaves states and transitions unnamed and records what the site showed in doc', () => {
      const extractor = new DomSkeletonExtractor();
      const page = (url: string, pattern: string, html: string) => ({
        url, urlPattern: pattern, depth: 0, skeleton: extractor.extract(html, url),
      });
      const alps = buildHeuristicAlps(
        [
          page('https://example.com/', '/', '<title>Quotes</title><h1>Quotes</h1><h3>Top "tags"</h3><h3>Top "tags"</h3><a href="/author/ada">(about)</a>'),
          page('https://example.com/page/2/', '/page/{id}', '<title>Quotes</title><a href="/author/ada">Ada Lovelace</a>'),
          page('https://example.com/author/ada', '/author/{slug}', '<title>Quotes</title><h3>Ada Lovelace</h3>'),
        ],
        [
          { fromPattern: '/', toPattern: '/author/{slug}', href: 'https://example.com/author/ada', linkText: '(about)', type: 'navigation' },
          { fromPattern: '/page/{id}', toPattern: '/author/{slug}', href: 'https://example.com/author/ada', linkText: 'Ada Lovelace', type: 'navigation' },
        ],
        { startUrl: 'https://example.com/' }
      );
      const byId = (id: string) => alps.alps.descriptor!.find(d => d.id === id);

      // "Quotes" is on both pages, so only the h3 tells the home page apart
      expect(byId('Home')).toMatchObject({
        doc: { value: 'Page state for /. Sample URL: https://example.com/. Headings: "Top \\"tags\\""' },
      });
      expect(byId('Home')).not.toHaveProperty('title');
      expect(byId('goAuthorDetail')).toEqual({
        id: 'goAuthorDetail',
        type: 'safe',
        rt: '#AuthorDetail',
        doc: { value: 'Navigate to AuthorDetail (/author/{slug}). Link text: "(about)", "Ada Lovelace"' },
      });
    });

    it('builds a valid ALPS document with linked states and zero UnknownState edges', () => {
      const extractor = new DomSkeletonExtractor();
      const home = extractor.extract(
        `<html><head><title>Store Home</title></head><body>
          <nav><a href="/products">Products</a><a href="/cart">Cart</a></nav>
        </body></html>`,
        'https://example.com/'
      );
      const products = extractor.extract(
        `<html><head><title>Products</title></head><body>
          <a href="/">Home</a>
          <a href="/products/123">Item 123</a>
        </body></html>`,
        'https://example.com/products'
      );
      const detail = extractor.extract(
        `<html><head><title>Product Detail</title></head><body>
          <form action="/cart" method="POST">
            <input type="hidden" name="productId" required>
            <input type="number" name="quantity" required>
            <button type="submit">Add to Cart</button>
          </form>
          <a href="/products">Back</a>
        </body></html>`,
        'https://example.com/products/123'
      );

      const alps = buildHeuristicAlps(
        [
          { url: 'https://example.com/', urlPattern: '/', depth: 0, skeleton: home },
          { url: 'https://example.com/products', urlPattern: '/products', depth: 1, skeleton: products },
          { url: 'https://example.com/products/123', urlPattern: '/products/{id}', depth: 2, skeleton: detail },
        ],
        [
          { fromPattern: '/', toPattern: '/products', href: 'https://example.com/products', linkText: 'Products', type: 'navigation' },
          { fromPattern: '/', toPattern: '/cart', href: 'https://example.com/cart', linkText: 'Cart', type: 'navigation' },
          { fromPattern: '/products', toPattern: '/', href: 'https://example.com/', linkText: 'Home', type: 'navigation' },
          { fromPattern: '/products', toPattern: '/products/{id}', href: 'https://example.com/products/123', linkText: 'Item 123', type: 'navigation' },
          { fromPattern: '/products/{id}', toPattern: '/products', href: 'https://example.com/products', linkText: 'Back', type: 'navigation' },
        ],
        { startUrl: 'https://example.com/' }
      );

      const validator = new AlpsValidator();
      const validation = validator.validate(alps);
      expect(validation.errors).toEqual([]);

      const dot = generateDot(alps);
      expect(dot).not.toContain('UnknownState');
      expect(dot).toContain('Home -> Products');
      expect(dot).toContain('Products -> ProductDetail');
      expect(dot).toContain('ProductDetail -> Cart');
      // A link alone to a page not crawled is left out; the form keeps where it leads
      expect(dot).not.toContain('Home -> Cart');
      expect(alps.alps.descriptor!.find(d => d.id === 'Cart')).toEqual({
        id: 'Cart',
        type: 'semantic',
        tag: 'not-crawled',
        doc: { value: 'Not crawled: /cart' },
      });
    });

    it('reconcileAlpsDocument fixes missing rt targets, missing href refs, array tags, and duplicate IDs', () => {
      const reconciled = reconcileAlpsDocument({
        alps: {
          title: 'Broken Draft',
          descriptor: [
            { id: 'Home', type: 'semantic', tag: ['a', 'b'] as unknown as string, descriptor: [{ href: '#goMissing' }] },
            { id: 'Home', type: 'semantic', descriptor: [{ href: '#doSubmit' }] },
            { id: 'goMissing', type: 'safe', rt: '#UncrawledState' },
            { id: 'doSubmit', type: 'unsafe', rt: '#Home', descriptor: [{ href: '#undeclaredField' }] },
          ],
        },
      });

      const validator = new AlpsValidator();
      expect(validator.validate(reconciled).errors).toEqual([]);
      const home = reconciled.alps.descriptor!.find(d => d.id === 'Home')!;
      expect(home.tag).toBe('a b');
      expect(home.descriptor).toEqual([{ href: '#goMissing' }, { href: '#doSubmit' }]);
      expect(reconciled.alps.descriptor!.some(d => d.id === 'UncrawledState')).toBe(true);
      expect(reconciled.alps.descriptor!.some(d => d.id === 'undeclaredField')).toBe(true);
    });

    it('preserves external refs and inline child descriptors in reconcileAlpsDocument and parseAIResponse', () => {
      const parsed = parseAIResponse(JSON.stringify({
        state: {
          id: 'OrderPage',
          descriptor: [
            { href: 'common.json#Address' },
            { id: 'inlineNote', type: 'semantic', title: 'Note' },
          ],
        },
        semantics: [],
        transitions: [
          { id: 'goExternalDocs', type: 'safe', rt: 'https://example.com/alps.json#Docs' },
        ],
      }));

      expect(parsed.state.descriptor).toEqual([
        { href: 'common.json#Address' },
        { id: 'inlineNote', type: 'semantic', title: 'Note' },
        { href: '#goExternalDocs' },
      ]);
      expect(parsed.transitions[0].rt).toBe('https://example.com/alps.json#Docs');

      const reconciled = reconcileAlpsDocument({
        alps: {
          title: 'External Refs',
          descriptor: [parsed.state, ...parsed.transitions],
        },
      });
      const ids = reconciled.alps.descriptor!.map(d => d.id);
      expect(ids).not.toContain('https://example.com/alps.json#Docs');
      expect(ids).not.toContain('common.json#Address');
      const orderPage = reconciled.alps.descriptor!.find(d => d.id === 'OrderPage')!;
      expect(orderPage.descriptor).toEqual(parsed.state.descriptor);
    });

    it('maps action edges to unsafe/idempotent transitions rather than safe navigation', () => {
      const extractor = new DomSkeletonExtractor();
      const home = extractor.extract(
        '<html><body><a href="/logout">Logout</a><a href="/items/5/delete" data-method="delete">Delete Item</a></body></html>',
        'https://example.com/'
      );
      const alps = buildHeuristicAlps(
        [{ url: 'https://example.com/', urlPattern: '/', depth: 0, skeleton: home }],
        [
          { fromPattern: '/', toPattern: '/logout', href: 'https://example.com/logout', linkText: 'Logout', type: 'action' },
          { fromPattern: '/', toPattern: '/items/{id}/delete', href: 'https://example.com/items/5/delete', linkText: 'Delete Item', type: 'action' },
        ],
        { startUrl: 'https://example.com/' }
      );

      const logout = alps.alps.descriptor!.find(d => d.id === 'doLogout');
      const del = alps.alps.descriptor!.find(d => d.id === 'doDeleteItem');
      expect(logout?.type).toBe('idempotent');
      expect(del?.type).toBe('idempotent');
      expect(logout?.rt).toBe('#Logout');
      expect(alps.alps.descriptor!.find(d => d.id === 'Logout')?.tag).toBe('not-crawled');
    });

    it('keeps a form whose landing is unknown on each page it is on', () => {
      const extractor = new DomSkeletonExtractor();
      const newsletter = '<form id="newsletter" method="post" action="/subscribe"><input name="email"></form>';
      const home = extractor.extract(
        `<html><body><form method="get" action="/subscribe"><input name="topic"></form>${newsletter}</body></html>`,
        'https://example.com/'
      );
      const article = extractor.extract(`<html><body>${newsletter}</body></html>`, 'https://example.com/article');
      const alps = buildHeuristicAlps(
        [
          { url: 'https://example.com/', urlPattern: '/', depth: 0, skeleton: home },
          { url: 'https://example.com/article', urlPattern: '/article', depth: 1, skeleton: article },
        ],
        [],
        { startUrl: 'https://example.com/' }
      );

      const descriptors = alps.alps.descriptor!;
      const postTargetOf = (stateId: string) => descriptors
        .find(d => d.id === stateId)!.descriptor!
        .map(ref => descriptors.find(d => `#${d.id}` === ref.href))
        .find(d => d?.type === 'unsafe')?.rt;
      expect(postTargetOf('Home')).toBe('#Home');
      expect(postTargetOf('Article')).toBe('#Article');
    });

    it('gives an action link its own transition when a form took the id with another target', () => {
      const extractor = new DomSkeletonExtractor();
      const home = extractor.extract(
        '<html><body><form id="logout" method="post" action="/session/end"><button>Logout</button></form></body></html>',
        'https://example.com/'
      );
      const account = extractor.extract('<html><body><a href="/logout">Logout</a></body></html>', 'https://example.com/account');
      const alps = buildHeuristicAlps(
        [
          { url: 'https://example.com/', urlPattern: '/', depth: 0, skeleton: home },
          { url: 'https://example.com/account', urlPattern: '/account', depth: 1, skeleton: account },
        ],
        [{ fromPattern: '/account', toPattern: '/logout', href: 'https://example.com/logout', linkText: 'Logout', type: 'action' }],
        { startUrl: 'https://example.com/' }
      );

      const descriptors = alps.alps.descriptor!;
      const rtsFrom = (stateId: string) => descriptors
        .find(d => d.id === stateId)!.descriptor!
        .map(ref => descriptors.find(d => `#${d.id}` === ref.href)?.rt)
        .filter(Boolean);
      expect(rtsFrom('Home')).toEqual(['#Home']);
      expect(rtsFrom('Account')).toEqual(['#Logout']);
    });

    it('leaves out an uncrawled target that no transition leads to', () => {
      const extractor = new DomSkeletonExtractor();
      const home = extractor.extract(
        '<html><body><a href="/items/5/delete">Delete</a><a href="/posts/7/delete">Delete</a>'
          + '<form method="post" action="/session/end"><button>Logout</button></form></body></html>',
        'https://example.com/'
      );
      const account = extractor.extract('<html><body><a href="/logout">Logout</a></body></html>', 'https://example.com/account');
      const alps = buildHeuristicAlps(
        [
          { url: 'https://example.com/', urlPattern: '/', depth: 0, skeleton: home },
          { url: 'https://example.com/account', urlPattern: '/account', depth: 1, skeleton: account },
        ],
        [
          { fromPattern: '/', toPattern: '/items/{id}/delete', href: 'https://example.com/items/5/delete', linkText: 'Delete', type: 'action' },
          { fromPattern: '/', toPattern: '/posts/{id}/delete', href: 'https://example.com/posts/7/delete', linkText: 'Delete', type: 'action' },
          { fromPattern: '/account', toPattern: '/logout', href: 'https://example.com/logout', linkText: 'Logout', type: 'action' },
        ],
        { startUrl: 'https://example.com/' }
      );

      const descriptors = alps.alps.descriptor!;
      const rts = new Set(descriptors.filter(d => d.rt).map(d => d.rt!.slice(1)));
      const notCrawled = descriptors.filter(d => d.tag === 'not-crawled').map(d => d.id);
      expect(notCrawled.length).toBeGreaterThan(0);
      expect(notCrawled.filter(id => !rts.has(id!))).toEqual([]);
    });
  });
});
