import {
  UrlPatternClassifier,
  normalizePathname,
  normalizeCrawlUrl,
} from './url-pattern-classifier.js';

describe('UrlPatternClassifier', () => {
  describe('normalization helpers', () => {
    it('normalizes pathnames and removes trailing slashes and directory indexes except root', () => {
      expect(normalizePathname('/')).toBe('/');
      expect(normalizePathname('/products/')).toBe('/products');
      expect(normalizePathname('/products//123/')).toBe('/products/123');
      expect(normalizePathname('/index.html')).toBe('/');
      expect(normalizePathname('/docs/index.htm')).toBe('/docs');
    });

    it('strips URL fragments and keeps the trailing slash the site links with', () => {
      expect(normalizeCrawlUrl('https://example.com/products/123/#details')).toBe(
        'https://example.com/products/123/'
      );
      expect(normalizeCrawlUrl('https://example.com//products//123#details')).toBe(
        'https://example.com/products/123'
      );
      expect(normalizeCrawlUrl('https://example.com/#top')).toBe('https://example.com/');
    });

    it('classifies a directory index as its directory', () => {
      const classifier = new UrlPatternClassifier();
      classifier.classify('https://example.com/');

      expect(classifier.predict('https://example.com/index.html').isNewPattern).toBe(false);
    });
  });

  describe('static route preservation (no over-aggressive {slug})', () => {
    it('keeps distinct top-level static routes separate', () => {
      const classifier = new UrlPatternClassifier();
      const routes = [
        'https://example.com/',
        'https://example.com/cart',
        'https://example.com/checkout',
        'https://example.com/orders',
        'https://example.com/pricing',
        'https://example.com/privacy',
        'https://example.com/lawyers',
      ];

      const results = routes.map(u => classifier.classify(u));
      expect(results.every(r => r.isNewPattern)).toBe(true);
      expect(results.map(r => r.pattern.pattern)).toEqual([
        '/',
        '/cart',
        '/checkout',
        '/orders',
        '/pricing',
        '/privacy',
        '/lawyers',
      ]);
    });

    it('keeps an action keyword apart from a {slug} that is not a collection child', () => {
      const classifier = new UrlPatternClassifier();

      expect(classifier.classify('https://example.com/account/%E3%81%82/details').pattern.pattern).toBe('/account/{slug}/details');

      const newAccount = classifier.classify('https://example.com/account/new/details');
      expect(newAccount.pattern.pattern).toBe('/account/new/details');
      expect(newAccount.isNewPattern).toBe(true);
    });

    it('keeps static action keywords distinct even after a collection {slug} is registered', () => {
      const classifier = new UrlPatternClassifier();

      const alice = classifier.classify('https://example.com/users/alice');
      expect(alice.pattern.pattern).toBe('/users/{slug}');
      expect(alice.isNewPattern).toBe(true);

      const bob = classifier.classify('https://example.com/users/bob');
      expect(bob.pattern.pattern).toBe('/users/{slug}');
      expect(bob.isNewPattern).toBe(false);
      expect(bob.params).toEqual({ slug: 'bob' });

      const newUser = classifier.classify('https://example.com/users/new');
      expect(newUser.pattern.pattern).toBe('/users/new');
      expect(newUser.isNewPattern).toBe(true);

      const searchUsers = classifier.classify('https://example.com/users/search');
      expect(searchUsers.pattern.pattern).toBe('/users/search');
      expect(searchUsers.isNewPattern).toBe(true);
    });

    it.each([
      ['after', ['https://example.com/tag/love/page/1', 'https://example.com/tag/plans/page/1']],
      ['before', ['https://example.com/tag/plans/page/1', 'https://example.com/tag/love/page/1']],
    ])('treats a keyword with child segments as a collection value %s other values', (_, urls) => {
      const classifier = new UrlPatternClassifier();
      const [first, second] = urls.map(url => classifier.classify(url));

      expect(first.pattern.pattern).toBe('/tag/{slug}/page/{id}');
      expect(second.pattern.pattern).toBe('/tag/{slug}/page/{id}');
      expect(second.isNewPattern).toBe(false);
    });
  });

  describe('dynamic segment detection', () => {
    it('classifies numeric IDs and matches trailing slash variants without overwriting', () => {
      const classifier = new UrlPatternClassifier();

      const first = classifier.classify('https://example.com/products/123');
      expect(first.pattern.pattern).toBe('/products/{id}');
      expect(first.isNewPattern).toBe(true);
      expect(first.params).toEqual({ id: '123' });

      const second = classifier.classify('https://example.com/products/456/');
      expect(second.pattern.pattern).toBe('/products/{id}');
      expect(second.isNewPattern).toBe(false);
      expect(second.params).toEqual({ id: '456' });
      expect(classifier.getStats().totalPatterns).toBe(1);
      expect(classifier.getStats().totalUrls).toBe(2);
    });

    it('detects contextual year/month/day without treating /products/2024 as a year', () => {
      const classifier = new UrlPatternClassifier();

      const post1 = classifier.classify('https://example.com/blog/2024/01/post1');
      expect(post1.pattern.pattern).toBe('/blog/{year}/{month}/{slug}');
      expect(post1.params).toEqual({ year: '2024', month: '01', slug: 'post1' });

      const post2 = classifier.classify('https://example.com/blog/2024/02/post2');
      expect(post2.isNewPattern).toBe(false);
      expect(post2.params).toEqual({ year: '2024', month: '02', slug: 'post2' });

      const daily = classifier.classify('https://example.com/news/2024/01/15/breaking-story-now');
      expect(daily.pattern.pattern).toBe('/news/{year}/{month}/{day}/{slug}');
      expect(daily.params).toEqual({
        year: '2024',
        month: '01',
        day: '15',
        slug: 'breaking-story-now',
      });

      const product = classifier.classify('https://example.com/products/2024');
      expect(product.pattern.pattern).toBe('/products/{id}');
    });

    it('detects UUIDs, ISO dates, and prefixed IDs', () => {
      const classifier = new UrlPatternClassifier();

      const uuid = classifier.classify(
        'https://example.com/orders/550e8400-e29b-41d4-a716-446655440000'
      );
      expect(uuid.pattern.pattern).toBe('/orders/{uuid}');

      const date = classifier.classify('https://example.com/schedule/2026-05-01');
      expect(date.pattern.pattern).toBe('/schedule/{date}');

      const lawyer1 = classifier.classify('https://example.com/tokyo/a_13116/l_1467010/');
      expect(lawyer1.pattern.pattern).toBe('/tokyo/a_{a_id}/l_{l_id}');
      expect(lawyer1.params).toEqual({ a_id: '13116', l_id: '1467010' });

      const lawyer2 = classifier.classify('https://example.com/tokyo/a_13101/l_999999/');
      expect(lawyer2.isNewPattern).toBe(false);
      expect(lawyer2.params).toEqual({ a_id: '13101', l_id: '999999' });
    });

    it('assigns unique parameter names when multiple numeric IDs appear in one path', () => {
      const classifier = new UrlPatternClassifier();

      const first = classifier.classify('https://example.com/area/13/13116/');
      expect(first.pattern.pattern).toBe('/area/{id}/{id2}');
      expect(first.params).toEqual({ id: '13', id2: '13116' });

      const second = classifier.classify('https://example.com/area/27/27100');
      expect(second.isNewPattern).toBe(false);
      expect(second.params).toEqual({ id: '27', id2: '27100' });
    });

    it('promotes non-root sibling segments to {slug} once slugThreshold is reached', () => {
      const classifier = new UrlPatternClassifier({ slugThreshold: 3 });

      expect(classifier.classify('https://example.com/regions/tokyo').pattern.pattern).toBe('/regions/tokyo');
      expect(classifier.classify('https://example.com/regions/osaka').pattern.pattern).toBe('/regions/osaka');
      expect(classifier.classify('https://example.com/regions/kyoto').pattern.pattern).toBe('/regions/{slug}');

      const fukuoka = classifier.classify('https://example.com/regions/fukuoka');
      expect(fukuoka.pattern.pattern).toBe('/regions/{slug}');
      expect(fukuoka.isNewPattern).toBe(false);
    });

    it('generalizes percent-encoded text below the root to {slug}', () => {
      const classifier = new UrlPatternClassifier();

      const first = classifier.classify('https://example.com/c_3/bbs/%E5%A9%9A%E6%B4%BB+%E6%97%A2%E5%A9%9A%E8%80%85/');
      expect(first.pattern.pattern).toBe('/c_{c_id}/bbs/{slug}');

      const second = classifier.classify('https://example.com/c_8/bbs/%E6%95%91%E6%80%A5%E8%BB%8A/');
      expect(second.isNewPattern).toBe(false);
      expect(second.params).toEqual({ c_id: '8', slug: '%E6%95%91%E6%80%A5%E8%BB%8A' });

      expect(classifier.classify('https://example.com/%E4%BC%9A%E7%A4%BE').pattern.pattern).toBe('/%E4%BC%9A%E7%A4%BE');
    });

    it('does not take an ASCII sibling into a percent-encoded {slug}', () => {
      const classifier = new UrlPatternClassifier();
      classifier.classify('https://example.com/bbs/%E7%9B%B8%E7%B6%9A');
      classifier.classify('https://example.com/bbs/%E9%9B%A2%E5%A9%9A');

      const ranking = classifier.predict('https://example.com/bbs/ranking');
      expect(ranking.isNewPattern).toBe(true);
      expect(ranking.pattern.pattern).toBe('/bbs/ranking');
    });

    it('keeps /shop/cart and /shop/checkout separate and generalizes .html dynamic segments', () => {
      const classifier = new UrlPatternClassifier();

      expect(classifier.classify('https://example.com/shop/cart').pattern.pattern).toBe('/shop/cart');
      expect(classifier.classify('https://example.com/shop/checkout').pattern.pattern).toBe('/shop/checkout');

      const article1 = classifier.classify('https://example.com/articles/123.html');
      expect(article1.pattern.pattern).toBe('/articles/{id}.html');
      expect(article1.params).toEqual({ id: '123' });

      const article2 = classifier.classify('https://example.com/articles/456.html');
      expect(article2.isNewPattern).toBe(false);
      expect(article2.params).toEqual({ id: '456' });
    });

    it('keeps static root routes separate even after a root dynamic slug registers', () => {
      const classifier = new UrlPatternClassifier();

      expect(classifier.classify('https://example.com/how-to-use-alps').pattern.pattern).toBe('/{slug}');
      const about = classifier.classify('https://example.com/company');
      expect(about.pattern.pattern).toBe('/company');
      expect(about.isNewPattern).toBe(true);
    });
  });

  describe('predict() non-mutating behavior', () => {
    it('does not register patterns until classify() is called', () => {
      const classifier = new UrlPatternClassifier();

      const p1 = classifier.predict('https://example.com/products/100');
      expect(p1.isNewPattern).toBe(true);
      expect(classifier.getPatterns()).toHaveLength(0);

      const p2 = classifier.predict('https://example.com/products/200');
      expect(p2.isNewPattern).toBe(true);

      classifier.classify('https://example.com/products/100');
      expect(classifier.predict('https://example.com/products/200').isNewPattern).toBe(false);
    });
  });
});
