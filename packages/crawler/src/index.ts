/**
 * ALPS Crawler - Main Orchestrator
 *
 * Separates deterministic crawling & structure extraction (Phase 1: discover)
 * from ALPS synthesis (Phase 2: AI-assisted or heuristic generation + reconciliation).
 */

export {
  UrlPatternClassifier,
  normalizePathname,
  normalizeCrawlUrl,
  type UrlPattern,
  type UrlClassification,
  type UrlPatternClassifierOptions,
} from './url-pattern-classifier.js';
export {
  parseHtml,
  findElements,
  getTextContent,
  decodeHtmlEntities,
  type HtmlNode,
  type HtmlElementNode,
  type HtmlTextNode,
} from './html-parser.js';
export {
  DomSkeletonExtractor,
  type DomSkeleton,
  type DomElement,
  type FormInfo,
  type FormInputInfo,
  type LinkInfo,
  type HeadingInfo,
  type ButtonInfo,
  type StructuredDataInfo,
} from './dom-skeleton-extractor.js';
export {
  AlpsDescriptorGenerator,
  ALPS_EXTRACTION_PROMPT,
  generatePrompt,
  parseAIResponse,
  deriveStateIdFromPattern,
  buildHeuristicAlps,
  reconcileAlpsDocument,
  type PageDescriptors,
  type GenerationContext,
  type DiscoveredPageInput,
  type SiteEdgeInput,
} from './alps-descriptor-generator.js';
export { type AlpsDescriptor, type AlpsDocument, type AlpsLink } from './types.js';

import * as dns from 'node:dns/promises';
import * as net from 'node:net';
import {
  UrlPatternClassifier,
  UrlPattern,
  UrlClassification,
  normalizeCrawlUrl,
  normalizePathname,
} from './url-pattern-classifier.js';
import { DomSkeletonExtractor, DomSkeleton } from './dom-skeleton-extractor.js';
import { isSameLayout, pageLayout } from './page-layout.js';
import { RobotsRules, allowAllRobotsRules, parseRobotsTxt, robotsProductToken } from './robots-txt.js';
import {
  PageDescriptors,
  buildHeuristicAlps,
  reconcileAlpsDocument,
  generatePrompt,
  parseAIResponse,
} from './alps-descriptor-generator.js';
import { AlpsDescriptor, AlpsDocument } from './types.js';

export interface FrontierEntry {
  url: string;
  depth: number;
}

export interface ResumeState {
  visitedUrls?: string[];
  frontierQueue?: Array<string | FrontierEntry>;
  /** Effective crawl hostname to restore (preserves cross-host startUrl redirects) */
  scopeHost?: string;
}

export interface FetchedPage {
  html: string;
  /** URL the HTML was served from, after redirects */
  url: string;
}

export interface DiscoverOptions {
  /** Starting URL */
  startUrl: string;
  /** Maximum BFS crawl depth from startUrl (default: 3) */
  maxDepth?: number;
  /** Maximum number of pages to fetch (default: 50) */
  maxPages?: number;
  /** Maximum number of unique URL patterns to analyze (default: 30) */
  maxPatterns?: number;
  /** URL patterns to exclude (glob strings like '/admin/*' or RegExp) */
  excludePatterns?: Array<string | RegExp>;
  /**
   * Fetch HTML function (defaults to Node built-in fetch with timeout, Content-Type check and size limit).
   * Return a `FetchedPage` when the fetcher follows redirects, so links resolve against the final URL.
   */
  fetchHtml?: (url: string) => Promise<string | FetchedPage>;
  /** Polite delay in milliseconds between HTTP fetches; a longer robots.txt Crawl-delay wins (default: 0) */
  delayMs?: number;
  /**
   * Obey the robots.txt of the crawled host, also with a custom `fetchHtml` (default: true).
   * robots.txt itself is fetched with the built-in fetcher, without cookies.
   */
  respectRobotsTxt?: boolean;
  /**
   * User-Agent sent by the built-in fetcher; its product token (the part before `/`) picks the robots.txt group
   * (default: `alps-asd-crawler/0.1.0 (+https://github.com/alps-asd/app-state-diagram)`)
   */
  userAgent?: string;
  /** Timeout in milliseconds for defaultFetchHtml (default: 15000) */
  timeoutMs?: number;
  /** Overall crawl time budget in milliseconds (default: 60000) */
  maxDurationMs?: number;
  /** Allow fetching localhost / private IP targets in defaultFetchHtml (default: false) */
  allowPrivateNetwork?: boolean;
  /** Threshold of sibling segments before generalizing to {slug} (default: 4) */
  slugThreshold?: number;
  /** Optional handover state from a previous crawl session */
  resumeState?: ResumeState;
  /** Progress callback */
  onProgress?: (status: CrawlProgress) => void;
}

