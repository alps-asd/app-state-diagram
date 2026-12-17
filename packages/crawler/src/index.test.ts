import { createServer, Server } from 'node:http';
import { AddressInfo } from 'node:net';
import {
  AlpsCrawler,
  DomSkeletonExtractor,
  FetchedPage,
  compileExcludePattern,
  decodeHtmlBuffer,
  defaultFetchHtml,
  isPrivateIpAddress,
} from './index.js';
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

function siteFetcher(site: Record<string, string | FetchedPage>) {
  const fetched: string[] = [];
  const fetchHtml = async (url: string): Promise<string | FetchedPage> => {
    fetched.push(url);
    if (!(url in site)) {
      throw new Error(`404 Not Found: ${url}`);
    }
    return site[url];
  };
  return { fetchHtml, fetched };
}

function docText(descriptor: { doc?: string | { value: string } }): string | undefined {
  return typeof descriptor.doc === 'object' ? descriptor.doc.value : descriptor.doc;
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

    // Trailing slash directory prefix, path strings that look like /regex/flags, regex specials, and stateful g-flag
    const adminDir = compileExcludePattern('/admin/');
    expect(adminDir.test('https://example.com/admin/users')).toBe(true);
    expect(adminDir.test('https://example.com/administrator')).toBe(false);

    const localePath = compileExcludePattern('/en/us');
    expect(localePath.test('https://example.com/en/us/docs')).toBe(true);
    expect(localePath.test('https://example.com/en/uk/docs')).toBe(false);

    const plusPath = compileExcludePattern('/c++');
    expect(plusPath.test('https://example.com/c++/guide')).toBe(true);

    const yummyPath = compileExcludePattern('/blog/yummy');
    expect(yummyPath.test('https://example.com/blog/yummy')).toBe(true);

    const globalRe = compileExcludePattern(/\/secret/g);
    expect(globalRe.test('https://example.com/secret')).toBe(true);
    expect(globalRe.test('https://example.com/secret')).toBe(true);
  });
});

