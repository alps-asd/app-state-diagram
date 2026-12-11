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

import {
  UrlPatternClassifier,
  UrlPattern,
  normalizeCrawlUrl,
} from './url-pattern-classifier.js';
import { DomSkeletonExtractor, DomSkeleton } from './dom-skeleton-extractor.js';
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
  /** Fetch HTML function (defaults to Node built-in fetch with timeout & Content-Type check) */
  fetchHtml?: (url: string) => Promise<string>;
  /** Polite delay in milliseconds between HTTP fetches (default: 0) */
  delayMs?: number;
  /** Timeout in milliseconds for defaultFetchHtml (default: 15000) */
  timeoutMs?: number;
  /** Whether to crawl subdomains of startUrl's hostname (default: false) */
  includeSubdomains?: boolean;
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
  stage: 'fetch' | 'ai';
  error: string;
}

export interface DiscoveryResult {
  startUrl: string;
  pages: DiscoveredPage[];
  edges: SiteEdge[];
  patterns: UrlPattern[];
  visitedUrls: string[];
  frontierQueue: string[];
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
  /** Crawl statistics */
  stats: {
    totalUrls: number;
    uniquePatterns: number;
    aiCallsMade: number;
    tokensEstimated: number;
    failedCount: number;
  };
  /** URLs visited (for handover) */
  visitedUrls: string[];
  /** Remaining URLs in queue (for handover) */
  frontierQueue: string[];
  /** URLs that failed during fetch or AI extraction */
  failedUrls: FailedUrl[];
  /** Full Phase 1 discovery output (pages, skeletons, site edges) */
  discovery: DiscoveryResult;
}

const STATIC_ASSET_EXT_RE = /\.(?:png|jpe?g|gif|svg|webp|ico|bmp|avif|css|m?js|map|pdf|zip|tar|gz|tgz|rar|7z|mp3|mp4|webm|ogg|wav|woff2?|ttf|eot|otf|xml|json|csv|txt)$/i;
const REGEX_META_RE = /[\\^$+()[\]{}|]/;

/**
 * Compile an exclude pattern (glob string, regex literal string, or RegExp) into a RegExp.
 */
export function compileExcludePattern(pattern: string | RegExp): RegExp {
  if (pattern instanceof RegExp) {
    return pattern;
  }
  const trimmed = pattern.trim();

  // Explicit /regex/flags syntax
  if (trimmed.length >= 2 && trimmed.startsWith('/') && trimmed.lastIndexOf('/') > 0) {
    const lastSlash = trimmed.lastIndexOf('/');
    const body = trimmed.slice(1, lastSlash);
    const flags = trimmed.slice(lastSlash + 1);
    if (/^[gimsuy]*$/.test(flags) && (REGEX_META_RE.test(body) || flags.length > 0)) {
      return new RegExp(body, flags);
    }
  }

  // Treat strings containing regex metacharacters (without glob wildcards) as RegExp
  if (REGEX_META_RE.test(trimmed) && !trimmed.includes('*')) {
    return new RegExp(trimmed);
  }

  // Glob conversion: escape regex specials except * and ?
  const escaped = trimmed
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '.*')
    .replace(/\*/g, '.*')
    .replace(/\?/g, '.');

  if (trimmed.startsWith('/')) {
    // Match pathname prefix/glob against full URL or pathname
    const hasWildcard = trimmed.includes('*') || trimmed.includes('?');
    return hasWildcard
      ? new RegExp(`(?:^|://[^/]+)${escaped}(?:$|[?#])`)
      : new RegExp(`(?:^|://[^/]+)${escaped}(?:$|/|[?#])`);
  }

  return new RegExp(escaped);
}

/**
 * Default HTML fetcher using Node 20+ built-in fetch with timeout and HTML Content-Type validation.
 */
