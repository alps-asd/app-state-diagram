import { AlpsCrawler, compileExcludePattern } from './index.js';
import { AlpsValidator } from '@alps-asd/app-state-diagram/validator/index.js';
import { generateDot } from '@alps-asd/app-state-diagram/generator/dot-generator.js';

const MOCK_SITE: Record<string, string> = {
  'https://shop.example.com/': `
    <html><head><title>Shop Home</title></head><body>
      <nav>
        <a href="/products">Products</a>
        <a href="/cart">Cart</a>
        <a href="/checkout">Checkout</a>
        <a href="/admin/dashboard">Admin</a>
        <a href="/catalog.pdf">Catalog PDF</a>
      </nav>
    </body></html>
  `,
  'https://shop.example.com/products': `
    <html><head><title>Product List</title></head><body>
      <a href="/">Home</a>
      <a href="/products/101">Widget A</a>
      <a href="/products/202">Widget B</a>
    </body></html>
  `,
  'https://shop.example.com/products/101': `
    <html><head><title>Widget A</title></head><body>
      <h1>Widget A</h1>
      <form id="add-to-cart" action="/cart" method="POST">
        <input type="hidden" name="productId" value="101" required>
        <input type="number" name="quantity" value="1" required>
        <button type="submit">Add to Cart</button>
      </form>
      <a href="/products">All Products</a>
      <a href="/products/101/reviews">Reviews</a>
    </body></html>
  `,
  'https://shop.example.com/products/202': `
    <html><head><title>Widget B</title></head><body>
      <h1>Widget B</h1>
      <form id="add-to-cart" action="/cart" method="POST">
        <input type="hidden" name="productId" value="202" required>
        <input type="number" name="quantity" value="1" required>
        <button type="submit">Add to Cart</button>
      </form>
      <a href="/products">All Products</a>
    </body></html>
  `,
  'https://shop.example.com/products/101/reviews': `
    <html><head><title>Reviews</title></head><body>
      <a href="/products/101">Back to Product</a>
    </body></html>
  `,
  'https://shop.example.com/cart': `
    <html><head><title>Cart</title></head><body>
      <form action="/cart/clear" method="POST">
        <input type="hidden" name="_method" value="DELETE">
        <button type="submit">Clear Cart</button>
      </form>
      <a href="/checkout">Proceed to Checkout</a>
    </body></html>
  `,
  'https://shop.example.com/checkout': `
    <html><head><title>Checkout</title></head><body>
      <form action="/orders" method="POST">
        <input type="email" name="email" required>
        <button type="submit">Place Order</button>
      </form>
    </body></html>
  `,
};

function createMockFetch(overrides: Record<string, string | Error> = {}) {
  const fetched: string[] = [];
  const fetchHtml = async (url: string): Promise<string> => {
    fetched.push(url);
    if (url in overrides) {
      const value = overrides[url];
      if (value instanceof Error) {
        throw value;
      }
      return value;
    }
    const html = MOCK_SITE[url];
    if (!html) {
      throw new Error(`404 Not Found: ${url}`);
    }
    return html;
  };
  return { fetchHtml, fetched };
}

describe('compileExcludePattern', () => {
  it('supports glob patterns, exact path prefixes, and RegExp', () => {
    const adminGlob = compileExcludePattern('/admin/*');
    expect(adminGlob.test('https://example.com/admin/users')).toBe(true);
    expect(adminGlob.test('https://example.com/admin/a/b')).toBe(true);
    expect(adminGlob.test('https://example.com/administrator')).toBe(false);

    const loginPrefix = compileExcludePattern('/login');
    expect(loginPrefix.test('https://example.com/login')).toBe(true);
    expect(loginPrefix.test('https://example.com/login/oauth')).toBe(true);
    expect(loginPrefix.test('https://example.com/login-help')).toBe(false);

    const pdfRegex = compileExcludePattern(/\.pdf$/i);
    expect(pdfRegex.test('https://example.com/file.pdf')).toBe(true);
  });
});