export interface CrawlOptions extends DiscoverOptions {
  /**
   * Optional AI call function.
   * When omitted, AlpsCrawler generates a valid baseline ALPS document heuristically.
   */
  callAI?: (prompt: string) => Promise<string>;
  /** Optional title for the generated ALPS document */
  title?: string;
}

export interface CrawlProgress {
  /** Current URL being processed */
  currentUrl: string;
  /** URLs discovered so far */
  discoveredUrls: number;
  /** URLs processed so far */
  processedUrls: number;
  /** Unique patterns found */
  patternsFound: number;
  /** AI calls made */
  aiCallsMade: number;
  /** Current status */
  status: 'discovering' | 'analyzing' | 'generating' | 'complete';
}

export interface DiscoveredPage {
  url: string;
  urlPattern: string;
  depth: number;
  skeleton: DomSkeleton;
}

export interface SiteEdge {
  fromPattern: string;
  toPattern: string;
  href: string;
  linkText?: string;
  type: 'navigation' | 'action';
}

export interface FailedUrl {
  url: string;
  stage: 'fetch' | 'extract' | 'ai';
  error: string;
}

export interface DiscoveryResult {
  startUrl: string;
  /** Effective crawl hostname (reflects any startUrl redirect) */
  scopeHost: string;
  pages: DiscoveredPage[];
  edges: SiteEdge[];
  patterns: UrlPattern[];
  visitedUrls: string[];
  frontierQueue: FrontierEntry[];
  failedUrls: FailedUrl[];
  stats: {
    totalUrls: number;
    fetchedPages: number;
    uniquePatterns: number;
    failedCount: number;
  };
}

export interface CrawlResult {
  /** Generated and reconciled ALPS document */
  alps: AlpsDocument;
  /** Effective crawl hostname (for handover resumeState) */
  scopeHost: string;
  /** Crawl statistics */
  stats: {
    /** URLs seen, including those skipped because their pattern was already analyzed */
    totalUrls: number;
    fetchedPages: number;
    uniquePatterns: number;
    aiCallsMade: number;
    tokensEstimated: number;
    failedCount: number;
  };
  /** URLs visited (for handover) */
  visitedUrls: string[];
  /** Remaining URLs in queue (for handover) */
  frontierQueue: FrontierEntry[];
  /** URLs that failed during fetch or AI extraction */
  failedUrls: FailedUrl[];
  /** Full Phase 1 discovery output (pages, skeletons, site edges) */
  discovery: DiscoveryResult;
}

const STATIC_ASSET_EXT_RE = /\.(?:png|jpe?g|gif|svg|webp|ico|bmp|avif|css|m?js|map|pdf|zip|tar|gz|tgz|rar|7z|mp3|mp4|webm|ogg|wav|woff2?|ttf|eot|otf|xml|json|csv|txt)$/i;
const MAX_HTML_BYTES = 5 * 1024 * 1024;
/** RFC 9309 asks crawlers to parse at least 500 KiB */
const MAX_ROBOTS_TXT_BYTES = 500 * 1024;
const MAX_REDIRECTS = 5;
const DEFAULT_USER_AGENT = 'alps-asd-crawler/0.1.0 (+https://github.com/alps-asd/app-state-diagram)';
/** Pages of one {slug} pattern analyzed apart for their layouts, before the rest count as the pattern */
const MAX_LAYOUT_SPLITS = 3;
const PERCENT_ESCAPE_RE = /%[0-9a-f]{2}/gi;

/**
 * Compile an exclude pattern (glob string, anchored regex string, or RegExp) into a stateless RegExp.
 */
export function compileExcludePattern(pattern: string | RegExp): RegExp {
  if (pattern instanceof RegExp) {
    // Strip stateful g/y flags so repeated .test() calls are independent
    const flags = pattern.flags.replace(/[gy]/g, '');
    return new RegExp(pattern.source, flags);
  }
  const trimmed = pattern.trim();

  // Support anchored regex strings (e.g. "^https://example\\.com/admin/.*$")
  if (trimmed.startsWith('^') || trimmed.endsWith('$')) {
    try {
      return new RegExp(trimmed);
    } catch {
      // Fall through to safe literal/glob escaping
    }
  }

  const hasWildcard = trimmed.includes('*') || trimmed.includes('?');
  const normalizedPath = !hasWildcard && trimmed.length > 1 && trimmed.endsWith('/')
    ? trimmed.slice(0, -1)
    : trimmed;

  // Glob conversion: escape all regex metacharacters except * and ?
  const escaped = normalizedPath
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');

  if (normalizedPath.startsWith('/')) {
    return hasWildcard
      ? new RegExp(`(?:^|://[^/]+)${escaped}(?:$|[?#])`)
      : new RegExp(`(?:^|://[^/]+)${escaped}(?:$|/|[?#])`);
  }

  return new RegExp(escaped);
}

