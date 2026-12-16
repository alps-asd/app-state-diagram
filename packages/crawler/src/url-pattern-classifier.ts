/**
 * URL Pattern Classifier
 *
 * Classifies URLs into route patterns (e.g. /products/{id}, /blog/{year}/{month}/{slug})
 * to avoid redundant page analysis during crawling.
 */

export interface UrlPattern {
  /** Pattern template (e.g., "/products/{id}") */
  pattern: string;
  /** Regex to match this pattern */
  regex: RegExp;
  /** Parameter names extracted from pattern (unique per pattern) */
  params: string[];
  /** Example URL that created this pattern */
  example: string;
  /** Count of URLs matching this pattern */
  count: number;
}

export interface UrlClassification {
  /** Original URL */
  url: string;
  /** Normalized pathname (without trailing slash except "/") */
  normalizedPathname: string;
  /** Matched or newly created pattern */
  pattern: UrlPattern;
  /** Extracted parameter values */
  params: Record<string, string>;
  /** True if this pattern was not previously registered */
  isNewPattern: boolean;
}

export interface UrlPatternClassifierOptions {
  /**
   * Number of distinct static sibling segments under the same parent prefix
   * (at depth >= 1) before generalizing the position to `{slug}`.
   * Default: 4. Set to Infinity to disable cardinality-based generalization.
   */
  slugThreshold?: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const YEAR_RE = /^(19|20)\d{2}$/;
const MONTH_RE = /^(0?[1-9]|1[0-2])$/;
const DAY_RE = /^(0?[1-9]|[12]\d|3[01])$/;
const NUMERIC_RE = /^\d+$/;
const HEX_ID_RE = /^[0-9a-f]{16,}$/i;
const PREFIXED_ID_RE = /^([a-zA-Z]{1,4}[_-])(\d+)$/;
const PAGE_EXT_RE = /^(.+)(\.(?:html?|php|aspx))$/i;
/** Non-ASCII text in a path (/tag/%E6%B3%95%E5%BE%8B, /bbs/%E4%B8%8D%E5%80%AB+%E6%9A%B4%E9%9C%B2) is content: a tag, a keyword, a title */
const PERCENT_ENCODED_RE = /%[0-9A-Fa-f]{2}/;

/**
 * Parent segments whose immediate child is typically an entity identifier/slug
 * (unless the child is a known sub-route action keyword).
 */
const COLLECTION_PARENTS = new Set([
  'user', 'users', 'u', 'member', 'members', 'author', 'authors', 'profile', 'profiles',
  'product', 'products', 'item', 'items', 'goods', 'book', 'books',
  'post', 'posts', 'article', 'articles', 'entry', 'entries', 'story', 'stories',
  'tag', 'tags', 'topic', 'topics', 'category', 'categories',
  'specialty', 'specialties', 'lawyer', 'lawyers', 'shop', 'shops', 'store', 'stores',
  'course', 'courses', 'project', 'projects', 'org', 'orgs', 'repo', 'repos',
]);

/**
 * Action/sub-route keywords that stay static even when appearing under a collection parent.
 */
const STATIC_ACTION_KEYWORDS = new Set([
  'api', 'v1', 'v2', 'v3', 'admin', 'search', 'login', 'logout', 'signin', 'signout',
  'signup', 'register', 'settings', 'help', 'about', 'contact', 'home', 'index',
  'list', 'detail', 'details', 'edit', 'new', 'create', 'update', 'delete', 'remove',
  'add', 'submit', 'all', 'top', 'popular', 'recent', 'latest', 'archive', 'archives',
  'feed', 'rss', 'sitemap', 'export', 'import', 'download', 'upload', 'callback',
  'cart', 'checkout', 'order', 'orders', 'account', 'dashboard', 'billing', 'payment',
  'payments', 'shipping', 'wishlist', 'favorites', 'bookmarks', 'pricing', 'features',
  'plans', 'faq', 'support', 'privacy', 'terms', 'legal', 'status', 'docs', 'guide',
  'blog', 'news', 'profile', 'profiles', 'preferences',
]);

const YEAR_PARENTS = new Set(['archive', 'archives', 'year', 'blog', 'news', 'posts', 'articles']);

interface SegmentToken {
  template: string;
  regexPart: string;
  paramName?: string;
}

const REPEATED_SLASHES_RE = /\/{2,}/g;
const DIRECTORY_INDEX_RE = /\/index\.html?$/i;

/**
 * Normalize a pathname for pattern matching: collapses repeated slashes, drops a trailing
 * directory index (`/docs/index.html` is `/docs`) and trailing slashes (except "/").
 */
export function normalizePathname(pathname: string): string {
  const collapsed = pathname.replace(REPEATED_SLASHES_RE, '/').replace(DIRECTORY_INDEX_RE, '/');
  if (collapsed.length > 1 && collapsed.endsWith('/')) {
    return collapsed.slice(0, -1);
  }
  return collapsed || '/';
}

/**
 * Normalize a URL string for deduplication and fetching (strips hash, collapses repeated slashes).
 * Trailing slashes are kept so a page is fetched as the site links it, without a redirect.
 */
export function normalizeCrawlUrl(url: string): string {
  const urlObj = new URL(url);
  urlObj.hash = '';
  urlObj.pathname = urlObj.pathname.replace(REPEATED_SLASHES_RE, '/');
  return urlObj.href;
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function uniqueParamName(base: string, used: Set<string>): string {
  if (!used.has(base)) {
    used.add(base);
    return base;
  }
  let suffix = 2;
  while (used.has(`${base}${suffix}`)) {
    suffix++;
  }
  const candidate = `${base}${suffix}`;
  used.add(candidate);
  return candidate;
}

export class UrlPatternClassifier {
  private patterns: Map<string, UrlPattern> = new Map();
  private siblingsByPrefix: Map<string, Set<string>> = new Map();
  private readonly slugThreshold: number;

  constructor(options: UrlPatternClassifierOptions = {}) {
    this.slugThreshold = options.slugThreshold ?? 4;
  }

  /**
   * Predict the pattern for a URL without mutating classifier state.
   * Useful when a caller only wants to commit the pattern after fetch/analysis succeeds.
   */
  predict(url: string): UrlClassification {
    const pathname = normalizePathname(new URL(url).pathname);

    const existing = this.findMatchingPattern(pathname);
    if (existing) {
      return {
        url,
        normalizedPathname: pathname,
        pattern: existing.pattern,
        params: existing.params,
        isNewPattern: false,
      };
    }

    const built = this.buildPattern(pathname, url, /* recordSiblings */ false);
    const alreadyRegistered = this.patterns.get(built.pattern.pattern);
    if (alreadyRegistered) {
      return {
        url,
        normalizedPathname: pathname,
        pattern: alreadyRegistered,
        params: built.params,
        isNewPattern: false,
      };
    }

    return {
      url,
      normalizedPathname: pathname,
      pattern: built.pattern,
      params: built.params,
      isNewPattern: true,
    };
  }

  /**
   * Classify a URL against known patterns and register it if new.
   */
  classify(url: string): UrlClassification {
    const pathname = normalizePathname(new URL(url).pathname);

    const existing = this.findMatchingPattern(pathname);
    if (existing) {
      existing.pattern.count++;
      return {
        url,
        normalizedPathname: pathname,
        pattern: existing.pattern,
        params: existing.params,
        isNewPattern: false,
      };
    }

    const built = this.buildPattern(pathname, url, /* recordSiblings */ true);
    const alreadyRegistered = this.patterns.get(built.pattern.pattern);
    if (alreadyRegistered) {
      alreadyRegistered.count++;
      return {
        url,
        normalizedPathname: pathname,
        pattern: alreadyRegistered,
        params: built.params,
        isNewPattern: false,
      };
    }

    this.patterns.set(built.pattern.pattern, built.pattern);
    return {
      url,
      normalizedPathname: pathname,
      pattern: built.pattern,
      params: built.params,
      isNewPattern: true,
    };
  }

  /**
   * Register the URL's path as a pattern of its own. It takes precedence over a
   * generalized pattern that also matches it (/about/{slug}), as the most specific match.
   */
  registerPath(url: string): UrlClassification {
    const pathname = normalizePathname(new URL(url).pathname);
    const pattern: UrlPattern = {
      pattern: pathname,
      regex: new RegExp(`^${escapeRegex(pathname)}/?$`),
      params: [],
      example: url,
      count: 1,
    };
    this.patterns.set(pathname, pattern);
    return { url, normalizedPathname: pathname, pattern, params: {}, isNewPattern: true };
  }

  /**
   * Match pathname against registered patterns, preferring more specific patterns
   * (more static segments) before generalized ones.
   */
  private findMatchingPattern(pathname: string): { pattern: UrlPattern; params: Record<string, string> } | null {
    let bestMatch: { pattern: UrlPattern; params: Record<string, string>; specificity: number } | null = null;

    for (const pattern of this.patterns.values()) {
      const match = pathname.match(pattern.regex);
      if (!match) {
        continue;
      }

      const segments = pattern.pattern.split('/').filter(Boolean);
      const isRootSlug = segments.length === 1 && segments[0] === '{slug}';
      const params: Record<string, string> = {};
      let collidesWithStaticKeyword = false;
      pattern.params.forEach((paramName, index) => {
        const value = match[index + 1];
        params[paramName] = value;
        if (paramName.replace(/\d+$/, '') === 'slug') {
          // Action routes are leaves (/users/new); only below a collection parent is a keyword with child
          // segments a value (/tag/plans/page/1), elsewhere (/account/new/details) it is a page of its own
          const paramIndex = segments.findIndex(segment => segment.includes(`{${paramName}}`));
          const isLeaf = paramIndex === segments.length - 1;
          const isCollectionChild = paramIndex > 0 && COLLECTION_PARENTS.has(segments[paramIndex - 1].toLowerCase());
          if ((isLeaf || !isCollectionChild) && STATIC_ACTION_KEYWORDS.has(value.toLowerCase())) {
            collidesWithStaticKeyword = true;
          } else if (isRootSlug && !this.isRootDynamicSlug(value)) {
            collidesWithStaticKeyword = true;
          }
        }
      });

      if (collidesWithStaticKeyword) {
        continue;
      }

      const staticCount = segments.filter(s => !s.includes('{')).length;
      const specificity = staticCount * 10 - pattern.params.length;

      if (!bestMatch || specificity > bestMatch.specificity) {
        bestMatch = { pattern, params, specificity };
      }
    }

    return bestMatch ? { pattern: bestMatch.pattern, params: bestMatch.params } : null;
  }

  private buildPattern(
    pathname: string,
    exampleUrl: string,
    recordSiblings: boolean
  ): { pattern: UrlPattern; params: Record<string, string> } {
    const segments = pathname.split('/').filter(Boolean);
    const tokens: SegmentToken[] = [];
    const usedParams = new Set<string>();
    const params: Record<string, string> = {};
    let prevParamKind: string | null = null;

    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i];
      const prevSegment = i > 0 ? segments[i - 1] : null;
      const nextSegment = i + 1 < segments.length ? segments[i + 1] : null;
      const prefixKey = '/' + tokens.map(t => t.template).join('/');

      const token = this.classifySegment(
        segment,
        i,
        prevSegment,
        nextSegment,
        prevParamKind,
        prefixKey,
        usedParams,
        recordSiblings
      );

      tokens.push(token);
      if (token.paramName) {
        const extracted = this.extractSegmentValue(segment, token);
        params[token.paramName] = extracted;
        prevParamKind = token.paramName.replace(/\d+$/, '');
      } else {
        prevParamKind = null;
      }
    }

    const patternStr = '/' + tokens.map(t => t.template).join('/');
    const regexStr = tokens.length === 0
      ? '^/?$'
      : '^/' + tokens.map(t => t.regexPart).join('/') + '/?$';

    return {
      pattern: {
        pattern: patternStr,
        regex: new RegExp(regexStr),
        params: tokens.filter((t): t is SegmentToken & { paramName: string } => Boolean(t.paramName)).map(t => t.paramName),
        example: exampleUrl,
        count: 1,
      },
      params,
    };
  }

