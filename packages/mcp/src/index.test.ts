/**
 * MCP Server Handler Tests
 *
 * Tests the MCP tool handlers directly.
 */

const {
  handleValidateAlps,
  handleAlps2Svg,
  handleAlps2Mermaid,
  handleAlpsGuide,
  handleAlpsEditorUrl,
  createAlpsEditorUrl,
  handleCrawlAndExtract,
  handleValidateOpenapi,
  getEmbeddedGuide,
} = require('./index');
const fs = require('fs');
const zlib = require('zlib');
const nodeCrypto = require('crypto');
const childProcess = require('child_process');
const util = require('util');

// Mock fs for file reading tests
jest.mock('fs');
const mockFs = fs as jest.Mocked<typeof fs>;

// Mock child_process.exec for Spectral tests
jest.mock('child_process');
const mockChildProcess = childProcess as jest.Mocked<typeof childProcess>;
const EDITOR_URL_PREFIX = 'https://editor.app-state-diagram.com/#profile=';

function decodeEditorUrl(url: string): string {
  expect(url.startsWith(EDITOR_URL_PREFIX)).toBe(true);
  return zlib.inflateRawSync(Buffer.from(url.slice(EDITOR_URL_PREFIX.length), 'base64url')).toString('utf-8');
}

function deterministicText(length: number, seed: string): string {
  const alphabet = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-';
  let text = '';
  let counter = 0;

  while (text.length < length) {
    const hash = nodeCrypto.createHash('sha256').update(`${seed}:${counter}`).digest();
    counter++;
    for (const byte of hash) {
      text += alphabet[byte % alphabet.length];
      if (text.length >= length) break;
    }
  }

  return text;
}

function makeLargeAlpsProfile(): string {
  const descriptor = Array.from({ length: 1030 }, (_, i) => {
    const hex = ((i * 2654435761) >>> 0).toString(16).padStart(8, '0');
    return {
      id: `field${i}_${hex}`,
      title: `Field ${i} ${hex}`,
      doc: { value: deterministicText(20, `profile-share-url-${i}`) },
      type: i % 7 === 0 ? 'safe' : i % 11 === 0 ? 'unsafe' : 'semantic',
      rt: i % 7 === 0 ? `#State${i % 50}` : undefined,
    };
  });

  return JSON.stringify({ alps: { version: '1.0', title: 'Perf Fixture', descriptor } }, null, 2);
}

