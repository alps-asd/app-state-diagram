# @alps-asd/crawler

Website crawler that extracts DOM skeletons, site transition graphs, and valid [ALPS](http://alps.io/) profiles from existing websites with zero runtime dependencies.

## Installation

```bash
npm install @alps-asd/crawler
```

To work on it inside the `app-state-diagram` monorepo, build it from the repository root with `pnpm --filter @alps-asd/crawler build`.

## Requirements

- Node.js 20 or higher (uses built-in `fetch` by default)

## Architecture

Crawling is split into two independent phases so deterministic extraction can run anywhere (including MCP servers and AI skills without embedded API keys):

```text
Start URL
  │
  ▼
Phase 1: discover()  [Deterministic, zero AI]
  ├─ True BFS queue ({ url, depth }) with glob/RegExp exclude & static-asset skip
  ├─ UrlPatternClassifier (deduplicates page types without collapsing static routes)
  └─ DomSkeletonExtractor (zero-dep HTML parser → forms, links, headings, JSON-LD, landmarks)
  │
  ▼  DiscoveryResult (pages, edges, patterns, frontierQueue, failedUrls)
Phase 2: crawl()     [Heuristic baseline OR AI-assisted with cross-page knownContext]
  └─ reconcileAlpsDocument() → valid ALPS with state.descriptor links & resolved #refs
```

### URL Pattern Classification

`UrlPatternClassifier` deduplicates dynamic pages while preserving distinct static routes:

| Input URL | Pattern | Notes |
| --- | --- | --- |
| `/cart`, `/checkout`, `/orders` | `/cart`, `/checkout`, `/orders` | Static top-level routes are never collapsed into `/{slug}` |
| `/products/123`, `/products/456/` | `/products/{id}` | Trailing slashes normalized; matches once. Pages are fetched with the URL as linked |
| `/`, `/index.html`, `/docs/index.html` | `/`, `/`, `/docs` | A directory index is its directory |
| `/tag/love/page/1`, `/tag/plans/page/1` | `/tag/{slug}/page/{id}` | A keyword under a collection is a value when it has child segments; `/users/new` stays static |
| `/area/13/13116/` | `/area/{id}/{id2}` | Unique parameter names (no capture overwrite) |
| `/blog/2024/01/post1` | `/blog/{year}/{month}/{slug}` | Contextual date detection (`/products/2024` stays `/{id}`) |
| `/tokyo/a_13116/l_1467010/` | `/tokyo/a_{a_id}/l_{l_id}` | Prefixed numeric IDs |
| `/users/alice`, `/users/bob` | `/users/{slug}` | Collection children; `/users/new` stays static |
| `/regions/a`, `/b`, `/c`, `/d` | `/regions/{slug}` | Promoted automatically once sibling count reaches `slugThreshold` (default: `4`) |
| `/tag/%E6%B3%95%E5%BE%8B` (`/tag/法律`) | `/tag/{slug}` | Percent-encoded text below the root; `/%E4%BC%9A%E7%A4%BE` at the root stays static |

A `{slug}` is a guess from the URL alone, so the crawler fetches a second page of each `{slug}` pattern and compares the two pages' layouts (element and class paths down to 8 levels, ignoring classes with digits and state classes such as `active`). The same layout confirms the pattern and no further page of it is fetched. A different layout makes the second page a pattern of its own (`/about/%E6%B2%BF%E9%9D%A9`), and the next page is compared with every layout seen so far. After three such pages the rest count as the `{slug}` pattern.

The comparison is a heuristic: a large optional block (comments on some posts only) can split one template, and a large header and footer shared by every page can hide a different content area.

### DOM Skeleton Extraction

`DomSkeletonExtractor` uses a lightweight zero-dependency HTML parser (`html-parser.ts`) that skips HTML comments, `<script>`, `<style>`, `<template>`, and `<noscript>`, decodes HTML entities, and extracts:

- **Metadata**: `<title>`, `<meta name="description">` (any attribute order), `og:title`/`og:description`, `<link rel="canonical">`, `h1`–`h3` headings
- **Structured data**: Schema.org `@type` and property keys from `<script type="application/ld+json">`
- **Forms**: opening `<form>` `id`/`name`, resolved `action`, effective `method` (respecting `<input name="_method">` and `data-method`), `heading`, `submitText`, `<input>`/`<select>`/`<textarea>` with `required`, `<label>`, `placeholder`, `<option>` samples — including 0-input action forms (e.g. `POST /logout`)
- **Links**: both concrete normalized `url` (for BFS fetching) and `text`/`rel`/`type` (`navigation` | `action` | `external`)
- **Standalone buttons & landmarks**: non-form action `<button>` elements and HTML5/ARIA landmarks (`header`, `nav`, `main`, `aside`, `footer`, `search`)

## Usage

### Zero-AI Baseline Crawl

Produces a valid, diagram-ready ALPS draft (0 errors in `@alps-asd/app-state-diagram` validator, all transitions linked from `state.descriptor`).

A site shows its structure, not its domain vocabulary, so the draft does not name anything. State and transition ids are placeholders derived from URL patterns (`/author/{slug}` becomes `AuthorDetail`, a link to it `goAuthorDetail`) and have no `title`. Each `doc` holds what the crawler saw, for whoever names them: a sample URL, the page title and h1–h3 headings unless several pages share them (a site name tells pages apart no better than nothing), the link texts and the submit button. Form fields keep the labels the site shows as their `title`. Name the descriptors and add the data each page shows before using the profile.

The draft holds the crawled pages and the links between them. A link to a page that was not crawled (beyond `maxPages` or `maxDepth`, or matching `excludePatterns`) is left out; it stays in `discovery.edges` for a client to add. Two kinds of target stay in the draft even when they were not crawled, as a state tagged `not-crawled`: where an action link leads (action links are not fetched by design), and where a form leads when it is a GET form or the site also links to its action page. Any other form stays on the page it is on, since where it lands is unknown.

```typescript
import { AlpsCrawler } from '@alps-asd/crawler';

const crawler = new AlpsCrawler();
const result = await crawler.crawl({
  startUrl: 'https://example.com',
  maxDepth: 2,
  maxPages: 25,
  excludePatterns: ['/admin/*', '/login'],
  delayMs: 200,
});

console.log(JSON.stringify(result.alps, null, 2));
console.log(result.stats);
```

### AI-Assisted Crawl

Pass `callAI` to enrich states, semantics, and transitions with LLM inference. Previously discovered State and Semantic IDs are passed automatically via `knownContext` to keep cross-page references consistent:

```typescript
import { AlpsCrawler } from '@alps-asd/crawler';

const crawler = new AlpsCrawler();
const result = await crawler.crawl({
  startUrl: 'https://example.com',
  maxDepth: 3,
  excludePatterns: ['/admin/*', /\.pdf$/i],
  callAI: async (prompt) => await yourAIService.call(prompt),
  onProgress: (status) => {
    console.log(`[${status.status}] ${status.currentUrl} (${status.patternsFound} patterns)`);
  },
});
```

### Crawling as a Signed-In User (Playwright)

The crawler has no browser dependency. To crawl pages behind a login or rendered by JavaScript, pass a `fetchHtml` backed by a browser that is already signed in:

```typescript
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { AlpsCrawler } from '@alps-asd/crawler';

// Cookies saved after signing in, e.g. with `npx playwright codegen --save-storage=state.json`
const state = JSON.parse(readFileSync('state.json', 'utf8'));
// Secure cookies are never sent over HTTP, even when the site redirects the browser there
state.cookies = state.cookies.map((cookie) => ({ ...cookie, secure: true }));

const browser = await chromium.launch();
const context = await browser.newContext({ storageState: state });
const page = await context.newPage();

const result = await new AlpsCrawler().crawl({
  startUrl: 'https://example.com/',
  excludePatterns: ['/logout', '/account/delete'],
  delayMs: 500,
  fetchHtml: async (url) => {
    await page.goto(url, { waitUntil: 'networkidle' });
    return { html: await page.content(), url: page.url() };
  },
});
await browser.close();
```

A custom `fetchHtml` replaces the default fetcher, so its checks (private networks, the 5 MB limit, staying on HTTPS) are up to you. Before crawling as a signed-in user:

- The crawler follows `GET` links and never submits forms. Links that look like actions are recorded as `unsafe` or `idempotent` transitions but not fetched: links with `data-method`, `role="button"` or `download`, and paths with a segment such as `delete`, `remove`, `destroy`, `logout`, `signout`, `sign-out`, `add`, `create`, `cancel`, `approve`, `reject`, `subscribe` or `unsubscribe`. Any other `GET` that changes data (e.g. `/cart/put?id=1`) is followed. Add such paths to `excludePatterns`.
- A browser follows a redirect from HTTPS to HTTP by itself, and `page.route()` / `context.route()` do not see that hop. Marking the cookies `Secure`, as above, is what keeps them off HTTP. The crawler then fetches the HTTPS URL the redirect pointed at.
- Page text such as titles, headings, link text and form labels ends up in the ALPS document, including the user's name or orders.
- Use a test account.

### robots.txt

Before the first page, the crawler reads `/robots.txt` of the host it crawls (RFC 9309), with the built-in fetcher and no cookies, also when `fetchHtml` is replaced:

- A disallowed page is not fetched; it is reported in `failedUrls` as `Disallowed by robots.txt`. A disallowed `startUrl` rejects the crawl.
- `Crawl-delay` is waited between fetches when it is longer than `delayMs`. A wait that would outlast `maxDurationMs` ends the crawl, and the URL stays in `frontierQueue` for a resumed crawl. The first request of a resumed crawl does not wait: let the delay pass before resuming. A resumed crawl does not check `startUrl` again.
- A missing robots.txt (4xx) allows everything. A 5xx or a network error means nothing may be crawled there: for the host of `startUrl` it rejects the crawl, and for a host reached later (through a redirect) its URLs are reported in `failedUrls`.
- A crawl of a private host (a dev server, an intranet) needs `allowPrivateNetwork: true` for robots.txt, even with a `fetchHtml` that reaches the host itself. Where the built-in fetcher cannot reach the site at all, set `respectRobotsTxt: false`.
- A response redirected to a disallowed page is dropped and reported in `failedUrls`; the request has been sent by then.
- The group is the one that names the product token of `userAgent`, else `*`. A site may set rules for AI agents (e.g. `Claude-User`); an agent crawling on a user's behalf can pass `userAgent: 'Claude-User'` to follow them.
- `userAgent` is what the built-in fetcher sends and what picks the group. A custom `fetchHtml`, such as a browser, sends its own `User-Agent`, while the rules still follow `userAgent`.

Set `respectRobotsTxt: false` only for a site you own or may crawl regardless.

### Phase 1 Discovery Only & Multi-Session Resume

```typescript
const crawler = new AlpsCrawler();

const firstPass = await crawler.discover({
  startUrl: 'https://example.com',
  maxDepth: 2,
  maxPages: 10,
});

// Resume from leftover frontier in a later session
const nextPass = await crawler.discover({
  startUrl: 'https://example.com',
  maxDepth: 3,
  resumeState: {
    visitedUrls: firstPass.visitedUrls,
    frontierQueue: firstPass.frontierQueue,
    scopeHost: firstPass.scopeHost,
  },
});
```

Each `frontierQueue` entry is `{ url, depth }`, so a resumed session keeps counting depth from `startUrl`. Known URL patterns are not handed over: a resumed session can fetch one more page for a pattern an earlier session already analyzed.

### Using Individual Components

```typescript
import {
  UrlPatternClassifier,
  DomSkeletonExtractor,
  generatePrompt,
  parseAIResponse,
  buildHeuristicAlps,
  reconcileAlpsDocument,
} from '@alps-asd/crawler';

const classifier = new UrlPatternClassifier({ slugThreshold: 4 });
const match = classifier.classify('https://example.com/products/123');
// match.pattern.pattern === '/products/{id}', match.params === { id: '123' }

const extractor = new DomSkeletonExtractor();
const skeleton = extractor.extract(html, 'https://example.com/products/123');
const prompt = generatePrompt(skeleton, match.pattern.pattern, { classifier });
```

## API Reference

### `DiscoverOptions` / `CrawlOptions`

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `startUrl` | `string` | required | Entry URL (`http://` or `https://`) |
| `maxDepth` | `number` | `3` | Maximum BFS hop depth from `startUrl` |
| `maxPages` | `number` | `50` | Maximum number of pages to fetch. One page is fetched per URL pattern, plus up to three more per `{slug}` pattern to confirm it: other links to an analyzed pattern become edges but are not fetched, so a crawl can end below this limit (`stats.fetchedPages`, versus all URLs seen in `stats.totalUrls`) |
| `maxPatterns` | `number` | `30` | Maximum unique URL patterns to analyze |
| `excludePatterns` | `Array<string \| RegExp>` | `[]` | Glob strings (e.g. `'/admin/*'`, `'/login'`) or `RegExp` |
| `fetchHtml` | `(url: string) => Promise<string \| FetchedPage>` | built-in `fetch` | Custom HTML fetcher (e.g. with auth cookies or headless browser). Return `{ html, url }` with the final URL when the fetcher follows redirects, so relative links resolve against the page that was served |
| `delayMs` | `number` | `0` | Delay in ms between HTTP fetches; a longer `Crawl-delay` in robots.txt wins |
| `respectRobotsTxt` | `boolean` | `true` | Obey the host's robots.txt, also with a custom `fetchHtml`. See [robots.txt](#robotstxt) |
| `userAgent` | `string` | `alps-asd-crawler/0.1.0 (+https://github.com/alps-asd/app-state-diagram)` | `User-Agent` of the built-in fetcher; its product token (before `/`) picks the robots.txt group |
| `timeoutMs` | `number` | `15000` | Timeout in ms for the default fetcher |
| `maxDurationMs` | `number` | `60000` | Overall crawl time budget in ms |
| `allowPrivateNetwork` | `boolean` | `false` | Allow localhost / private IP targets in `defaultFetchHtml` (blocked by default for SSRF safety) |
| `slugThreshold` | `number` | `4` | Distinct non-root sibling count before `{slug}` promotion |
| `resumeState` | `ResumeState` | — | `{ visitedUrls, frontierQueue, scopeHost }` of an earlier `DiscoveryResult` for handover continuation |
| `onProgress` | `(status: CrawlProgress) => void` | — | Progress callback |
| `callAI` (`CrawlOptions`) | `(prompt: string) => Promise<string>` | — | Optional LLM callback; omits for deterministic heuristic ALPS |
| `title` (`CrawlOptions`) | `string` | hostname-based | Title for the generated ALPS document |

### Subpath Exports

- `@alps-asd/crawler` — `AlpsCrawler`, `compileExcludePattern`, `defaultFetchHtml`, and all component exports
- `@alps-asd/crawler/url-classifier` — `UrlPatternClassifier`, `normalizePathname`, `normalizeCrawlUrl`
- `@alps-asd/crawler/html-parser` — `parseHtml`, `findElements`, `getTextContent`, `decodeHtmlEntities`
- `@alps-asd/crawler/dom-extractor` — `DomSkeletonExtractor`
- `@alps-asd/crawler/alps-generator` — `AlpsDescriptorGenerator`, `ALPS_EXTRACTION_PROMPT`, `generatePrompt`, `parseAIResponse`, `buildHeuristicAlps`, `reconcileAlpsDocument`, `deriveStateIdFromPattern`

## MCP Integration

`@alps-asd/mcp` depends on `@alps-asd/crawler` for its `crawl_and_extract_alps` tool. In the monorepo, build both; the tool is listed once the crawler is built:

```bash
pnpm --filter @alps-asd/crawler build
pnpm --filter @alps-asd/mcp build
```

## Limitations

- Page text is copied into the draft: titles, headings and link text into `doc`, form labels into field `title`s. On public pages it can include what users wrote, e.g. the titles of forum posts. Review the whole draft before sharing it.
- A plain link styled with `role="button"`, or one with a path segment such as `subscribe` (not `subscribe-now`), is treated as an action and is not crawled (see [Crawling as a Signed-In User](#crawling-as-a-signed-in-user-playwright)).
- robots.txt is checked for each URL requested and for the URL a response comes from, not for the redirect hops in between.
- `delayMs` waits before each call to `fetchHtml`. The default fetcher follows up to 5 redirects inside one call without waiting between those requests, and `excludePatterns` is checked on the requested URL before the request and on the final URL after it (a response from an excluded URL is dropped once it has been requested), not on the redirect targets in between. To pace or exclude redirect targets as well, pass a `fetchHtml` that follows redirects itself and checks each request.
- Does not execute client-side JavaScript (pass a custom `fetchHtml` backed by a browser for JS-only SPAs or authenticated pages, see [Crawling as a Signed-In User](#crawling-as-a-signed-in-user-playwright)).
- Only the host of `startUrl` is crawled, or the host it redirects to. Links to other hosts, subdomains included, are recorded as `type: 'external'` and are not crawled; a page that redirects to another host is reported in `failedUrls`.
- The default fetcher rejects responses over 5 MB. It never leaves HTTPS: a redirect to HTTP on the same host is followed over HTTPS, and any other HTTPS-to-HTTP redirect is rejected.
- A crawl that starts on HTTPS stays on HTTPS: same-host `http://` links are fetched over HTTPS, and when a custom `fetchHtml` ends up on HTTP, the HTTPS version of that URL is fetched instead (by then the HTTP request has been sent, unless the fetcher blocks it as in the Playwright example).

## Development

On a clean checkout, build the workspace first so tests can import `@alps-asd/app-state-diagram`:

```bash
pnpm build
pnpm --filter @alps-asd/crawler test
pnpm --filter @alps-asd/crawler test:coverage
```

## License

MIT