  private isRootDynamicSlug(segment: string): boolean {
    const hasMultiHyphen = (segment.match(/-/g) || []).length >= 2;
    const hasMixedAlnumWithSep = /[a-zA-Z]/.test(segment) && /\d/.test(segment) && /[-_]/.test(segment);
    return /^[a-zA-Z0-9_-]+$/.test(segment) && (hasMultiHyphen || hasMixedAlnumWithSep);
  }

  private classifySegment(
    segment: string,
    index: number,
    prevSegment: string | null,
    nextSegment: string | null,
    prevParamKind: string | null,
    prefixKey: string,
    usedParams: Set<string>,
    recordSiblings: boolean
  ): SegmentToken {
    const extMatch = segment.match(PAGE_EXT_RE);
    if (extMatch) {
      const [, stem, ext] = extMatch;
      const inner = this.classifySegmentCore(
        stem,
        index,
        prevSegment,
        nextSegment,
        prevParamKind,
        prefixKey,
        usedParams,
        recordSiblings
      );
      if (inner.paramName) {
        return {
          template: `${inner.template}${ext}`,
          regexPart: `${inner.regexPart}${escapeRegex(ext)}`,
          paramName: inner.paramName,
        };
      }
      return {
        template: segment,
        regexPart: escapeRegex(segment),
      };
    }

    return this.classifySegmentCore(
      segment,
      index,
      prevSegment,
      nextSegment,
      prevParamKind,
      prefixKey,
      usedParams,
      recordSiblings
    );
  }