describe('MCP Handler Functions', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });
  describe('handleValidateAlps', () => {
    it('should validate valid ALPS JSON content', async () => {
      const alpsContent = JSON.stringify({
        alps: {
          title: 'Test Profile',
          descriptor: [{ id: 'testDescriptor', type: 'semantic' }],
        },
      });

      const result = await handleValidateAlps({ alps_content: alpsContent });

      expect(result.isError).toBe(false);
      expect(result.content[0].text).toContain('✅ ALPS Validation SUCCESSFUL');
    });

    it('should validate valid ALPS XML content', async () => {
      const alpsContent = `<?xml version="1.0"?>
<alps>
  <descriptor id="testDescriptor" type="semantic"/>
</alps>`;

      const result = await handleValidateAlps({ alps_content: alpsContent });

      expect(result.isError).toBe(false);
      expect(result.content[0].text).toContain('✅ ALPS Validation SUCCESSFUL');
    });

    it('should detect errors in invalid ALPS', async () => {
      const alpsContent = JSON.stringify({
        alps: {
          descriptor: [{ type: 'semantic' }], // Missing id
        },
      });

      const result = await handleValidateAlps({ alps_content: alpsContent });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('❌ ALPS Validation FAILED');
      expect(result.content[0].text).toContain('E001');
    });

    it('should return error when alps_content is missing', async () => {
      const result = await handleValidateAlps({});

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error: alps_content is required');
    });

    it('should return error when args is undefined', async () => {
      const result = await handleValidateAlps(undefined);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error: alps_content is required');
    });

    it('should handle parse errors', async () => {
      const result = await handleValidateAlps({ alps_content: 'invalid json' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error:');
    });

    it('should show warnings when present', async () => {
      const alpsContent = JSON.stringify({
        alps: {
          descriptor: [
            { id: 'test', type: 'semantic' },
            { id: 'goSomewhere', type: 'safe' }, // Missing rt
          ],
        },
      });

      const result = await handleValidateAlps({ alps_content: alpsContent });

      expect(result.content[0].text).toContain('Warnings:');
    });
  });

  describe('handleAlpsEditorUrl', () => {
    it('should generate a base64url raw-deflate editor URL from a file', async () => {
      const alpsContent = `<?xml version="1.0"?>
<alps>
  <descriptor id="Home"/>
</alps>`;

      mockFs.readFileSync.mockReturnValue(alpsContent);

      const result = await handleAlpsEditorUrl({ file: '/path/to/alps.xml' });
      const url = result.content[0].text.split('\n').find((line: string) => line.startsWith(EDITOR_URL_PREFIX));
      const editorUrl = url as string;

      expect(result.isError).toBe(false);
      expect(mockFs.readFileSync).toHaveBeenCalledWith('/path/to/alps.xml', 'utf-8');
      expect(url).toBeTruthy();
      expect(decodeEditorUrl(editorUrl)).toBe(alpsContent);
      expect(result.content[0].text).not.toContain('Slack');
    });

    it('should expose the same URL codec through createAlpsEditorUrl', () => {
      const alpsContent = JSON.stringify({
        alps: {
          descriptor: [{ id: 'Home', title: 'Home' }],
        },
      });

      const url = createAlpsEditorUrl(alpsContent);
      const encoded = url.slice(EDITOR_URL_PREFIX.length);

      expect(decodeEditorUrl(url)).toBe(alpsContent);
      expect(encoded).not.toContain('+');
      expect(encoded).not.toContain('/');
      expect(encoded).not.toContain('=');
    });

    it('should return error when file is missing', async () => {
      const result = await handleAlpsEditorUrl({});

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error: file is required');
    });

    it('should return error when args is undefined', async () => {
      const result = await handleAlpsEditorUrl(undefined);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error: file is required');
    });

    it('should return error when file cannot be read', async () => {
      mockFs.readFileSync.mockImplementation(() => {
        throw new Error('File not found');
      });

      const result = await handleAlpsEditorUrl({ file: '/invalid/alps.json' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error: Cannot read file: /invalid/alps.json');
    });

    it('should warn when a 196KB profile produces an approximately 47K-character URL', async () => {
      const alpsContent = makeLargeAlpsProfile();
      mockFs.readFileSync.mockReturnValue(alpsContent);

      const result = await handleAlpsEditorUrl({ file: '/path/to/large-alps.json' });
      const url = result.content[0].text.split('\n').find((line: string) => line.startsWith(EDITOR_URL_PREFIX));
      const editorUrl = url as string;

      expect(Buffer.byteLength(alpsContent, 'utf-8')).toBeGreaterThanOrEqual(196000);
      expect(url).toBeTruthy();
      expect(editorUrl.length).toBeGreaterThanOrEqual(46000);
      expect(editorUrl.length).toBeLessThanOrEqual(49000);
      expect(decodeEditorUrl(editorUrl)).toBe(alpsContent);
      expect(result.content[0].text).toContain('Browsers can open this URL');
      expect(result.content[0].text).toContain('Slack and similar tools may break it');
    });
  });

  describe('handleAlps2Svg', () => {
    it('should generate SVG from alps_content', async () => {
      const alpsContent = JSON.stringify({
        alps: {
          descriptor: [
            { id: 'Home', type: 'semantic' },
            { id: 'goHome', type: 'safe', rt: '#Home' },
          ],
        },
      });

      const result = await handleAlps2Svg({ alps_content: alpsContent });

      expect(result.isError).toBe(false);
      expect(result.content[0].text).toContain('✅ SVG generated');
      expect(result.content[0].text).toContain('```svg');
    });

    it('should read from alps_path when provided', async () => {
      const alpsContent = JSON.stringify({
        alps: {
          descriptor: [{ id: 'test', type: 'semantic' }],
        },
      });

      mockFs.readFileSync.mockReturnValue(alpsContent);

      const result = await handleAlps2Svg({ alps_path: '/path/to/alps.json' });

      expect(result.isError).toBe(false);
      expect(mockFs.readFileSync).toHaveBeenCalledWith('/path/to/alps.json', 'utf-8');
      expect(result.content[0].text).toContain('✅ SVG generated');
    });

    it('should return error when file cannot be read', async () => {
      mockFs.readFileSync.mockImplementation(() => {
        throw new Error('File not found');
      });

      const result = await handleAlps2Svg({ alps_path: '/invalid/path.json' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error: Cannot read file');
    });

    it('should return error when both alps_content and alps_path are missing', async () => {
      const result = await handleAlps2Svg({});

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error: alps_content or alps_path is required');
    });

    it('should return error when args is undefined', async () => {
      const result = await handleAlps2Svg(undefined);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error: alps_content or alps_path is required');
    });

    it('should handle parse errors', async () => {
      const result = await handleAlps2Svg({ alps_content: 'invalid content' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error:');
    });

    it('should prefer alps_content over alps_path', async () => {
      const alpsContent = JSON.stringify({
        alps: {
          descriptor: [{ id: 'test', type: 'semantic' }],
        },
      });

      const result = await handleAlps2Svg({
        alps_content: alpsContent,
        alps_path: '/should/not/be/used.json',
      });

      expect(result.isError).toBe(false);
      expect(mockFs.readFileSync).not.toHaveBeenCalled();
    });
  });

  describe('handleAlps2Mermaid', () => {
    it('should generate Mermaid from alps_content', async () => {
      const alpsContent = JSON.stringify({
        alps: {
          descriptor: [
            { id: 'Home', type: 'semantic' },
            { id: 'goHome', type: 'safe', rt: '#Home' },
          ],
        },
      });

      const result = await handleAlps2Mermaid({ alps_content: alpsContent });

      expect(result.isError).toBe(false);
      expect(result.content[0].text).toContain('✅ Mermaid classDiagram generated');
      expect(result.content[0].text).toContain('```mermaid');
      expect(result.content[0].text).toContain('classDiagram');
    });

    it('should read from alps_path when provided', async () => {
      const alpsContent = JSON.stringify({
        alps: {
          descriptor: [{ id: 'test', type: 'semantic' }],
        },
      });

      mockFs.readFileSync.mockReturnValue(alpsContent);

      const result = await handleAlps2Mermaid({ alps_path: '/path/to/alps.json' });

      expect(result.isError).toBe(false);
      expect(mockFs.readFileSync).toHaveBeenCalledWith('/path/to/alps.json', 'utf-8');
      expect(result.content[0].text).toContain('✅ Mermaid classDiagram generated');
    });

    it('should return error when file cannot be read', async () => {
      mockFs.readFileSync.mockImplementation(() => {
        throw new Error('File not found');
      });

      const result = await handleAlps2Mermaid({ alps_path: '/invalid/path.json' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error: Cannot read file');
    });

    it('should return error when both alps_content and alps_path are missing', async () => {
      const result = await handleAlps2Mermaid({});

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error: alps_content or alps_path is required');
    });

    it('should return error when args is undefined', async () => {
      const result = await handleAlps2Mermaid(undefined);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error: alps_content or alps_path is required');
    });

    it('should handle parse errors', async () => {
      const result = await handleAlps2Mermaid({ alps_content: 'invalid content' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error:');
    });

    it('should prefer alps_content over alps_path', async () => {
      const alpsContent = JSON.stringify({
        alps: {
          descriptor: [{ id: 'test', type: 'semantic' }],
        },
      });

      const result = await handleAlps2Mermaid({
        alps_content: alpsContent,
        alps_path: '/should/not/be/used.json',
      });

      expect(result.isError).toBe(false);
      expect(mockFs.readFileSync).not.toHaveBeenCalled();
    });
  });

  describe('handleAlpsGuide', () => {
    it('should return guide content', () => {
      const result = handleAlpsGuide();

      expect(result.isError).toBe(false);
      expect(result.content[0].text).toBeTruthy();
      expect(result.content[0].text.length).toBeGreaterThan(100);
    });

    it('should contain key ALPS concepts', () => {
      const result = handleAlpsGuide();
      const guideText = result.content[0].text.toLowerCase();

      const expectedConcepts = [
        'safe',
        'unsafe',
        'idempotent',
        'ontology',
        'taxonomy',
        'choreography',
      ];

      for (const concept of expectedConcepts) {
        expect(guideText).toContain(concept);
      }
    });
  });

  describe('handleCrawlAndExtract', () => {
    it('should crawl and return discovered patterns and baseline ALPS JSON', async () => {
      const mockCrawl = jest.fn().mockResolvedValue({
        alps: {
          alps: {
            title: 'ALPS Profile for example.com',
            descriptor: [
              { id: 'Home', type: 'semantic', descriptor: [{ href: '#goProducts' }] },
              { id: 'Products', type: 'semantic' },
              { id: 'Search', type: 'semantic', tag: 'not-crawled', doc: { value: 'Not crawled: /search' } },
              { id: 'goProducts', type: 'safe', rt: '#Products' },
            ],
          },
        },
        stats: {
          totalUrls: 2,
          fetchedPages: 2,
          uniquePatterns: 2,
          aiCallsMade: 0,
          tokensEstimated: 0,
          failedCount: 0,
        },
        visitedUrls: ['https://example.com/', 'https://example.com/products'],
        frontierQueue: [],
        failedUrls: [],
        discovery: {
          pages: [
            {
              url: 'https://example.com/',
              urlPattern: '/',
              depth: 0,
              skeleton: { title: 'Shop', forms: [], links: [{ href: '/products' }] },
            },
            {
              url: 'https://example.com/products',
              urlPattern: '/products',
              depth: 1,
              skeleton: { forms: [], links: [] },
            },
          ],
          edges: [
            { fromPattern: '/', toPattern: '/products', type: 'navigation', linkText: 'All products' },
            { fromPattern: '/', toPattern: '/products', type: 'navigation', linkText: 'Shop now' },
            { fromPattern: '/', toPattern: '/help', type: 'navigation', linkText: 'Help' },
            { fromPattern: '/', toPattern: '/search', type: 'navigation', linkText: 'Advanced search' },
            { fromPattern: '/', toPattern: '/logout', type: 'action', linkText: 'Log out' },
          ],
        },
      });

      const result = await handleCrawlAndExtract(
        {
          url: 'https://example.com',
          max_depth: 2,
          max_pages: 10,
          exclude_patterns: ['/admin/*'],
        },
        {
          loadCrawler: async () => ({
            AlpsCrawler: class {
              crawl = mockCrawl;
            },
          }),
        }
      );

      expect(result.isError).toBe(false);
      expect(mockCrawl).toHaveBeenCalledWith(
        expect.objectContaining({
          startUrl: 'https://example.com',
          maxDepth: 2,
          maxPages: 10,
          excludePatterns: ['/admin/*'],
        })
      );
      expect(result.content[0].text).toContain('✅ Crawled https://example.com');
      expect(result.content[0].text).toContain('Pages fetched: 2');
      expect(result.content[0].text).toContain('Unique page patterns: 2');
      expect(result.content[0].text).toContain(
        '- `/` (forms: 0, links: 1)\n  - Sample URL: https://example.com/\n- `/products`'
      );
      expect(result.content[0].text).toContain(
        '- `/products` (forms: 0, links: 0)\n  - Sample URL: https://example.com/products\n  - Linked as: "All products", "Shop now"\n'
      );
      expect(result.content[0].text).toContain(
        '## Linked but Not Crawled (1)\nLinked pages that are not in the draft, including those left out by `exclude_patterns`, `max_pages` or `max_depth`. Add the ones that belong to the application with `alps_add_descriptor`.\n- `/help` linked as "Help"\n'
      );
      expect(result.content[0].text).toContain('"goProducts"');
    });

    it('should return error when url is missing', async () => {
      const result = await handleCrawlAndExtract({});

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error: url is required');
    });

    it('should return error when args is undefined', async () => {
      const result = await handleCrawlAndExtract(undefined);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error: url is required');
    });

    it('should return error for invalid URL or unsupported protocol', async () => {
      const invalid = await handleCrawlAndExtract({ url: 'not-a-url' });
      expect(invalid.isError).toBe(true);
      expect(invalid.content[0].text).toContain('Invalid URL');

      const ftp = await handleCrawlAndExtract({ url: 'ftp://example.com' });
      expect(ftp.isError).toBe(true);
      expect(ftp.content[0].text).toContain('Unsupported URL protocol');
    });

    it('should validate max_depth, max_pages, and exclude_patterns ranges', async () => {
      const badDepth = await handleCrawlAndExtract({ url: 'https://example.com', max_depth: -1 });
      expect(badDepth.isError).toBe(true);
      expect(badDepth.content[0].text).toContain('max_depth');

      const hugeDepth = await handleCrawlAndExtract({ url: 'https://example.com', max_depth: 99 });
      expect(hugeDepth.isError).toBe(true);
      expect(hugeDepth.content[0].text).toContain('max_depth');

      const badPages = await handleCrawlAndExtract({ url: 'https://example.com', max_pages: 0 });
      expect(badPages.isError).toBe(true);
      expect(badPages.content[0].text).toContain('max_pages');

      const hugePages = await handleCrawlAndExtract({ url: 'https://example.com', max_pages: 500 });
      expect(hugePages.isError).toBe(true);
      expect(hugePages.content[0].text).toContain('max_pages');

      const badExcludes = await handleCrawlAndExtract({ url: 'https://example.com', exclude_patterns: [123] });
      expect(badExcludes.isError).toBe(true);
      expect(badExcludes.content[0].text).toContain('exclude_patterns');
    });

    it('should return error when no page could be crawled', async () => {
      const result = await handleCrawlAndExtract(
        { url: 'https://example.com' },
        {
          loadCrawler: async () => ({
            AlpsCrawler: class {
              crawl = async () => ({
                alps: { alps: { descriptor: [] } },
                stats: { totalUrls: 1, uniquePatterns: 0, aiCalls: 0, totalTokens: 0, failedCount: 1 },
                visitedUrls: ['https://example.com/'],
                frontierQueue: [],
                failedUrls: [{ url: 'https://example.com/', stage: 'fetch', error: 'HTTP 500 Internal Server Error' }],
                discovery: { pages: [], edges: [] },
              });
            },
          }),
        }
      );

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toBe(
        'Error: No page could be crawled. https://example.com/: HTTP 500 Internal Server Error'
      );
    });

    it('should return error when crawler module cannot be loaded', async () => {
      const result = await handleCrawlAndExtract(
        { url: 'https://example.com' },
        {
          loadCrawler: async () => {
            throw new Error('@alps-asd/crawler is not installed');
          },
        }
      );

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('@alps-asd/crawler is not installed');
    });
  });

  describe('getEmbeddedGuide', () => {
    it('should return embedded guide string', () => {
      const guide = getEmbeddedGuide();

      expect(typeof guide).toBe('string');
      expect(guide.length).toBeGreaterThan(100);
    });

    it('should contain ALPS best practices', () => {
      const guide = getEmbeddedGuide();

      expect(guide).toContain('ALPS Best Practices');
      expect(guide).toContain('Naming Conventions');
      expect(guide).toContain('Three Layers');
    });

    it('should contain naming convention examples', () => {
      const guide = getEmbeddedGuide();

      expect(guide).toContain('goProductList');
      expect(guide).toContain('doCreateUser');
      expect(guide).toContain('HomePage');
    });
  });

  describe('handleValidateOpenapi', () => {
    beforeEach(() => {
      // Mock fs.writeFileSync and fs.unlinkSync for temp file handling
      mockFs.writeFileSync.mockImplementation(() => {});
      mockFs.unlinkSync.mockImplementation(() => {});
    });

    it('should return error when openapi_content is missing', async () => {
      const result = await handleValidateOpenapi({});

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error: openapi_content or openapi_path is required');
    });

    it('should return error when args is undefined', async () => {
      const result = await handleValidateOpenapi(undefined);

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error: openapi_content or openapi_path is required');
    });

    it('should return error when file cannot be read', async () => {
      mockFs.readFileSync.mockImplementation(() => {
        throw new Error('File not found');
      });

      const result = await handleValidateOpenapi({ openapi_path: '/invalid/path.yaml' });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error: Cannot read file');
    });

    it('should validate OpenAPI and return success', async () => {
      const openapiContent = `openapi: 3.1.0
info:
  title: Test API
  version: 1.0.0
paths: {}`;

      mockChildProcess.exec.mockImplementation((cmd: string, opts: unknown, callback: (err: Error | null, result: { stdout: string; stderr: string }) => void) => {
        callback(null, { stdout: 'No results with a severity of', stderr: '' });
      });

      const result = await handleValidateOpenapi({ openapi_content: openapiContent });

      expect(result.isError).toBe(false);
      expect(result.content[0].text).toContain('✅ OpenAPI Validation SUCCESSFUL');
    });

    it('should return validation errors from Spectral', async () => {
      const openapiContent = `openapi: 3.1.0
info:
  title: Test API
paths: {}`;

      mockChildProcess.exec.mockImplementation((cmd: string, opts: unknown, callback: (err: Error | null, result: { stdout: string; stderr: string }) => void) => {
        callback(null, { stdout: '1:1 error oas3-schema "version" property is required', stderr: '' });
      });

      const result = await handleValidateOpenapi({ openapi_content: openapiContent });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('❌ OpenAPI Validation FAILED');
    });

    it('should return warnings from Spectral without errors', async () => {
      const openapiContent = `openapi: 3.1.0
info:
  title: Test API
  version: 1.0.0
paths: {}`;

      mockChildProcess.exec.mockImplementation((cmd: string, opts: unknown, callback: (err: Error | null, result: { stdout: string; stderr: string }) => void) => {
        callback(null, { stdout: '1:1 warning info-description OpenAPI "info.description" is missing', stderr: '' });
      });

      const result = await handleValidateOpenapi({ openapi_content: openapiContent });

      expect(result.isError).toBe(false);
      expect(result.content[0].text).toContain('⚠️ OpenAPI Validation completed with warnings');
    });

    it('should read from openapi_path when provided', async () => {
      const openapiContent = `openapi: 3.1.0
info:
  title: Test API
  version: 1.0.0
paths: {}`;

      mockFs.readFileSync.mockReturnValue(openapiContent);
      mockChildProcess.exec.mockImplementation((cmd: string, opts: unknown, callback: (err: Error | null, result: { stdout: string; stderr: string }) => void) => {
        callback(null, { stdout: 'No results with a severity of', stderr: '' });
      });

      const result = await handleValidateOpenapi({ openapi_path: '/path/to/openapi.yaml' });

      expect(result.isError).toBe(false);
      expect(mockFs.readFileSync).toHaveBeenCalledWith('/path/to/openapi.yaml', 'utf-8');
    });

    it('should prefer openapi_content over openapi_path', async () => {
      const openapiContent = `openapi: 3.1.0
info:
  title: Test API
  version: 1.0.0
paths: {}`;

      mockChildProcess.exec.mockImplementation((cmd: string, opts: unknown, callback: (err: Error | null, result: { stdout: string; stderr: string }) => void) => {
        callback(null, { stdout: 'No results with a severity of', stderr: '' });
      });

      const result = await handleValidateOpenapi({
        openapi_content: openapiContent,
        openapi_path: '/should/not/be/used.yaml',
      });

      expect(result.isError).toBe(false);
      expect(mockFs.readFileSync).not.toHaveBeenCalled();
    });

    it('should handle Spectral exit with error in message', async () => {
      const openapiContent = `openapi: 3.1.0
info:
  title: Test
paths: {}`;

      const errorWithOutput = new Error('Command failed: 1:1 error oas3-schema missing version');
      mockChildProcess.exec.mockImplementation((cmd: string, opts: unknown, callback: (err: Error | null, result: { stdout: string; stderr: string }) => void) => {
        callback(errorWithOutput, { stdout: '', stderr: '' });
      });

      const result = await handleValidateOpenapi({ openapi_content: openapiContent });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('❌ OpenAPI Validation FAILED');
    });

    it('should handle Spectral exit with warning in message', async () => {
      const openapiContent = `openapi: 3.1.0
info:
  title: Test
  version: 1.0.0
paths: {}`;

      const errorWithWarning = new Error('Command failed: 1:1 warning info-description missing');
      mockChildProcess.exec.mockImplementation((cmd: string, opts: unknown, callback: (err: Error | null, result: { stdout: string; stderr: string }) => void) => {
        callback(errorWithWarning, { stdout: '', stderr: '' });
      });

      const result = await handleValidateOpenapi({ openapi_content: openapiContent });

      expect(result.isError).toBe(false);
      expect(result.content[0].text).toContain('⚠️ OpenAPI Validation completed with warnings');
    });

    it('should handle general Spectral execution error', async () => {
      const openapiContent = `openapi: 3.1.0
info:
  title: Test
  version: 1.0.0
paths: {}`;

      const generalError = new Error('npx: command not found');
      mockChildProcess.exec.mockImplementation((cmd: string, opts: unknown, callback: (err: Error | null, result: { stdout: string; stderr: string }) => void) => {
        callback(generalError, { stdout: '', stderr: '' });
      });

      const result = await handleValidateOpenapi({ openapi_content: openapiContent });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain('Error running Spectral');
    });
  });
});

export {};