/**
 * Return true if an IPv4 or IPv6 address belongs to a private, loopback, or link-local range.
 */
export function isPrivateIpAddress(ip: string): boolean {
  const clean = ip.replace(/^\[|\]$/g, '').toLowerCase();
  if (clean.startsWith('::ffff:')) {
    return isPrivateIpAddress(clean.slice(7));
  }
  const version = net.isIP(clean);
  if (version === 4) {
    const parts = clean.split('.').map(Number);
    const [a, b] = parts;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  if (version === 6) {
    return (
      clean === '::' ||
      clean === '::1' ||
      clean.startsWith('fc') ||
      clean.startsWith('fd') ||
      clean.startsWith('fe8') ||
      clean.startsWith('fe9') ||
      clean.startsWith('fea') ||
      clean.startsWith('feb')
    );
  }
  return false;
}

async function assertSafeFetchTarget(url: string, allowPrivateNetwork: boolean): Promise<void> {
  const parsed = new URL(url);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
  }
  if (allowPrivateNetwork) {
    return;
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    throw new Error(`Blocked private network host: ${parsed.hostname}`);
  }
  if (net.isIP(host)) {
    if (isPrivateIpAddress(host)) {
      throw new Error(`Blocked private network address: ${parsed.hostname}`);
    }
    return;
  }
  try {
    const resolved = await dns.lookup(host, { all: true });
    for (const entry of resolved) {
      if (isPrivateIpAddress(entry.address)) {
        throw new Error(`Blocked private network address: ${parsed.hostname} (${entry.address})`);
      }
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('Blocked private network')) {
      throw error;
    }
    // Let fetch report DNS/network errors consistently
  }
}

/**
 * Decode an HTML byte buffer honoring Content-Type charset and <meta charset> declarations.
 */