describe('AlpsCrawler', () => {
  // robots.txt is fetched with the built-in fetch even with a custom fetchHtml; these sites have none
  let robotsFetch: jest.SpiedFunction<typeof fetch>;
  beforeEach(() => {
    robotsFetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 404 }));
  });
  afterEach(() => {
    robotsFetch.mockRestore();
  });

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

  it('fetches a second page of a {slug} pattern and analyzes it apart when its layout differs', async () => {
    const page = (body: string) => `<html><body><header class="site"><nav><a href="/">Home</a></nav></header>${body}</body></html>`;
    const article = (title: string) => page(`<main class="article"><h1>${title}</h1><div class="body"><p>${title}</p></div></main>`);
    const { fetchHtml, fetched } = siteFetcher({
      'https://example.com/': page(`<main class="list">
        <a href="/about/%E4%BC%9A%E7%A4%BE">会社</a><a href="/about/%E6%B2%BF%E9%9D%A9">沿革</a><a href="/about/%E6%8E%A1%E7%94%A8">採用</a>
        <a href="/tag/%E6%B3%95%E5%BE%8B">法律</a><a href="/tag/%E7%A8%8E">税</a><a href="/tag/%E5%8A%B4%E5%83%8D">労働</a></main>`),
      'https://example.com/about/%E4%BC%9A%E7%A4%BE': article('会社'),
      'https://example.com/about/%E6%B2%BF%E9%9D%A9': page('<main class="timeline"><table class="history"><tr><td>1999</td></tr></table></main>'),
      'https://example.com/about/%E6%8E%A1%E7%94%A8': page('<main class="jobs"><form action="/apply" method="post"><input name="email"></form></main>'),
      'https://example.com/tag/%E6%B3%95%E5%BE%8B': article('法律'),
      'https://example.com/tag/%E7%A8%8E': article('税'),
      'https://example.com/tag/%E5%8A%B4%E5%83%8D': article('労働'),
    });

    const discovery = await new AlpsCrawler().discover({ startUrl: 'https://example.com/', fetchHtml });

    expect(discovery.pages.map(p => p.urlPattern)).toEqual([
      '/',
      '/about/{slug}',
      '/about/%E6%B2%BF%E9%9D%A9',
      '/about/%E6%8E%A1%E7%94%A8',
      '/tag/{slug}',
    ]);
    // The second tag page confirms /tag/{slug}; the third is not fetched
    expect(fetched).toContain('https://example.com/tag/%E7%A8%8E');
    expect(fetched).not.toContain('https://example.com/tag/%E5%8A%B4%E5%83%8D');
    expect(discovery.stats.fetchedPages).toBe(6);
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

  it('resumes a real handover at the depth where the previous session stopped', async () => {
    const site = {
      'https://example.com/': '<a href="/guide">Guide</a>',
      'https://example.com/guide': '<a href="/guide/install">Install</a>',
      'https://example.com/guide/install': '<a href="/guide/install/linux">Linux</a>',
      'https://example.com/guide/install/linux': '',
    };
    const crawler = new AlpsCrawler();

    const first = await crawler.discover({
      startUrl: 'https://example.com/',
      maxDepth: 2,
      maxPages: 2,
      fetchHtml: siteFetcher(site).fetchHtml,
    });
    expect(first.frontierQueue).toEqual([{ url: 'https://example.com/guide/install', depth: 2 }]);

    const { fetchHtml, fetched } = siteFetcher(site);
    await crawler.discover({
      startUrl: 'https://example.com/',
      maxDepth: 2,
      fetchHtml,
      resumeState: { visitedUrls: first.visitedUrls, frontierQueue: first.frontierQueue },
    });
    expect(fetched).toEqual(['https://example.com/guide/install']);
  });

  it('follows a redirect of the start URL to its canonical host and crawls from there', async () => {
    const { fetchHtml } = siteFetcher({
      'https://example.com/': {
        url: 'https://www.example.com/',
        html: '<a href="https://www.example.com/about">About</a><a href="/contact">Contact</a>',
      },
      'https://www.example.com/about': '<a href="/">Home</a>',
      'https://www.example.com/contact': '',
    });

    const discovery = await new AlpsCrawler().discover({ startUrl: 'https://example.com/', fetchHtml });

    expect(discovery.failedUrls).toEqual([]);
    expect(discovery.pages.map(p => p.url)).toEqual([
      'https://www.example.com/',
      'https://www.example.com/about',
      'https://www.example.com/contact',
    ]);
    expect(discovery.edges.map(e => `${e.fromPattern} -> ${e.toPattern}`)).toEqual([
      '/ -> /about',
      '/ -> /contact',
      '/about -> /',
    ]);
  });

  it('records a redirected page under its final URL and does not analyze a redirect that leaves the site', async () => {
    const { fetchHtml } = siteFetcher({
      'https://example.com/': '<a href="/old">Old</a><a href="/sso">Sign in</a><a href="/top">Top</a>',
      'https://example.com/old': { url: 'https://example.com/new', html: '<h1>New</h1>' },
      'https://example.com/sso': { url: 'https://idp.example.net/login', html: '<form action="/session" method="post"></form>' },
      'https://example.com/top': { url: 'https://example.com/', html: '' },
    });

    const discovery = await new AlpsCrawler().discover({ startUrl: 'https://example.com/', fetchHtml });

    expect(discovery.pages.map(p => p.url)).toEqual(['https://example.com/', 'https://example.com/new']);
    expect(discovery.failedUrls).toEqual([
      {
        url: 'https://example.com/sso',
        stage: 'fetch',
        error: 'Redirected outside the crawl scope: https://idp.example.net/login',
      },
    ]);
    expect(discovery.edges.map(e => `${e.fromPattern} -> ${e.toPattern}`)).toEqual([
      '/ -> /new',
      '/ -> /sso',
      '/ -> /',
    ]);
  });

  it('stays on HTTPS when links or a custom fetcher point to HTTP on the same host', async () => {
    const { fetchHtml, fetched } = siteFetcher({
      'https://example.com/': '<a href="http://example.com/docs/">Docs</a><a href="/author/ada">Ada</a><a href="/loop/">Loop</a>',
      'https://example.com/docs/': '<h1>Docs</h1>',
      'https://example.com/author/ada': { url: 'http://example.com/author/ada/', html: '' },
      'https://example.com/author/ada/': '<h1>Ada</h1>',
      'https://example.com/loop/': { url: 'http://example.com/loop/', html: '' },
    });

    const discovery = await new AlpsCrawler().discover({ startUrl: 'https://example.com/', fetchHtml });

    expect(fetched).toEqual([
      'https://example.com/',
      'https://example.com/docs/',
      'https://example.com/author/ada',
      'https://example.com/author/ada/',
      'https://example.com/loop/',
    ]);
    expect(discovery.pages.map(p => p.url)).toEqual([
      'https://example.com/',
      'https://example.com/docs/',
      'https://example.com/author/ada/',
    ]);
    expect(discovery.failedUrls).toEqual([
      { url: 'https://example.com/loop/', stage: 'fetch', error: 'Redirected from HTTPS to HTTP: http://example.com/loop/' },
    ]);
  });

  it('does not rewrite an HTTP link with an explicit port, and stops re-fetching at maxPages', async () => {
    const { fetchHtml, fetched } = siteFetcher({
      'https://example.com/': '<a href="http://example.com:8080/app">App</a><a href="/a">A</a><a href="/b">B</a>',
      'https://example.com/a': { url: 'http://example.com/a/', html: '' },
      'https://example.com/a/': '<h1>A</h1>',
      'https://example.com/b': '<h1>B</h1>',
    });

    const crawler = new AlpsCrawler();
    const discovery = await crawler.discover({ startUrl: 'https://example.com/', maxPages: 2, fetchHtml });

    expect(fetched).toEqual(['https://example.com/', 'https://example.com/a']);
    expect(discovery.stats.fetchedPages).toBe(2);
    expect(discovery.failedUrls).toEqual([]);

    // The URL waiting for its HTTPS retry is left for the resumed crawl
    fetched.length = 0;
    const resumed = await crawler.discover({
      startUrl: 'https://example.com/',
      fetchHtml,
      resumeState: {
        visitedUrls: discovery.visitedUrls,
        frontierQueue: discovery.frontierQueue,
        scopeHost: discovery.scopeHost,
      },
    });
    expect(fetched[0]).toBe('https://example.com/a/');
    expect(fetched).not.toContain('https://example.com/a');
    expect(resumed.pages.map(p => p.url)).toContain('https://example.com/a/');
  });

  it('leaves the HTTPS retry of a URL that failed before for the resumed crawl', async () => {
    const pages: Record<string, FetchedPage> = {
      'https://example.com/': { url: 'https://example.com/', html: '<a href="/a">A</a><a href="/old">Old</a>' },
      'https://example.com/old': { url: 'http://example.com/a', html: '' },
    };
    let failA = true;
    const fetched: string[] = [];
    const fetchHtml = async (url: string): Promise<FetchedPage> => {
      fetched.push(url);
      if (url === 'https://example.com/a') {
        if (failA) {
          throw new Error('HTTP 503');
        }
        return { url, html: '<h1>A</h1>' };
      }
      const page = pages[url];
      if (!page) {
        throw new Error(`HTTP 404: ${url}`);
      }
      return page;
    };

    const crawler = new AlpsCrawler();
    const discovery = await crawler.discover({ startUrl: 'https://example.com/', maxPages: 2, fetchHtml });
    expect(discovery.failedUrls.map(f => f.url)).toEqual(['https://example.com/a']);

    failA = false;
    fetched.length = 0;
    const resumed = await crawler.discover({
      startUrl: 'https://example.com/',
      fetchHtml,
      resumeState: { visitedUrls: discovery.visitedUrls, frontierQueue: discovery.frontierQueue, scopeHost: discovery.scopeHost },
    });
    expect(fetched).toEqual(['https://example.com/a']);
    expect(resumed.pages.map(p => p.url)).toEqual(['https://example.com/a']);
  });

  it('does not fetch again a page that an HTTP redirect points back to', async () => {
    const { fetchHtml, fetched } = siteFetcher({
      'https://example.com/': '<a href="/b/">B</a><a href="/c">C</a>',
      'https://example.com/b/': '<h1>B</h1>',
      'https://example.com/c': { url: 'http://example.com/b/', html: '' },
    });

    const discovery = await new AlpsCrawler().discover({ startUrl: 'https://example.com/', fetchHtml });

    expect(fetched).toEqual(['https://example.com/', 'https://example.com/b/', 'https://example.com/c']);
    expect(discovery.failedUrls).toEqual([]);
    expect(discovery.edges.map(e => `${e.fromPattern} -> ${e.toPattern}`)).toEqual(['/ -> /b', '/ -> /b']);
  });

  it('points an edge at the redirect target of a link written with http', async () => {
    const { fetchHtml } = siteFetcher({
      'https://example.com/': '<a href="http://example.com/old">Old</a>',
      'https://example.com/old': { url: 'https://example.com/new', html: '<h1>New</h1>' },
    });

    const discovery = await new AlpsCrawler().discover({ startUrl: 'https://example.com/', fetchHtml });

    expect(discovery.edges.map(e => `${e.fromPattern} -> ${e.toPattern}`)).toEqual(['/ -> /new']);
  });

  it('keeps every link text of navigation links to one pattern', async () => {
    const { fetchHtml } = siteFetcher({
      'https://example.com/': ['love', 'life', 'humor', 'love']
        .map(t => `<a href="/tag/${t}">${t}</a>`)
        .join(''),
      'https://example.com/tag/love': '<h1>love</h1>',
      'https://example.com/tag/life': '<h1>life</h1>',
      'https://example.com/tag/humor': '<h1>humor</h1>',
    });

    const discovery = await new AlpsCrawler().discover({ startUrl: 'https://example.com/', fetchHtml });

    expect(discovery.edges.map(e => e.linkText)).toEqual(['love', 'life', 'humor']);
  });

  it('does not confirm a {slug} pattern with the first page under another query', async () => {
    const page = (body: string) => `<html><body><header class="site"><nav><a href="/">Home</a></nav></header>${body}</body></html>`;
    const article = page('<main class="article"><h1>会社</h1><div class="body"><p>x</p></div></main>');
    const { fetchHtml, fetched } = siteFetcher({
      'https://example.com/': page(`<main class="list">
        <a href="/about/%E4%BC%9A%E7%A4%BE">会社</a><a href="/about/%E4%BC%9A%E7%A4%BE?ref=nav">会社</a>
        <a href="/about/%e4%bc%9a%e7%a4%be/index.html">会社</a><a href="/about/%E6%B2%BF%E9%9D%A9">沿革</a></main>`),
      'https://example.com/about/%E4%BC%9A%E7%A4%BE': article,
      'https://example.com/about/%E4%BC%9A%E7%A4%BE?ref=nav': article,
      'https://example.com/about/%E6%B2%BF%E9%9D%A9': page('<main class="jobs"><form action="/apply" method="post"><input name="email"></form></main>'),
    });

    const discovery = await new AlpsCrawler().discover({ startUrl: 'https://example.com/', fetchHtml });

    expect(fetched).toEqual([
      'https://example.com/',
      'https://example.com/about/%E4%BC%9A%E7%A4%BE',
      'https://example.com/about/%E6%B2%BF%E9%9D%A9',
    ]);
    expect(discovery.pages.map(p => p.urlPattern)).toEqual(['/', '/about/{slug}', '/about/%E6%B2%BF%E9%9D%A9']);
  });

  it('confirms a {slug} pattern when classes differ only per item or state', async () => {
    const page = (post: number, active: number) => `<html><body><nav><ul>${[0, 1, 2]
      .map(i => `<li class="menu-item menu-item-${i}${i === active ? ' active' : ''}"><a href="/">m</a></li>`)
      .join('')}</ul></nav><article class="post post-${post}"><h1>t</h1><div class="entry-content"><p>x</p></div></article></body></html>`;
    const { fetchHtml, fetched } = siteFetcher({
      'https://example.com/': '<a href="/blog/%E4%B8%80">1</a><a href="/blog/%E4%BA%8C">2</a><a href="/blog/%E4%B8%89">3</a>',
      'https://example.com/blog/%E4%B8%80': page(12, 0),
      'https://example.com/blog/%E4%BA%8C': page(34, 1),
    });

    const discovery = await new AlpsCrawler().discover({ startUrl: 'https://example.com/', fetchHtml });

    expect(discovery.pages.map(p => p.urlPattern)).toEqual(['/', '/blog/{slug}']);
    expect(fetched).not.toContain('https://example.com/blog/%E4%B8%89');
  });

  it('stops comparing a {slug} pattern after three pages with layouts of their own', async () => {
    const values = ['%E4%B8%80', '%E4%BA%8C', '%E4%B8%89', '%E5%9B%9B', '%E4%BA%94', '%E5%85%AD'];
    const site: Record<string, string> = {
      'https://example.com/': values.map(v => `<a href="/about/${v}">${v}</a>`).join(''),
    };
    values.forEach((v, i) => {
      site[`https://example.com/about/${v}`] = `<main class="layout-${'abcdef'[i]}"><section class="s${'abcdef'[i]}"><p>x</p></section></main>`;
    });
    const { fetchHtml, fetched } = siteFetcher(site);

    const discovery = await new AlpsCrawler().discover({ startUrl: 'https://example.com/', fetchHtml });

    expect(discovery.pages.map(p => p.urlPattern)).toEqual([
      '/',
      '/about/{slug}',
      '/about/%E4%BA%8C',
      '/about/%E4%B8%89',
      '/about/%E5%9B%9B',
    ]);
    expect(fetched).toHaveLength(5);
  });

  it('confirms a {slug} pattern when a page repeats the layout of a page analyzed apart', async () => {
    const values = ['%E4%B8%80', '%E4%BA%8C', '%E4%B8%89', '%E5%9B%9B'];
    const outlier = '<main class="outlier"><table class="t"><tr><td>x</td></tr></table></main>';
    const post = (n: number) => `<main class="post"><h1>t</h1><div class="body"><a href="/x/${n}">x</a></div></main>`;
    const { fetchHtml, fetched } = siteFetcher({
      'https://example.com/': values.map(v => `<a href="/blog/${v}">${v}</a>`).join(''),
      [`https://example.com/blog/${values[0]}`]: outlier,
      [`https://example.com/blog/${values[1]}`]: post(1),
      [`https://example.com/blog/${values[2]}`]: post(2),
      [`https://example.com/blog/${values[3]}`]: post(3),
    });

    const discovery = await new AlpsCrawler().discover({ startUrl: 'https://example.com/', maxDepth: 1, fetchHtml });

    expect(discovery.pages.map(p => p.urlPattern)).toEqual(['/', '/blog/{slug}', `/blog/${values[1]}`]);
    expect(fetched).not.toContain(`https://example.com/blog/${values[3]}`);
    // The third page's links belong to the page whose layout it repeats, not to the outlier
    expect(discovery.edges.filter(e => e.fromPattern === '/blog/{slug}')).toEqual([]);
    // and so do the links to it
    expect(discovery.edges.find(e => e.href === `https://example.com/blog/${values[2]}`)?.toPattern).toBe(`/blog/${values[1]}`);
  });

  it('points a form of a page analyzed apart from its {slug} pattern at that page', async () => {
    const page = (body: string) => `<html><body><header class="site"><nav><a href="/">Home</a></nav></header>${body}</body></html>`;
    const { fetchHtml } = siteFetcher({
      'https://example.com/': page(`<main class="list">
        <a href="/about/%E4%BC%9A%E7%A4%BE">会社</a><a href="/about/%E6%B2%BF%E9%9D%A9">沿革</a></main>`),
      'https://example.com/about/%E4%BC%9A%E7%A4%BE': page('<main class="article"><h1>会社</h1><div class="body"><p>x</p></div></main>'),
      'https://example.com/about/%E6%B2%BF%E9%9D%A9': page(
        '<main class="jobs"><form action="/about/%E6%B2%BF%E9%9D%A9" method="post"><input name="email"></form></main>'
      ),
    });

    const result = await new AlpsCrawler().crawl({ startUrl: 'https://example.com/', fetchHtml });

    const unsafe = result.alps.alps.descriptor?.find(d => d.type === 'unsafe');
    expect(unsafe?.rt).toBe('#AboutE6B2BFE99DA9');
  });

  it('analyzes a redirect response whose target failed when it was fetched directly', async () => {
    const fetchHtml = async (url: string): Promise<string | FetchedPage> => {
      switch (url) {
        case 'https://example.com/':
          return '<a href="/new">New</a><a href="/old">Old</a>';
        case 'https://example.com/old':
          return { url: 'https://example.com/new', html: '<a href="/more">More</a>' };
        case 'https://example.com/more':
          return '';
        default:
          throw new Error('HTTP 503');
      }
    };

    const discovery = await new AlpsCrawler().discover({ startUrl: 'https://example.com/', fetchHtml });

    expect(discovery.pages.map(p => p.url)).toEqual([
      'https://example.com/',
      'https://example.com/new',
      'https://example.com/more',
    ]);
  });

  it('points edges at the pattern a link belongs to once the crawl is over', async () => {
    const site: Record<string, string> = {
      'https://example.com/': ['a', 'b', 'c', 'd', 'e', 'f'].map(n => `<a href="/docs/${n}">${n}</a>`).join(''),
    };
    for (const name of ['a', 'b', 'c', 'd', 'e', 'f']) {
      site[`https://example.com/docs/${name}`] = '<a href="/">Home</a>';
    }

    const result = await new AlpsCrawler().crawl({
      startUrl: 'https://example.com/',
      fetchHtml: siteFetcher(site).fetchHtml,
    });

    const pagePatterns = result.discovery.pages.map(p => p.urlPattern);
    expect(pagePatterns).toContain('/docs/{slug}');
    expect(result.discovery.edges.filter(e => !pagePatterns.includes(e.toPattern))).toEqual([]);
    expect((result.alps.alps.descriptor ?? []).filter(d => docText(d) === 'Referenced target state (not crawled)')).toEqual([]);
    expect(generateDot(result.alps)).toContain('Home -> DocDetail');
  });

  it('fetches links as the site writes them and does not fetch a directory index of an analyzed page', async () => {
    const { fetchHtml, fetched } = siteFetcher({
      'https://example.com/': '<a href="/index.html">Home</a><a href="/tag/love/">love</a>',
      'https://example.com/tag/love/': '<a href="/">Home</a>',
    });

    const discovery = await new AlpsCrawler().discover({ startUrl: 'https://example.com/', fetchHtml });

    expect(fetched).toEqual(['https://example.com/', 'https://example.com/tag/love/']);
    expect(discovery.failedUrls).toEqual([]);
  });

  it('keeps crawling when one page cannot be analyzed', async () => {
    const { fetchHtml } = createMockFetch();
    const extract = DomSkeletonExtractor.prototype.extract;
    const spy = jest.spyOn(DomSkeletonExtractor.prototype, 'extract').mockImplementation(function (
      this: DomSkeletonExtractor,
      html: string,
      baseUrl: string
    ) {
      if (baseUrl.endsWith('/cart')) {
        throw new Error('unparsable page');
      }
      return extract.call(this, html, baseUrl);
    });

    try {
      const discovery = await new AlpsCrawler().discover({
        startUrl: 'https://shop.example.com/',
        maxDepth: 1,
        excludePatterns: ['/admin/*'],
        fetchHtml,
      });

      expect(discovery.failedUrls).toEqual([
        { url: 'https://shop.example.com/cart', stage: 'extract', error: 'unparsable page' },
      ]);
      expect(discovery.pages.map(p => p.urlPattern)).toEqual(['/', '/products', '/checkout']);
    } finally {
      spy.mockRestore();
    }
  });

  it('analyzes a page with thousands of unclosed elements', async () => {
    const { fetchHtml } = siteFetcher({
      'https://example.com/': `<ul>${'<li><a href="/items">Items</a>'.repeat(6000)}</ul>`,
      'https://example.com/items': '',
    });

    const discovery = await new AlpsCrawler().discover({ startUrl: 'https://example.com/', fetchHtml });

    expect(discovery.failedUrls).toEqual([]);
    expect(discovery.pages.map(p => p.urlPattern)).toEqual(['/', '/items']);
  });

  it('separates forms that post to the same action under different names', async () => {
    const { fetchHtml } = siteFetcher({
      'https://example.com/account': `
        <form id="update-profile" method="post" action="/account"><input name="nickname"><button>Save</button></form>
        <form id="delete-account" method="post" action="/account"><input name="reason"><button>Delete</button></form>
        <form id="contact" method="post" action="http://["><button>Send</button></form>`,
    });

    const { alps } = await new AlpsCrawler().crawl({ startUrl: 'https://example.com/account', fetchHtml });

    const transitions = Object.fromEntries(
      (alps.alps.descriptor ?? [])
        .filter(d => d.type !== 'semantic')
        .map(d => [d.id, (d.descriptor ?? []).map(f => f.href)])
    );
    expect(transitions).toEqual({
      doUpdateProfile: ['#nickname'],
      doDeleteAccount: ['#reason'],
      // An action that is not a URL still leaves the form its id
      doContact: [],
    });
  });

  it('keeps every distinct form as its own transition', async () => {
    const { fetchHtml } = siteFetcher({
      'https://example.com/': `<a href="/about">About</a>
        <form action="/search" method="get"><input name="q"><button>Search</button></form>
        <form action="/contact" method="post"><input name="message"><button>送信</button></form>
        <form action="/newsletter/join" method="post"><input name="email"><button>登録する</button></form>
        <form action="/files/export" method="post"><button>Download</button></form>`,
      'https://example.com/about': `<a href="/">Home</a>
        <form action="/search" method="get"><input name="q"><input name="lang"><button>Search</button></form>
        <form action="/feedback" method="post"><button>Submit</button></form>
        <form action="/survey" method="post"><button>Submit</button></form>`,
    });

    const { alps } = await new AlpsCrawler().crawl({ startUrl: 'https://example.com/', fetchHtml });

    expect(new AlpsValidator().validate(alps).errors).toEqual([]);
    const transitions = Object.fromEntries(
      (alps.alps.descriptor ?? [])
        .filter(d => d.type !== 'semantic')
        .map(d => [d.id, `${docText(d)} -> ${d.rt} ${(d.descriptor ?? []).map(f => f.href).join(' ')}`.trim()])
    );
    expect(transitions).toEqual({
      goAbout: 'Navigate to About (/about). Link text: "About" -> #About',
      goHome: 'Navigate to Home (/). Link text: "Home" -> #Home',
      // A GET form goes to its action page even when that page was not crawled, with the fields of every page
      goSearch: 'GET https://example.com/search. Submit button: "Search" -> #Search #q #lang',
      // Labels without ASCII words are named after the action path
      doContact: 'POST https://example.com/contact. Submit button: "送信" -> #Home #message',
      doNewsletterJoin: 'POST https://example.com/newsletter/join. Submit button: "登録する" -> #Home #email',
      doDownload: 'POST https://example.com/files/export. Submit button: "Download" -> #Home',
      doSubmit: 'POST https://example.com/feedback. Submit button: "Submit" -> #About',
      doSubmit2: 'POST https://example.com/survey. Submit button: "Submit" -> #About',
    });
  });
  it('restores the redirected crawl host when resuming via resumeState.scopeHost', async () => {
    const pages: Record<string, FetchedPage> = {
      'https://example.com/': {
        url: 'https://www.example.com/',
        html: '<a href="https://www.example.com/products">Products</a><a href="https://www.example.com/cart">Cart</a>',
      },
      'https://www.example.com/products': {
        url: 'https://www.example.com/products',
        html: '<h1>Products</h1>',
      },
      'https://www.example.com/cart': {
        url: 'https://www.example.com/cart',
        html: '<h1>Cart</h1>',
      },
    };
    const fetchHtml = async (url: string) => {
      const page = pages[url];
      if (!page) {
        throw new Error(`404: ${url}`);
      }
      return page;
    };

    const crawler = new AlpsCrawler();
    const first = await crawler.discover({
      startUrl: 'https://example.com/',
      maxDepth: 2,
      maxPages: 1,
      fetchHtml,
    });
    expect(first.scopeHost).toBe('www.example.com');
    expect(first.frontierQueue.map(e => e.url)).toEqual([
      'https://www.example.com/products',
      'https://www.example.com/cart',
    ]);

    const resumed = await crawler.discover({
      startUrl: 'https://example.com/',
      maxDepth: 2,
      fetchHtml,
      resumeState: {
        visitedUrls: first.visitedUrls,
        frontierQueue: first.frontierQueue,
        scopeHost: first.scopeHost,
      },
    });
    expect(resumed.pages.map(p => p.url)).toEqual([
      'https://www.example.com/products',
      'https://www.example.com/cart',
    ]);
  });

  it('does not auto-GET action links such as /logout or data-method="delete"', async () => {
    const fetched: string[] = [];
    const fetchHtml = async (url: string) => {
      fetched.push(url);
      if (url.endsWith('/products')) {
        return '<html><body><h1>Products</h1></body></html>';
      }
      return `
        <html><body>
          <a href="/products">Products</a>
          <a href="/logout">Logout</a>
          <a href="/items/5/delete" data-method="delete">Delete</a>
        </body></html>
      `;
    };

    const discovery = await new AlpsCrawler().discover({
      startUrl: 'https://shop.example.com/',
      maxDepth: 2,
      fetchHtml,
    });

    expect(fetched).toContain('https://shop.example.com/products');
    expect(fetched).not.toContain('https://shop.example.com/logout');
    expect(fetched).not.toContain('https://shop.example.com/items/5/delete');
    expect(discovery.edges.filter(e => e.type === 'action')).toHaveLength(2);
  });
});