describe('AlpsCrawler', () => {
  it('fetches concrete URLs (never {id}), respects true BFS maxDepth, excludes glob patterns, and deduplicates product patterns', async () => {
    const { fetchHtml, fetched } = createMockFetch();
    const crawler = new AlpsCrawler();

    // maxDepth: 2 should visit depth 0 (/), depth 1 (/products, /cart, /checkout), depth 2 (/products/101),
    // skip /products/202 (same pattern as /products/101), skip /admin/dashboard (excluded),
    // skip /catalog.pdf (static asset), and NOT visit depth 3 (/products/101/reviews)
    const discovery = await crawler.discover({
      startUrl: 'https://shop.example.com/',
      maxDepth: 2,
      excludePatterns: ['/admin/*'],
      fetchHtml,
    });

    expect(fetched.some(u => u.includes('{id}'))).toBe(false);
    expect(fetched).toContain('https://shop.example.com/');
    expect(fetched).toContain('https://shop.example.com/products');
    expect(fetched).toContain('https://shop.example.com/cart');
    expect(fetched).toContain('https://shop.example.com/checkout');
    expect(fetched).toContain('https://shop.example.com/products/101');
    expect(fetched).not.toContain('https://shop.example.com/products/202');
    expect(fetched).not.toContain('https://shop.example.com/admin/dashboard');
    expect(fetched).not.toContain('https://shop.example.com/catalog.pdf');
    expect(fetched).not.toContain('https://shop.example.com/products/101/reviews');

    expect(discovery.pages.map(p => p.urlPattern)).toEqual([
      '/',
      '/products',
      '/cart',
      '/checkout',
      '/products/{id}',
    ]);
  });

  it('retries another URL of the same pattern if the first fetch fails', async () => {
    const { fetchHtml, fetched } = createMockFetch({
      'https://shop.example.com/products/101': new Error('500 Internal Server Error'),
    });
    const crawler = new AlpsCrawler();

    const discovery = await crawler.discover({
      startUrl: 'https://shop.example.com/',
      maxDepth: 2,
      excludePatterns: ['/admin/*'],
      fetchHtml,
    });

    expect(fetched).toContain('https://shop.example.com/products/101');
    expect(fetched).toContain('https://shop.example.com/products/202');
    expect(discovery.failedUrls).toEqual([
      {
        url: 'https://shop.example.com/products/101',
        stage: 'fetch',
        error: '500 Internal Server Error',
      },
    ]);
    expect(discovery.pages.some(p => p.url === 'https://shop.example.com/products/202')).toBe(true);
  });

  it('generates a valid, connected baseline ALPS document without callAI and resets state between runs', async () => {
    const crawler = new AlpsCrawler();
    const { fetchHtml } = createMockFetch();

    const result1 = await crawler.crawl({
      startUrl: 'https://shop.example.com/',
      maxDepth: 2,
      excludePatterns: ['/admin/*'],
      fetchHtml,
    });

    const validator = new AlpsValidator();
    const validation = validator.validate(result1.alps);
    expect(validation.errors).toEqual([]);

    const dot = generateDot(result1.alps);
    expect(dot).not.toContain('UnknownState');
    expect(dot).toContain('Home -> Products');
    expect(dot).toContain('Products -> ProductDetail');

    // Second crawl on the same instance must not leak prior state
    const result2 = await crawler.crawl({
      startUrl: 'https://shop.example.com/cart',
      maxDepth: 0,
      fetchHtml,
    });
    expect(result2.stats.uniquePatterns).toBe(1);
    expect(result2.discovery.pages[0].urlPattern).toBe('/cart');
  });

  it('passes cross-page knownContext to callAI and estimates tokens from actual prompt/response size', async () => {
    const { fetchHtml } = createMockFetch();
    const crawler = new AlpsCrawler();
    const prompts: string[] = [];

    const result = await crawler.crawl({
      startUrl: 'https://shop.example.com/',
      maxDepth: 1,
      excludePatterns: ['/admin/*', '/cart', '/checkout'],
      fetchHtml,
      callAI: async prompt => {
        prompts.push(prompt);
        if (prompt.includes('"urlPattern": "/products"')) {
          return JSON.stringify({
            state: { id: 'ProductList', title: 'Products' },
            semantics: [],
            transitions: [{ id: 'goHomePage', type: 'safe', rt: '#HomePage' }],
          });
        }
        return JSON.stringify({
          state: { id: 'HomePage', title: 'Home' },
          semantics: [],
          transitions: [{ id: 'goProductList', type: 'safe', rt: '#ProductList' }],
        });
      },
    });

    expect(prompts).toHaveLength(2);
    // Second prompt should include HomePage from first page in knownContext
    expect(prompts[1]).toContain('"HomePage"');
    expect(result.stats.aiCallsMade).toBe(2);
    expect(result.stats.tokensEstimated).toBeGreaterThan(0);

    const validator = new AlpsValidator();
    expect(validator.validate(result.alps).errors).toEqual([]);
    const dot = generateDot(result.alps);
    expect(dot).not.toContain('UnknownState');
    expect(dot).toContain('HomePage -> ProductList');
    expect(dot).toContain('ProductList -> HomePage');
  });

  it('supports resuming from handover resumeState', async () => {
    const { fetchHtml, fetched } = createMockFetch();
    const crawler = new AlpsCrawler();

    const discovery = await crawler.discover({
      startUrl: 'https://shop.example.com/',
      maxDepth: 1,
      fetchHtml,
      resumeState: {
        visitedUrls: ['https://shop.example.com/'],
        frontierQueue: ['https://shop.example.com/cart'],
      },
    });

    expect(fetched).not.toContain('https://shop.example.com/');
    expect(fetched).toContain('https://shop.example.com/cart');
    expect(discovery.pages.some(p => p.urlPattern === '/cart')).toBe(true);
  });
});