export async function defaultFetchHtml(url: string, timeoutMs = 15000): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: 'follow',
      headers: {
        'User-Agent': '@alps-asd/crawler/0.1.0 (+https://github.com/alps-asd/app-state-diagram)',
        Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
      },
    });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} ${response.statusText}`);
    }
    const contentType = response.headers.get('content-type') || '';
    if (contentType && !/text\/html|application\/xhtml\+xml/i.test(contentType)) {
      throw new Error(`Unsupported Content-Type: ${contentType}`);
    }
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

function isSameScope(candidateHost: string, startHost: string, includeSubdomains: boolean): boolean {
  if (candidateHost === startHost) {
    return true;
  }
  if (!includeSubdomains) {
    return false;
  }
  return candidateHost.endsWith(`.${startHost}`);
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
      delayMs = 0,
      includeSubdomains = false,
      slugThreshold,
      resumeState,
      onProgress,
    } = options;

    const fetchHtml = options.fetchHtml ?? ((url: string) => defaultFetchHtml(url, timeoutMs));
    const compiledExcludes = excludePatterns.map(compileExcludePattern);
    const urlClassifier = new UrlPatternClassifier({ slugThreshold });

    const normalizedStart = normalizeCrawlUrl(startUrl);
    const startHost = new URL(normalizedStart).hostname;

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

    const enqueue = (rawUrl: string, depth: number) => {
      let normalized: string;
      let parsed: URL;
      try {
        normalized = normalizeCrawlUrl(rawUrl);
        parsed = new URL(normalized);
      } catch {
        return;
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return;
      }
      if (!isSameScope(parsed.hostname, startHost, includeSubdomains)) {
        return;
      }
      if (STATIC_ASSET_EXT_RE.test(parsed.pathname)) {
        return;
      }
      if (visitedUrls.has(normalized) || queuedUrls.has(normalized)) {
        return;
      }
      if (compiledExcludes.some(re => re.test(normalized) || re.test(parsed.pathname))) {
        return;
      }
      queuedUrls.add(normalized);
      frontierQueue.push({ url: normalized, depth });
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

    const pages: DiscoveredPage[] = [];
    const edges: SiteEdge[] = [];
    const seenEdgeKeys = new Set<string>();
    const failedUrls: FailedUrl[] = [];
    let fetchedPages = 0;

    while (
      frontierQueue.length > 0 &&
      fetchedPages < maxPages &&
      pages.length < maxPatterns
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
      if (!prediction.isNewPattern) {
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

      if (delayMs > 0 && fetchedPages > 0) {
        await sleep(delayMs);
      }

      let html: string;
      try {
        html = await fetchHtml(url);
      } catch (error) {
        failedUrls.push({
          url,
          stage: 'fetch',
          error: error instanceof Error ? error.message : String(error),
        });
        continue;
      }

      fetchedPages++;
      const skeleton = this.domExtractor.extract(html, url);
      // Commit the URL pattern only after fetch & extraction succeeded
      const committed = urlClassifier.classify(url);
      const fromPattern = committed.pattern.pattern;

      pages.push({
        url,
        urlPattern: fromPattern,
        depth,
        skeleton,
      });

      // Record site edges and enqueue concrete same-scope URLs within maxDepth
      for (const link of skeleton.links) {
        if (link.type === 'external') {
          continue;
        }
        let targetPattern: string;
        try {
          targetPattern = urlClassifier.predict(link.url).pattern.pattern;
        } catch {
          continue;
        }

        const edgeKey = `${fromPattern}->${targetPattern}|${link.type}`;
        if (!seenEdgeKeys.has(edgeKey)) {
          seenEdgeKeys.add(edgeKey);
          edges.push({
            fromPattern,
            toPattern: targetPattern,
            href: link.url,
            linkText: link.text,
            type: link.type,
          });
        }

        if (depth + 1 <= maxDepth) {
          enqueue(link.url, depth + 1);
        }
      }
    }

    return {
      startUrl: normalizedStart,
      pages,
      edges,
      patterns: urlClassifier.getPatterns(),
      visitedUrls: Array.from(visitedUrls),
      frontierQueue: frontierQueue.map(e => e.url),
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
      classifier.classify(page.url);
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
          failedUrls.push({
            url: page.url,
            stage: 'ai',
            error: error instanceof Error ? error.message : String(error),
          });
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
      stats: {
        totalUrls: discovery.visitedUrls.length,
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