describe('defaultFetchHtml', () => {
  let server: Server;
  let origin: string;

  beforeAll(async () => {
    server = createServer((req, res) => {
      switch (req.url) {
        case '/':
          res.writeHead(302, { Location: '/home' }).end();
          return;
        case '/home':
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end('<a href="/about">About</a>');
          return;
        case '/about':
          res.writeHead(200, { 'Content-Type': 'text/html' }).end('<h1>About</h1>');
          return;
        case '/sjis':
          // Shift_JIS bytes for "<title>テスト</title>" (テ=83 65, ス=83 58, ト=83 67)
          res.writeHead(200, { 'Content-Type': 'text/html; charset=shift_jis' }).end(
            Buffer.concat([
              Buffer.from('<title>', 'ascii'),
              Buffer.from([0x83, 0x65, 0x83, 0x58, 0x83, 0x67]),
              Buffer.from('</title>', 'ascii'),
            ])
          );
          return;
        case '/huge':
          res.writeHead(200, { 'Content-Type': 'text/html' });
          for (let i = 0; i < 6; i++) {
            res.write('x'.repeat(1024 * 1024));
          }
          res.end();
          return;
        case '/image':
          res.writeHead(200, { 'Content-Type': 'image/png' }).end('PNG');
          return;
        case '/empty':
          res.writeHead(204).end();
          return;
        default:
          res.writeHead(404).end();
      }
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  });

  it('blocks private network addresses by default (SSRF protection)', async () => {
    await expect(defaultFetchHtml(`${origin}/`)).rejects.toThrow(/Blocked private network/);
    expect(isPrivateIpAddress('127.0.0.1')).toBe(true);
    expect(isPrivateIpAddress('169.254.169.254')).toBe(true);
    expect(isPrivateIpAddress('::1')).toBe(true);
    expect(isPrivateIpAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isPrivateIpAddress('93.184.216.34')).toBe(false);
  });

  it('returns the HTML with the URL it was served from after redirects and decodes Shift_JIS', async () => {
    await expect(defaultFetchHtml(`${origin}/`, 15000, { allowPrivateNetwork: true })).resolves.toEqual({
      html: '<a href="/about">About</a>',
      url: `${origin}/home`,
    });
    await expect(defaultFetchHtml(`${origin}/empty`, 15000, { allowPrivateNetwork: true })).resolves.toEqual({
      html: '',
      url: `${origin}/empty`,
    });
    await expect(defaultFetchHtml(`${origin}/sjis`, 15000, { allowPrivateNetwork: true })).resolves.toEqual({
      html: '<title>テスト</title>',
      url: `${origin}/sjis`,
    });

    // Meta charset sniffing without Content-Type charset header
    const sjisWithMeta = Buffer.concat([
      Buffer.from('<meta charset="shift_jis"><title>', 'ascii'),
      Buffer.from([0x83, 0x65, 0x83, 0x58, 0x83, 0x67]),
      Buffer.from('</title>', 'ascii'),
    ]);
    expect(decodeHtmlBuffer(sjisWithMeta)).toContain('<title>テスト</title>');
  });

  it('rejects error statuses, non-HTML content and bodies over 5 MB', async () => {
    await expect(defaultFetchHtml(`${origin}/missing`, 15000, { allowPrivateNetwork: true })).rejects.toThrow('HTTP 404');
    await expect(defaultFetchHtml(`${origin}/image`, 15000, { allowPrivateNetwork: true })).rejects.toThrow(
      'Unsupported Content-Type: image/png'
    );
    await expect(defaultFetchHtml(`${origin}/huge`, 15000, { allowPrivateNetwork: true })).rejects.toThrow(
      'Response body exceeds 5242880 bytes'
    );
  });

  it('keeps HTTPS when a redirect on the same host points to HTTP and rejects other downgrades', async () => {
    const redirect = (location: string) => new Response(null, { status: 308, headers: { Location: location } });
    const fetchSpy = jest.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(redirect('http://example.com/tag/love/'))
      .mockResolvedValueOnce(new Response('<h1>love</h1>', { headers: { 'Content-Type': 'text/html' } }))
      .mockResolvedValueOnce(redirect('http://cdn.example.com/tag/love/'))
      .mockResolvedValueOnce(redirect('http://example.com/tag/love/'));
    try {
      await expect(defaultFetchHtml('https://example.com/tag/love', 15000, { allowPrivateNetwork: true })).resolves.toEqual({
        html: '<h1>love</h1>',
        url: 'https://example.com/tag/love/',
      });
      expect(fetchSpy.mock.calls[1][0]).toBe('https://example.com/tag/love/');
      await expect(
        defaultFetchHtml('https://example.com/tag/love', 15000, { allowPrivateNetwork: true })
      ).rejects.toThrow('Redirect downgrades HTTPS to HTTP: http://cdn.example.com/tag/love/');
      await expect(
        defaultFetchHtml('https://example.com/tag/love/', 15000, { allowPrivateNetwork: true })
      ).rejects.toThrow('Redirect downgrades HTTPS to HTTP: http://example.com/tag/love/');
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('is what AlpsCrawler uses when no fetchHtml is given', async () => {
    const discovery = await new AlpsCrawler().discover({
      startUrl: `${origin}/`,
      delayMs: 1,
      allowPrivateNetwork: true,
    });

    expect(discovery.pages.map(p => p.url)).toEqual([`${origin}/home`, `${origin}/about`]);
    expect(discovery.edges.map(e => `${e.fromPattern} -> ${e.toPattern}`)).toEqual(['/home -> /about']);
  });
});

describe('robots.txt', () => {
  let server: Server;
  let origin: string;
  let robots: { status: number; body: string };
  let requests: Array<{ path: string; userAgent: string; at: number }>;

  beforeAll(async () => {
    server = createServer((req, res) => {
      requests.push({ path: req.url ?? '', userAgent: req.headers['user-agent'] ?? '', at: Date.now() });
      if (req.url === '/robots.txt') {
        res.writeHead(robots.status, { 'Content-Type': 'text/plain' }).end(robots.body);
        return;
      }
      if (req.url === '/old') {
        res.writeHead(302, { Location: '/private/secret' }).end();
        return;
      }
      const html = req.url === '/'
        ? '<a href="/a">A</a><a href="/private/b">B</a><a href="/c">C</a>'
        : `<h1>${req.url}</h1>`;
      res.writeHead(200, { 'Content-Type': 'text/html' }).end(html);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>(resolve => server.close(() => resolve()));
  });

  beforeEach(() => {
    requests = [];
  });

  const crawl = (options: Partial<Parameters<AlpsCrawler['discover']>[0]> = {}) =>
    new AlpsCrawler().discover({ startUrl: `${origin}/`, allowPrivateNetwork: true, ...options });
  const pagePaths = () => requests.map(r => r.path).filter(path => path !== '/robots.txt');

  it('skips disallowed pages, waits the Crawl-delay and sends its own User-Agent', async () => {
    robots = { status: 200, body: 'User-agent: *\nDisallow: /private/\nCrawl-delay: 0.05\n' };

    const discovery = await crawl();

    expect(pagePaths()).toEqual(['/', '/a', '/c']);
    expect(discovery.failedUrls).toEqual([
      { url: `${origin}/private/b`, stage: 'fetch', error: 'Disallowed by robots.txt' },
    ]);
    const pageRequests = requests.filter(r => r.path !== '/robots.txt');
    for (let i = 1; i < pageRequests.length; i++) {
      expect(pageRequests[i].at - pageRequests[i - 1].at).toBeGreaterThanOrEqual(45);
    }
    expect(new Set(requests.map(r => r.userAgent))).toEqual(
      new Set(['alps-asd-crawler/0.1.0 (+https://github.com/alps-asd/app-state-diagram)'])
    );
  });

  it('obeys the group of the userAgent given', async () => {
    robots = { status: 200, body: 'User-agent: *\nDisallow: /a\n\nUser-agent: Claude-User\nDisallow: /c\n' };

    await crawl({ userAgent: 'Claude-User' });

    expect(pagePaths()).toEqual(['/', '/a', '/private/b']);
    expect(requests.every(r => r.userAgent === 'Claude-User')).toBe(true);
  });

  it('obeys robots.txt with a custom fetchHtml too, fetching robots.txt itself without it', async () => {
    robots = { status: 200, body: 'User-agent: *\nDisallow: /a\n' };
    const fetched: string[] = [];

    await crawl({
      fetchHtml: async url => {
        fetched.push(new URL(url).pathname);
        return new URL(url).pathname === '/' ? '<a href="/a">A</a><a href="/c">C</a>' : '<h1>page</h1>';
      },
    });

    expect(fetched).toEqual(['/', '/c']);
    expect(requests.map(r => r.path)).toEqual(['/robots.txt']);
  });

  it('crawls everything when robots.txt is missing, and stops when it is unreachable', async () => {
    robots = { status: 404, body: '' };
    expect((await crawl()).pages).toHaveLength(4);

    robots = { status: 503, body: '' };
    requests = [];
    await expect(crawl()).rejects.toThrow(`robots.txt of ${origin} is unreachable: HTTP 503`);
    expect(pagePaths()).toEqual([]);
  });

  it('stops instead of waiting a Crawl-delay longer than the time left, keeping the URL for a resumed crawl', async () => {
    robots = { status: 200, body: 'User-agent: *\nCrawl-delay: 3600\n' };
    const startedAt = Date.now();

    const discovery = await crawl({ maxDurationMs: 2000 });

    expect(Date.now() - startedAt).toBeLessThan(1500);
    expect(pagePaths()).toEqual(['/']);
    expect(discovery.frontierQueue.map(entry => new URL(entry.url).pathname)).toEqual(['/a', '/private/b', '/c']);
  });

  it('waits the Crawl-delay after a failed request too', async () => {
    robots = { status: 200, body: 'User-agent: *\nCrawl-delay: 0.1\n' };
    const attempts: Array<{ path: string; at: number }> = [];

    await crawl({
      resumeState: {
        visitedUrls: [`${origin}/`],
        frontierQueue: [{ url: `${origin}/x`, depth: 1 }, { url: `${origin}/a`, depth: 1 }],
        scopeHost: '127.0.0.1',
      },
      fetchHtml: async url => {
        attempts.push({ path: new URL(url).pathname, at: Date.now() });
        if (url.endsWith('/x')) {
          throw new Error('HTTP 500');
        }
        return '<h1>page</h1>';
      },
    });

    expect(attempts.map(a => a.path)).toEqual(['/x', '/a']);
    expect(attempts[1].at - attempts[0].at).toBeGreaterThanOrEqual(90);
  });

  it('checks the HTTPS URL of a redirect to HTTP against the robots.txt of its own origin', async () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch').mockImplementation(async input =>
      String(input) === 'https://example.test/robots.txt'
        ? new Response('User-agent: *\nDisallow: /secret/\n', { status: 200 })
        : new Response(null, { status: 404 })
    );
    const fetched: string[] = [];
    try {
      const discovery = await new AlpsCrawler().discover({
        startUrl: 'https://example.test:8443/',
        allowPrivateNetwork: true,
        fetchHtml: async url => {
          fetched.push(url);
          return url.endsWith('/a')
            ? { html: '<h1>moved</h1>', url: 'http://example.test/secret/x' }
            : { html: '<a href="/a">A</a>', url };
        },
      });

      expect(fetched).toEqual(['https://example.test:8443/', 'https://example.test:8443/a']);
      expect(discovery.failedUrls.map(f => f.error)).toEqual([
        'Redirected to HTTP, and robots.txt disallows the HTTPS URL: https://example.test/secret/x',
      ]);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('checks the URL a response came from before normalizing it', async () => {
    robots = { status: 200, body: 'User-agent: *\nDisallow: //private/\n' };

    const discovery = await crawl({
      startUrl: `${origin}/old`,
      fetchHtml: async () => ({ html: '<h1>secret</h1>', url: `${origin}//private/secret` }),
    });

    expect(discovery.pages).toEqual([]);
    expect(discovery.failedUrls.map(f => f.error)).toEqual([
      `Redirected to a page robots.txt disallows: ${origin}//private/secret`,
    ]);
  });

  it('checks the URL a response is recorded under after normalizing it', async () => {
    robots = { status: 200, body: 'User-agent: *\nDisallow: /private/\n' };

    const discovery = await crawl({
      startUrl: `${origin}/old`,
      fetchHtml: async () => ({ html: '<h1>secret</h1>', url: `${origin}//private/secret` }),
    });

    expect(discovery.pages).toEqual([]);
    expect(discovery.failedUrls.map(f => f.error)).toEqual([
      `Redirected to a page robots.txt disallows: ${origin}/private/secret`,
    ]);
  });

  it('still fetches an allowed page after a response from its raw form was refused', async () => {
    robots = { status: 200, body: 'User-agent: *\nDisallow: //private/\n' };
    const fetched: string[] = [];

    await crawl({
      resumeState: {
        visitedUrls: [`${origin}/`],
        frontierQueue: [{ url: `${origin}/old`, depth: 1 }, { url: `${origin}/private/secret`, depth: 1 }],
        scopeHost: '127.0.0.1',
      },
      fetchHtml: async url => {
        fetched.push(new URL(url).pathname);
        return url.endsWith('/old') ? { html: '<h1>moved</h1>', url: `${origin}//private/secret` } : '<h1>secret</h1>';
      },
    });

    expect(fetched).toEqual(['/old', '/private/secret']);
  });

  it('resumes without checking startUrl again', async () => {
    robots = { status: 200, body: 'User-agent: *\nDisallow: /$\n' };

    const discovery = await crawl({
      resumeState: { visitedUrls: [`${origin}/`], frontierQueue: [{ url: `${origin}/a`, depth: 1 }], scopeHost: '127.0.0.1' },
    });

    expect(discovery.pages.map(p => p.urlPattern)).toEqual(['/a']);
  });

  it('drops a response redirected to a page that robots.txt disallows', async () => {
    robots = { status: 200, body: 'User-agent: *\nDisallow: /private/\n' };

    const discovery = await crawl({ startUrl: `${origin}/old` });

    expect(discovery.pages).toEqual([]);
    expect(discovery.failedUrls).toEqual([
      { url: `${origin}/old`, stage: 'fetch', error: `Redirected to a page robots.txt disallows: ${origin}/private/secret` },
    ]);
  });

  it('says how to crawl a private host with a custom fetchHtml', async () => {
    robots = { status: 404, body: '' };

    await expect(
      new AlpsCrawler().discover({ startUrl: `${origin}/`, fetchHtml: async () => '<h1>page</h1>' })
    ).rejects.toThrow('pass allowPrivateNetwork: true for a private host, or respectRobotsTxt: false');
  });

  it('refuses a start URL that robots.txt disallows unless told to ignore robots.txt', async () => {
    robots = { status: 200, body: 'User-agent: *\nDisallow: /\n' };
    await expect(crawl()).rejects.toThrow(`robots.txt disallows ${origin}/`);

    requests = [];
    expect((await crawl({ respectRobotsTxt: false })).pages).toHaveLength(4);
    expect(requests.map(r => r.path)).not.toContain('/robots.txt');
  });
});