export function decodeHtmlBuffer(bytes: Uint8Array, contentType = ''): string {
  let charset = contentType.match(/charset\s*=\s*["']?([^"';\s]+)/i)?.[1]?.trim();

  if (!charset) {
    const headAscii = new TextDecoder('latin1').decode(bytes.subarray(0, 4096));
    charset =
      headAscii.match(/<meta[^>]+charset\s*=\s*["']?([^"';\s/>]+)/i)?.[1]?.trim() ??
      headAscii.match(/<meta[^>]+http-equiv\s*=\s*["']?content-type["']?[^>]+content\s*=\s*["'][^"']*charset\s*=\s*([^"';\s]+)/i)?.[1]?.trim();
  }

  if (charset) {
    try {
      return new TextDecoder(charset).decode(bytes);
    } catch {
      // Unsupported charset label; fall back to UTF-8
    }
  }
  return new TextDecoder('utf-8').decode(bytes);
}

interface SafeFetchOptions {
  allowPrivateNetwork: boolean;
  userAgent: string;
  accept: string;
  signal: AbortSignal;
}

/**
 * Follows redirects itself so every hop passes the SSRF check and none leaves HTTPS.
 * Resolves to the first response that is not a redirect, with the URL it came from.
 */
async function fetchFollowingSafeRedirects(
  url: string,
  options: SafeFetchOptions
): Promise<{ response: Response; url: string }> {
  let currentUrl = url;
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    await assertSafeFetchTarget(currentUrl, options.allowPrivateNetwork);
    const response = await fetch(currentUrl, {
      signal: options.signal,
      redirect: 'manual',
      headers: { 'User-Agent': options.userAgent, Accept: options.accept },
    });

    if (response.status < 300 || response.status >= 400) {
      return { response, url: response.url || currentUrl };
    }
    const location = response.headers.get('location');
    if (!location) {
      throw new Error(`HTTP ${response.status} redirect without Location header`);
    }
    if (redirects === MAX_REDIRECTS) {
      throw new Error(`Too many redirects (>${MAX_REDIRECTS})`);
    }
    await response.body?.cancel();
    const nextUrl = new URL(location, currentUrl);
    const previousUrl = new URL(currentUrl);
    if (nextUrl.protocol === 'http:' && previousUrl.protocol === 'https:') {
      // Same-host redirects keep HTTPS, as a browser with HSTS would
      const downgraded = nextUrl.href;
      nextUrl.protocol = 'https:';
      if (nextUrl.host !== previousUrl.host || nextUrl.href === previousUrl.href) {
        throw new Error(`Redirect downgrades HTTPS to HTTP: ${downgraded}`);
      }
    }
    currentUrl = nextUrl.href;
  }
  throw new Error(`Too many redirects (>${MAX_REDIRECTS})`);
}

/**
 * Default HTML fetcher using Node 20+ built-in fetch with SSRF validation on every redirect hop,
 * timeout, HTML Content-Type validation, charset decoding, and a 5 MB body limit.
 */
export async function defaultFetchHtml(
  url: string,
  timeoutMs = 15000,
  options: { allowPrivateNetwork?: boolean; userAgent?: string } = {}
): Promise<FetchedPage> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const { response, url: finalUrl } = await fetchFollowingSafeRedirects(url, {
      allowPrivateNetwork: options.allowPrivateNetwork ?? false,
      userAgent: options.userAgent ?? DEFAULT_USER_AGENT,
      accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }
    const contentType = response.headers.get('content-type') || '';
    if (contentType && !/text\/html|application\/xhtml\+xml/i.test(contentType)) {
      throw new Error(`Unsupported Content-Type: ${contentType}`);
    }
    const contentLength = Number(response.headers.get('content-length'));
    if (Number.isFinite(contentLength) && contentLength > MAX_HTML_BYTES) {
      await response.body?.cancel();
      throw new Error(`Response body exceeds ${MAX_HTML_BYTES} bytes`);
    }
    const bytes = await readBytesWithLimit(response, MAX_HTML_BYTES);
    return { html: decodeHtmlBuffer(bytes, contentType), url: finalUrl };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * robots.txt of an origin per RFC 9309: a 4xx means no rules (null); a 5xx or a network error
 * means the site is unreachable and throws, since nothing may be crawled then.
 */
async function fetchRobotsTxt(
  origin: string,
  timeoutMs: number,
  options: { allowPrivateNetwork: boolean; userAgent: string }
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const { response } = await fetchFollowingSafeRedirects(`${origin}/robots.txt`, {
      ...options,
      accept: 'text/plain,*/*;q=0.1',
      signal: controller.signal,
    });
    if (response.status >= 400 && response.status < 500) {
      await response.body?.cancel();
      return null;
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }
    const bytes = await readBytesWithLimit(response, MAX_ROBOTS_TXT_BYTES, { truncate: true });
    return new TextDecoder('utf-8').decode(bytes);
  } finally {
    clearTimeout(timer);
  }
}

async function readBytesWithLimit(
  response: Response,
  maxBytes: number,
  options: { truncate?: boolean } = {}
): Promise<Uint8Array> {
  if (!response.body) {
    return new Uint8Array(0);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel();
      if (!options.truncate) {
        throw new Error(`Response body exceeds ${maxBytes} bytes`);
      }
      chunks.push(value.subarray(0, value.byteLength - (received - maxBytes)));
      received = maxBytes;
      break;
    }
    chunks.push(value);
  }
  const combined = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return combined;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * ALPS Crawler Orchestrator.
 *
 * Phase 1 (`discover`): BFS crawl, URL pattern classification, DOM skeleton extraction,
 *   and site transition graph construction — zero AI calls required.
 * Phase 2 (`crawl`): Synthesizes a valid ALPS profile from discovery results via
 *   an optional `callAI` callback (with shared cross-page context) or deterministic heuristics.
 */
export class AlpsCrawler {
  private readonly domExtractor = new DomSkeletonExtractor();

  /**
   * Phase 1: Deterministically crawl a website and extract unique page skeletons and site edges.
   */
  async discover(options: DiscoverOptions): Promise<DiscoveryResult> {
    const {
      startUrl,
      maxDepth = 3,
      maxPages = 50,
      maxPatterns = 30,
      excludePatterns = [],
      timeoutMs = 15000,
      maxDurationMs = 60000,
      allowPrivateNetwork = false,
      delayMs = 0,
      respectRobotsTxt = true,
      userAgent = DEFAULT_USER_AGENT,
      slugThreshold,
      resumeState,
      onProgress,
    } = options;

    const fetchHtml = options.fetchHtml
      ?? ((url: string) => defaultFetchHtml(url, timeoutMs, { allowPrivateNetwork, userAgent }));
    const robotsByOrigin = new Map<string, Promise<RobotsRules>>();
    /** Rules for the URL's origin, fetched once; rejects while the origin's robots.txt is unreachable */
    const robotsFor = (pageUrl: string): Promise<RobotsRules> => {
      if (!respectRobotsTxt) {
        return Promise.resolve(allowAllRobotsRules());
      }
      const origin = new URL(pageUrl).origin;
      let rules = robotsByOrigin.get(origin);
      if (!rules) {
        rules = fetchRobotsTxt(origin, timeoutMs, { allowPrivateNetwork, userAgent }).then(
          text => (text === null ? allowAllRobotsRules() : parseRobotsTxt(text, robotsProductToken(userAgent))),
          error => {
            throw new Error(
              `robots.txt of ${origin} is unreachable: ${errorMessage(error)}. It is fetched with the built-in fetcher `
                + 'even with fetchHtml: pass allowPrivateNetwork: true for a private host, or respectRobotsTxt: false '
                + 'to crawl without robots.txt'
            );
          }
        );
        robotsByOrigin.set(origin, rules);
      }
      return rules;
    };
    const pathAndQuery = (pageUrl: string) => {
      const parsed = new URL(pageUrl);
      return parsed.pathname + parsed.search;
    };
    const compiledExcludes = excludePatterns.map(compileExcludePattern);
    const urlClassifier = new UrlPatternClassifier({ slugThreshold });

    const normalizedStart = normalizeCrawlUrl(startUrl);
    // Follows the start URL's redirect (e.g. example.com -> www.example.com) and restores it on resume
    let scopeHost = resumeState?.scopeHost || new URL(normalizedStart).hostname;
    const httpsOnly = new URL(normalizedStart).protocol === 'https:';

    const visitedUrls = new Set<string>(
      (resumeState?.visitedUrls ?? []).map(u => {
        try {
          return normalizeCrawlUrl(u);
        } catch {
          return u;
        }
      })
    );
    const queuedUrls = new Set<string>();
    const frontierQueue: FrontierEntry[] = [];

    const fetchPage = async (target: string): Promise<FetchedPage> => {
      // A failed request is still a request: the next one waits as after a success
      fetchAttempts++;
      const response = await fetchHtml(target);
      fetchedPages++;
      return typeof response === 'string' ? { html: response, url: target } : response;
    };

    /** Normalized URL when it is an in-scope, non-excluded HTML candidate; otherwise null. */
    const toCrawlTarget = (rawUrl: string): string | null => {
      let normalized: string;
      let parsed: URL;
      try {
        normalized = normalizeCrawlUrl(rawUrl);
        parsed = new URL(normalized);
      } catch {
        return null;
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return null;
      }
      if (httpsOnly && parsed.protocol === 'http:') {
        // An explicit port names another service, not the HTTPS site being crawled
        if (parsed.port !== '') {
          return null;
        }
        parsed.protocol = 'https:';
        normalized = parsed.href;
      }
      if (parsed.hostname !== scopeHost || STATIC_ASSET_EXT_RE.test(parsed.pathname)) {
        return null;
      }
      if (compiledExcludes.some(re => re.test(normalized) || re.test(parsed.pathname))) {
        return null;
      }
      return normalized;
    };

    const enqueue = (rawUrl: string, depth: number) => {
      const target = toCrawlTarget(rawUrl);
      if (!target || visitedUrls.has(target) || queuedUrls.has(target)) {
        return;
      }
      queuedUrls.add(target);
      frontierQueue.push({ url: target, depth });
    };

    if (resumeState?.frontierQueue && resumeState.frontierQueue.length > 0) {
      for (const entry of resumeState.frontierQueue) {
        if (typeof entry === 'string') {
          enqueue(entry, 0);
        } else {
          enqueue(entry.url, entry.depth);
        }
      }
    } else {
      enqueue(normalizedStart, 0);
    }

    const crawlStartTime = Date.now();
    // A resumed crawl does not request startUrl again; its frontier URLs are checked one by one
    const resuming = (resumeState?.frontierQueue?.length ?? 0) > 0;
    if (!resuming && !(await robotsFor(normalizedStart)).isAllowed(pathAndQuery(normalizedStart))) {
      throw new Error(`robots.txt disallows ${normalizedStart}`);
    }

    const pages: DiscoveredPage[] = [];
    const pageLinks: Array<Omit<SiteEdge, 'toPattern'>> = [];
    const redirects = new Map<string, string>();
    const failedUrls: FailedUrl[] = [];
    let fetchedPages = 0;
    let fetchAttempts = 0;
    const outlastsBudget = (waitMs: number) => Date.now() - crawlStartTime + waitMs >= maxDurationMs;
    /**
     * Layout of the first page of each {slug} pattern, until a second page confirms the pattern.
     * A {slug} is a guess from the URL alone: /about/%E4%BC%9A%E7%A4%BE and /about/%E6%B2%BF%E9%9D%A9
     * may be two pages, not two values of one page.
     */
    const layoutToConfirm = new Map<
      string,
      { layouts: Array<{ layout: Set<string>; pattern: string }>; paths: Set<string>; splits: number }
    >();
    /** A page whose layout repeats a page analyzed apart from its {slug} pattern: links to it lead there */
    const patternOfAnalyzedUrl = new Map<string, string>();
    const pathOf = (pageUrl: string) =>
      normalizePathname(new URL(pageUrl).pathname).replace(PERCENT_ESCAPE_RE, escape => escape.toUpperCase());
    const isHttp = (pageUrl: string) => URL.canParse(pageUrl) && new URL(pageUrl).protocol === 'http:';
    // A page already compared for its {slug} pattern (the same path under another query) is not fetched again
    const needsFetch = (pageUrl: string, prediction: UrlClassification) =>
      prediction.isNewPattern || layoutToConfirm.get(prediction.pattern.pattern)?.paths.has(pathOf(pageUrl)) === false;

    const followLinks = (skeleton: DomSkeleton, fromPattern: string, depth: number) => {
      for (const link of skeleton.links) {
        if (link.type === 'external') {
          continue;
        }
        pageLinks.push({ fromPattern, href: link.url, linkText: link.text, type: link.type });
        // Do not auto-GET action links (e.g. /logout, /items/5/delete, data-method="delete")
        if (link.type !== 'action' && depth + 1 <= maxDepth) {
          enqueue(link.url, depth + 1);
        }
      }
    };

    while (
      frontierQueue.length > 0 &&
      fetchedPages < maxPages &&
      pages.length < maxPatterns &&
      Date.now() - crawlStartTime < maxDurationMs
    ) {
      const entry = frontierQueue.shift()!;
      const { url, depth } = entry;

      if (visitedUrls.has(url) || depth > maxDepth) {
        continue;
      }

      onProgress?.({
        currentUrl: url,
        discoveredUrls: visitedUrls.size + frontierQueue.length + 1,
        processedUrls: visitedUrls.size,
        patternsFound: pages.length,
        aiCallsMade: 0,
        status: 'discovering',
      });

      visitedUrls.add(url);

      // Predict without mutating so a failed fetch never blocks other URLs of the same pattern
      const prediction = urlClassifier.predict(url);
      if (!needsFetch(url, prediction)) {
        // Count the URL against the already-registered pattern and skip redundant fetch
        urlClassifier.classify(url);
        continue;
      }

      onProgress?.({
        currentUrl: url,
        discoveredUrls: visitedUrls.size + frontierQueue.length,
        processedUrls: visitedUrls.size,
        patternsFound: pages.length,
        aiCallsMade: 0,
        status: 'analyzing',
      });

      let robots: RobotsRules;
      try {
        robots = await robotsFor(url);
      } catch (error) {
        failedUrls.push({ url, stage: 'fetch', error: errorMessage(error) });
        continue;
      }
      if (!robots.isAllowed(pathAndQuery(url))) {
        failedUrls.push({ url, stage: 'fetch', error: 'Disallowed by robots.txt' });
        continue;
      }
      const waitMs = Math.max(delayMs, robots.crawlDelayMs ?? 0);
      const pendingWaitMs = fetchAttempts > 0 ? waitMs : 0;
      if (outlastsBudget(pendingWaitMs)) {
        // The delay, or the robots.txt fetch before it, used the time left: the URL is left for a resumed crawl
        visitedUrls.delete(url);
        frontierQueue.unshift(entry);
        break;
      }
      if (pendingWaitMs > 0) {
        await sleep(pendingWaitMs);
      }

      let fetched: FetchedPage;
      try {
        fetched = await fetchPage(url);
        // A browser follows a redirect to HTTP; fetch the HTTPS URL it points at, as the default fetcher does
        if (httpsOnly && isHttp(fetched.url)) {
          const upgraded = toCrawlTarget(fetched.url);
          if (upgraded === null || upgraded === url) {
            throw new Error(`Redirected from HTTPS to HTTP: ${fetched.url}`);
          }
          if (!needsFetch(upgraded, urlClassifier.predict(upgraded))) {
            // Its pattern is analyzed already: record the response as a redirect to the HTTPS URL
            fetched = { ...fetched, url: upgraded };
          } else {
            // The HTTPS URL may be on another origin (the default port) with rules of its own
            const upgradedRobots = await robotsFor(upgraded);
            const upgradeWaitMs = Math.max(delayMs, upgradedRobots.crawlDelayMs ?? 0);
            if (fetchedPages >= maxPages || outlastsBudget(upgradeWaitMs)) {
              // The HTTPS URL is left for a resumed crawl, which skips visited URLs (a failed fetch is one)
              redirects.set(url, upgraded);
              visitedUrls.delete(upgraded);
              frontierQueue.unshift({ url: upgraded, depth });
              break;
            }
            if (!upgradedRobots.isAllowed(pathAndQuery(upgraded))) {
              throw new Error(`Redirected to HTTP, and robots.txt disallows the HTTPS URL: ${upgraded}`);
            }
            if (upgradeWaitMs > 0) {
              await sleep(upgradeWaitMs);
            }
            fetched = await fetchPage(upgraded);
            if (isHttp(fetched.url)) {
              throw new Error(`Redirected from HTTPS to HTTP: ${fetched.url}`);
            }
          }
        }
      } catch (error) {
        failedUrls.push({ url, stage: 'fetch', error: errorMessage(error) });
        continue;
      }

      let pageUrl = url;
      if (fetched.url !== url) {
        if (url === normalizedStart && URL.canParse(fetched.url)) {
          scopeHost = new URL(fetched.url).hostname;
        }
        const redirectTarget = toCrawlTarget(fetched.url);
        if (!redirectTarget) {
          failedUrls.push({ url, stage: 'fetch', error: `Redirected outside the crawl scope: ${fetched.url}` });
          continue;
        }
        // Both the URL the response came from and the URL it is recorded under: normalizing merges
        // `//private/` into `/private/`. An unreachable robots.txt disallows everything.
        let refusal: string | null = null;
        for (const landed of new Set([fetched.url, redirectTarget])) {
          refusal ??= await robotsFor(landed).then(
            rules => (rules.isAllowed(pathAndQuery(landed)) ? null : `Redirected to a page robots.txt disallows: ${landed}`),
            () => `Redirected to ${landed}, whose robots.txt is unreachable`
          );
          if (refusal) {
            // Only a refused redirectTarget is settled; one allowed after a refused raw URL may still be fetched
            if (landed === redirectTarget) {
              visitedUrls.add(redirectTarget);
            }
            break;
          }
        }
        if (refusal) {
          failedUrls.push({ url, stage: 'fetch', error: refusal });
          continue;
        }
        if (redirectTarget !== url) {
          redirects.set(url, redirectTarget);
          visitedUrls.add(redirectTarget);
          // A target that was visited but failed has no pattern yet, so this response is still analyzed
          if (!needsFetch(redirectTarget, urlClassifier.predict(redirectTarget))) {
            continue;
          }
          pageUrl = redirectTarget;
        }
      }

      let skeleton: DomSkeleton;
      try {
        skeleton = this.domExtractor.extract(fetched.html, pageUrl);
      } catch (error) {
        failedUrls.push({ url: pageUrl, stage: 'extract', error: errorMessage(error) });
        continue;
      }
      // Commit the URL pattern only after fetch & extraction succeeded
      let pattern: UrlPattern;
      const known = urlClassifier.predict(pageUrl);
      const pending = known.isNewPattern ? undefined : layoutToConfirm.get(known.pattern.pattern);
      if (!pending) {
        pattern = urlClassifier.classify(pageUrl).pattern;
        if (pattern.params.some(param => param.replace(/\d+$/, '') === 'slug')) {
          layoutToConfirm.set(pattern.pattern, {
            layouts: [{ layout: pageLayout(fetched.html), pattern: pattern.pattern }],
            paths: new Set([pathOf(pageUrl)]),
            splits: 0,
          });
        }
      } else {
        const layout = pageLayout(fetched.html);
        // A layout seen before under this pattern means its pages repeat a template
        const seen = pending.layouts.find(candidate => isSameLayout(candidate.layout, layout));
        if (seen) {
          layoutToConfirm.delete(known.pattern.pattern);
          urlClassifier.classify(pageUrl);
          if (seen.pattern !== known.pattern.pattern) {
            patternOfAnalyzedUrl.set(pageUrl, seen.pattern);
          }
          followLinks(skeleton, seen.pattern, depth);
          continue;
        }
        pattern = urlClassifier.registerPath(pageUrl).pattern;
        pending.layouts.push({ layout, pattern: pattern.pattern });
        pending.paths.add(pathOf(pageUrl));
        // Pages whose layouts all differ (per-page widgets, a heading-only variation) would use up maxPages
        if (++pending.splits >= MAX_LAYOUT_SPLITS) {
          layoutToConfirm.delete(known.pattern.pattern);
        }
      }

      pages.push({
        url: pageUrl,
        urlPattern: pattern.pattern,
        depth,
        skeleton,
      });
      followLinks(skeleton, pattern.pattern, depth);
    }

    // Target patterns are resolved after the crawl: a pattern seen early (/docs/a) may have been
    // generalized (/docs/{slug}) by later URLs, and an edge must point at a pattern that has a page.
    const edges: SiteEdge[] = [];
    const seenEdgeKeys = new Set<string>();
    for (const link of pageLinks) {
      const target = toCrawlTarget(link.href) ?? link.href;
      const resolved = redirects.get(target) ?? target;
      const toPattern = patternOfAnalyzedUrl.get(resolved) ?? urlClassifier.predict(resolved).pattern.pattern;
      // Navigation edges stay apart per link text; an action edge names its transition after the text
      const textKey = link.type === 'navigation' ? `|${link.linkText ?? ''}` : '';
      const edgeKey = `${link.fromPattern}->${toPattern}|${link.type}${textKey}`;
      if (seenEdgeKeys.has(edgeKey)) {
        continue;
      }
      seenEdgeKeys.add(edgeKey);
      edges.push({ ...link, toPattern });
    }

    return {
      startUrl: normalizedStart,
      scopeHost,
      pages,
      edges,
      patterns: urlClassifier.getPatterns(),
      visitedUrls: Array.from(visitedUrls),
      frontierQueue,
      failedUrls,
      stats: {
        totalUrls: visitedUrls.size,
        fetchedPages,
        uniquePatterns: pages.length,
        failedCount: failedUrls.length,
      },
    };
  }

  /**
   * Crawl website and generate a validated, reconciled ALPS profile.
   * Uses `callAI` when provided, or falls back to deterministic heuristic generation.
   */
  async crawl(options: CrawlOptions): Promise<CrawlResult> {
    const discovery = await this.discover(options);
    const { callAI, onProgress } = options;

    // Rebuild a classifier seeded with discovered patterns for link compaction
    const classifier = new UrlPatternClassifier({ slugThreshold: options.slugThreshold });
    for (const page of discovery.pages) {
      if (classifier.classify(page.url).pattern.pattern !== page.urlPattern) {
        classifier.registerPath(page.url);
      }
    }

    const failedUrls: FailedUrl[] = [...discovery.failedUrls];
    let aiCallCount = 0;
    let totalTokenChars = 0;
    let alps: AlpsDocument;

    if (callAI) {
      const semanticDescriptors = new Map<string, AlpsDescriptor>();
      const stateDescriptors = new Map<string, AlpsDescriptor>();
      const transitionDescriptors = new Map<string, AlpsDescriptor>();
      const knownStates: Array<{ id: string; urlPattern: string; title?: string }> = [];

      const mergePage = (pageDesc: PageDescriptors, urlPattern: string) => {
        for (const semantic of pageDesc.semantics) {
          if (semantic.id && !semanticDescriptors.has(semantic.id)) {
            semanticDescriptors.set(semantic.id, semantic);
          }
        }
        if (pageDesc.state.id) {
          const existing = stateDescriptors.get(pageDesc.state.id);
          if (!existing) {
            stateDescriptors.set(pageDesc.state.id, pageDesc.state);
            knownStates.push({
              id: pageDesc.state.id,
              urlPattern,
              title: pageDesc.state.title,
            });
          } else {
            const existingRefs = new Set((existing.descriptor ?? []).map(d => d.href).filter(Boolean));
            const merged = [...(existing.descriptor ?? [])];
            for (const ref of pageDesc.state.descriptor ?? []) {
              if (ref.href && !existingRefs.has(ref.href)) {
                existingRefs.add(ref.href);
                merged.push(ref);
              }
            }
            existing.descriptor = merged;
          }
        }
        for (const transition of pageDesc.transitions) {
          if (transition.id && !transitionDescriptors.has(transition.id)) {
            transitionDescriptors.set(transition.id, transition);
          }
        }
      };

      for (const page of discovery.pages) {
        onProgress?.({
          currentUrl: page.url,
          discoveredUrls: discovery.visitedUrls.length + discovery.frontierQueue.length,
          processedUrls: discovery.visitedUrls.length,
          patternsFound: discovery.pages.length,
          aiCallsMade: aiCallCount,
          status: 'generating',
        });

        try {
          const context = {
            knownStates,
            knownSemantics: Array.from(semanticDescriptors.keys()),
            classifier,
          };
          const prompt = generatePrompt(page.skeleton, page.urlPattern, context);
          const aiResponse = await callAI(prompt);
          aiCallCount++;
          totalTokenChars += prompt.length + aiResponse.length;

          const descriptors = parseAIResponse(aiResponse);
          mergePage(descriptors, page.urlPattern);
        } catch (error) {
          failedUrls.push({ url: page.url, stage: 'ai', error: errorMessage(error) });
        }
      }

      const docTitle = options.title
        || `ALPS Profile for ${new URL(discovery.startUrl).hostname}`;
      alps = reconcileAlpsDocument({
        alps: {
          title: docTitle,
          doc: {
            value: `Auto-generated ALPS profile from website crawl. ${discovery.pages.length} unique page pattern(s) analyzed.`,
          },
          descriptor: [
            ...Array.from(semanticDescriptors.values()),
            ...Array.from(stateDescriptors.values()),
            ...Array.from(transitionDescriptors.values()),
          ],
        },
      });
    } else {
      alps = buildHeuristicAlps(discovery.pages, discovery.edges, {
        title: options.title,
        startUrl: discovery.startUrl,
        classifier,
      });
    }

    onProgress?.({
      currentUrl: '',
      discoveredUrls: discovery.visitedUrls.length,
      processedUrls: discovery.visitedUrls.length,
      patternsFound: discovery.pages.length,
      aiCallsMade: aiCallCount,
      status: 'complete',
    });

    return {
      alps,
      scopeHost: discovery.scopeHost,
      stats: {
        totalUrls: discovery.visitedUrls.length,
        fetchedPages: discovery.stats.fetchedPages,
        uniquePatterns: discovery.pages.length,
        aiCallsMade: aiCallCount,
        tokensEstimated: Math.ceil(totalTokenChars / 4),
        failedCount: failedUrls.length,
      },
      visitedUrls: discovery.visitedUrls,
      frontierQueue: discovery.frontierQueue,
      failedUrls,
      discovery,
    };
  }
}