  private classifySegmentCore(
    segment: string,
    index: number,
    prevSegment: string | null,
    nextSegment: string | null,
    prevParamKind: string | null,
    prefixKey: string,
    usedParams: Set<string>,
    recordSiblings: boolean
  ): SegmentToken {
    if (UUID_RE.test(segment)) {
      const paramName = uniqueParamName('uuid', usedParams);
      return {
        template: `{${paramName}}`,
        regexPart: '([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})',
        paramName,
      };
    }

    if (ISO_DATE_RE.test(segment)) {
      const paramName = uniqueParamName('date', usedParams);
      return {
        template: `{${paramName}}`,
        regexPart: '(\\d{4}-\\d{2}-\\d{2})',
        paramName,
      };
    }

    // Contextual date path segments: /blog/2024/01/15/...
    if (
      YEAR_RE.test(segment) &&
      ((nextSegment !== null && MONTH_RE.test(nextSegment)) ||
        (prevSegment !== null && YEAR_PARENTS.has(prevSegment.toLowerCase())))
    ) {
      const paramName = uniqueParamName('year', usedParams);
      return {
        template: `{${paramName}}`,
        regexPart: '((?:19|20)\\d{2})',
        paramName,
      };
    }

    if (prevParamKind === 'year' && MONTH_RE.test(segment)) {
      const paramName = uniqueParamName('month', usedParams);
      return {
        template: `{${paramName}}`,
        regexPart: '(0?[1-9]|1[0-2])',
        paramName,
      };
    }

    if (prevParamKind === 'month' && DAY_RE.test(segment)) {
      const paramName = uniqueParamName('day', usedParams);
      return {
        template: `{${paramName}}`,
        regexPart: '(0?[1-9]|[12]\\d|3[01])',
        paramName,
      };
    }

    if (NUMERIC_RE.test(segment)) {
      const paramName = uniqueParamName('id', usedParams);
      return {
        template: `{${paramName}}`,
        regexPart: '(\\d+)',
        paramName,
      };
    }

    // Hex object IDs / hashes (e.g., 24-char Mongo ObjectId or 16+ mixed hex)
    if (HEX_ID_RE.test(segment) && /[a-f]/i.test(segment) && /\d/.test(segment)) {
      const paramName = uniqueParamName('hash', usedParams);
      return {
        template: `{${paramName}}`,
        regexPart: '([0-9a-fA-F]{16,})',
        paramName,
      };
    }

    // Prefixed numeric IDs like a_13116, l_1467010, p-42
    const prefixedMatch = segment.match(PREFIXED_ID_RE);
    if (prefixedMatch) {
      const prefix = prefixedMatch[1];
      const prefixLabel = prefix.slice(0, -1).toLowerCase();
      const paramName = uniqueParamName(`${prefixLabel}_id`, usedParams);
      return {
        template: `${prefix}{${paramName}}`,
        regexPart: `${escapeRegex(prefix)}(\\d+)`,
        paramName,
      };
    }

    const lower = segment.toLowerCase();
    const isCollectionChild = index > 0 && prevSegment !== null && COLLECTION_PARENTS.has(prevSegment.toLowerCase());

    // Keywords stay static, except a collection child with child segments (/tag/plans/page/1)
    if (STATIC_ACTION_KEYWORDS.has(lower) && !(isCollectionChild && nextSegment !== null)) {
      return { template: segment, regexPart: escapeRegex(segment) };
    }

    if (index > 0 && PERCENT_ENCODED_RE.test(segment)) {
      const paramName = uniqueParamName('slug', usedParams);
      // Only encoded values: an ASCII sibling (/bbs/ranking) is classified on its own
      return {
        template: `{${paramName}}`,
        // The prefix cannot consume an escape, so the first escape ends it and matching stays linear
        regexPart: '((?:[^/%]|%(?![0-9A-Fa-f]{2}))*%[0-9A-Fa-f]{2}[^/]*)',
        paramName,
      };
    }

    // Immediate dynamic slug heuristics (only when clearly dynamic, never plain single-word root routes)
    const isDateSlug = prevParamKind === 'year' || prevParamKind === 'month' || prevParamKind === 'day' || prevParamKind === 'date';
    const hasMultiHyphen = (segment.match(/-/g) || []).length >= 2;
    const hasMixedAlnumWithSep = /[a-zA-Z]/.test(segment) && /\d/.test(segment) && (index > 0 || /[-_]/.test(segment));

    if (
      /^[a-zA-Z0-9_-]+$/.test(segment) &&
      (isDateSlug || isCollectionChild || hasMultiHyphen || hasMixedAlnumWithSep)
    ) {
      const paramName = uniqueParamName('slug', usedParams);
      return {
        template: `{${paramName}}`,
        regexPart: '([a-zA-Z0-9_-]+)',
        paramName,
      };
    }

    // Cardinality-based slug promotion for non-root segments (index >= 1)
    if (index >= 1 && /^[a-zA-Z0-9_-]+$/.test(segment)) {
      const siblings = this.siblingsByPrefix.get(prefixKey) ?? new Set<string>();
      const projectedSize = siblings.has(segment) ? siblings.size : siblings.size + 1;

      if (recordSiblings) {
        siblings.add(segment);
        this.siblingsByPrefix.set(prefixKey, siblings);
      }

      if (projectedSize >= this.slugThreshold) {
        const paramName = uniqueParamName('slug', usedParams);
        return {
          template: `{${paramName}}`,
          regexPart: '([a-zA-Z0-9_-]+)',
          paramName,
        };
      }
    }

    return {
      template: segment,
      regexPart: escapeRegex(segment),
    };
  }

  private extractSegmentValue(segment: string, token: SegmentToken): string {
    const match = segment.match(new RegExp(`^${token.regexPart}$`));
    return match && match[1] !== undefined ? match[1] : segment;
  }

  /**
   * Get all registered patterns.
   */
  getPatterns(): UrlPattern[] {
    return Array.from(this.patterns.values());
  }

  /**
   * Get pattern statistics.
   */
  getStats() {
    const patterns = this.getPatterns();
    return {
      totalPatterns: patterns.length,
      totalUrls: patterns.reduce((sum, p) => sum + p.count, 0),
      patterns: patterns.map(p => ({
        pattern: p.pattern,
        count: p.count,
        example: p.example,
      })),
    };
  }

  /**
   * Reset all registered patterns and sibling tracking state.
   */
  reset(): void {
    this.patterns.clear();
    this.siblingsByPrefix.clear();
  }
}
