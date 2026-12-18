import {
  descriptor2table,
  escapeHtml,
  extractLinks,
  extractTags,
  flattenDescriptors,
  generateLinksHtml,
  generateTagSelector,
  getDescriptorIdsByTag,
  isUrl,
} from './table-functions';
import { AlpsDescriptor, AlpsDocument } from '../parser/alps-parser';


const groupsOf = (html: string): Array<{ facet: string; tags: string[] }> =>
  [...html.matchAll(/<div class="tag-group" data-facet="([^"]*)">(.*?)<\/div>/gs)].map(m => ({
    facet: m[1],
    tags: [...m[2].matchAll(/data-tag="([^"]*)"/g)].map(t => t[1]),
  }));

describe('generateTagSelector', () => {
  it('returns nothing without tags', () => {
    expect(generateTagSelector([])).toBe('');
  });

  it('groups by the text before the first dash: registry prefixes first, other prefixes alphabetically, then tags without a dash', () => {
    const html = generateTagSelector([
      'checkout',
      'page-list',
      'zeta-b',
      'src-entity',
      'flow-purchase',
      'actor-customer',
      'client-user',
      'client-admin',
      'feature-purchase',
      'actor-admin',
      'admin-system',
      'catalog',
    ]);

    expect(groupsOf(html)).toEqual([
      { facet: 'actor', tags: ['actor-admin', 'actor-customer'] },
      { facet: 'flow', tags: ['flow-purchase'] },
      { facet: 'feature', tags: ['feature-purchase'] },
      { facet: 'src', tags: ['src-entity'] },
      { facet: 'page', tags: ['page-list'] },
      { facet: 'admin', tags: ['admin-system'] },
      { facet: 'client', tags: ['client-admin', 'client-user'] },
      { facet: 'zeta', tags: ['zeta-b'] },
      { facet: 'domain', tags: ['catalog', 'checkout'] },
    ]);
  });

  it('labels each group line', () => {
    const html = generateTagSelector(['actor-admin']);

    expect(html).toContain('<span class="tag-group-label">actor</span>');
  });

  it('orders prefixes by code unit even when their first tags sort the other way', () => {
    const html = generateTagSelector(['a-z', 'a+-x']);

    expect(groupsOf(html).map(g => g.facet)).toEqual(['a', 'a+']);
  });

  it('keeps a real domain- prefix apart from tags without a dash and sorts prefixes by code unit', () => {
    const html = generateTagSelector(['catalog', 'domain-x', 'Zeta-a', 'beta-a', 'actor-a']);

    expect(groupsOf(html)).toEqual([
      { facet: 'actor', tags: ['actor-a'] },
      { facet: 'Zeta', tags: ['Zeta-a'] },
      { facet: 'beta', tags: ['beta-a'] },
      { facet: 'domain', tags: ['domain-x'] },
      { facet: 'domain', tags: ['catalog'] },
    ]);
  });
});

const rowOf = (html: string, id: string): string => {
  const match = html.match(new RegExp(`<tr id="descriptor-${id}">.*?</tr>`, 's'));
  if (!match) throw new Error(`no row for ${id}`);
  return match[0];
};

describe('escapeHtml and isUrl', () => {
  it('escapes markup characters and treats empty values as empty text', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#039;&amp;&#039;&lt;/a&gt;');
    expect(escapeHtml(null)).toBe('');
    expect(escapeHtml(undefined)).toBe('');
  });

  it('accepts absolute URLs only', () => {
    expect(isUrl('https://schema.org/name')).toBe(true);
    expect(isUrl('#List')).toBe(false);
  });
});

describe('descriptor2table', () => {
  const longUrl = `https://example.com/${'a'.repeat(150)}`;
  const longDoc = 'd'.repeat(141);
  const descriptors: AlpsDescriptor[] = [
    { id: 'Zebra', title: 'Last by id' },
    { id: 'schemaDef', def: 'https://schema.org/addressLocality', title: 'Locality' },
    { id: 'plainDef', def: 'plain-def' },
    { id: 'longDef', def: longUrl },
    { id: 'go', type: 'safe', rt: '#List', rel: 'collection', tag: 'flow-a checkout' },
    { id: 'docString', doc: 'short doc' },
    { id: 'docObject', doc: { value: 'object doc' } },
    { id: 'docEmpty', doc: { value: '' } },
    { id: 'docLong', doc: longDoc },
    { id: 'List', descriptor: [{ href: '#go' }, { id: 'Zebra' }, { href: '#missing' }, { href: 'nohash' }, { id: 'unknown' }] },
    { id: 'Empty', descriptor: [] },
    { id: 'Dangling', descriptor: [{ href: '#nowhere' }] },
    { id: 'Odd', descriptor: [{ id: 'b-odd' }, { id: 'b-safe' }, { id: 'b-sem' }] },
    { id: 'Odd2', descriptor: [{ id: 'b-sem' }, { id: 'b-odd' }] },
    { id: 'b-odd', type: 'bogus' as any },
    { id: 'b-safe', type: 'safe' },
    { id: 'b-sem' },
    { title: 'no id' },
    { title: 'another without id' },
  ];
  const html = descriptor2table(descriptors);

  it('wraps the table in a details element that starts open', () => {
    expect(html.startsWith('<details id="semantic-descriptors" open>\n<summary><h2>Semantic Descriptors</h2></summary>')).toBe(true);
    expect(html.endsWith('</table>\n</details>')).toBe(true);
  });

  it('sorts rows by id, case-insensitively, with id-less descriptors first', () => {
    const ids = [...html.matchAll(/<tr id="descriptor-([^"]*)">/g)].map(m => m[1]);

    expect(ids).toEqual(['', '', 'b-odd', 'b-safe', 'b-sem', 'Dangling', 'docEmpty', 'docLong', 'docObject', 'docString', 'Empty', 'go', 'List', 'longDef', 'Odd', 'Odd2', 'plainDef', 'schemaDef', 'Zebra']);
  });

  it('links a URL def to its host and path, shortened, opening in a new tab', () => {
    const row = rowOf(html, 'schemaDef');

    expect(row).toContain('<a href="https://schema.org/addressLocality" target="_blank">schema.org/addressLocality</a>');
    expect(rowOf(html, 'longDef')).toContain('...</a>');
    expect(rowOf(html, 'longDef')).toContain(`data-full="${longUrl}"`);
  });

  it('keeps a quote in a def or rt inside the link it makes', () => {
    const quoted = descriptor2table([
      { id: 'a', def: 'https://x/"><img src=x onerror=alert(1)>' },
      { id: 'b', type: 'safe', rt: '#a"><img src=x onerror=alert(1)>' },
    ]);

    expect(quoted).not.toContain('<img');
    expect(rowOf(quoted, 'a')).toContain('<a href="https://x/&quot;&gt;&lt;img src=x onerror=alert(1)&gt;" target="_blank">');
    expect(rowOf(quoted, 'b')).toContain('<a href="##a&quot;&gt;&lt;img src=x onerror=alert(1)&gt;">');
  });

  it('shows a def with a scheme other than http(s) as text, not as a link', () => {
    const defs = descriptor2table([{ id: 'a', def: 'javascript:alert(1)' }, { id: 'b', def: 'urn:isbn:0451450523' }]);

    expect(rowOf(defs, 'a')).toContain('<span class="meta-tag def-tag">javascript:alert(1)</span>');
    expect(rowOf(defs, 'b')).toContain('<span class="meta-tag def-tag">urn:isbn:0451450523</span>');
    expect(defs).not.toContain('<a href="javascript');
  });

  it('shows a def that is not a URL as plain text', () => {
    expect(rowOf(html, 'plainDef')).toContain('<span class="meta-tag def-tag">plain-def</span>');
  });

  it('shows rel, rt and tags of a transition', () => {
    const row = rowOf(html, 'go');

    expect(row).toContain('<span class="meta-tag rel-tag">collection</span>');
    expect(row).toContain('>#List</a>');
    expect(row).toContain('<a href="#tag-flow-a">flow-a</a>');
    expect(row).toContain('<a href="#tag-checkout">checkout</a>');
  });

  it('reads doc from a string or an object and skips an empty doc', () => {
    expect(rowOf(html, 'docString')).toContain('doc-tag">short doc</span>');
    expect(rowOf(html, 'docObject')).toContain('doc-tag">object doc</span>');
    expect(rowOf(html, 'docEmpty')).not.toContain('meta-container');
  });

  it('makes a doc longer than 140 characters clickable with the full text', () => {
    const row = rowOf(html, 'docLong');

    expect(row).toContain('doc-tag clickable');
    expect(row).toContain(`data-full="${longDoc}"`);
    expect(row).toContain(`title="${longDoc}"`);
  });

  it('lists contained descriptors that exist, semantic before transitions', () => {
    const row = rowOf(html, 'List');

    expect(row).toContain('<a href="#Zebra">Zebra</a><br><span class="type-indicator-small safe" title="Safe"></span><a href="#go">go</a>');
    expect(row).not.toContain('missing');
    expect(row).not.toContain('unknown');
    expect(rowOf(html, 'Empty')).not.toContain('type-indicator-small');
    expect(rowOf(html, 'Dangling')).not.toContain('type-indicator-small');
  });

  it('puts a contained descriptor of an unknown type after the known ones', () => {
    const row = rowOf(html, 'Odd');

    expect(row.indexOf('>b-sem<')).toBeLessThan(row.indexOf('>b-safe<'));
    expect(row.indexOf('>b-safe<')).toBeLessThan(row.indexOf('>b-odd<'));
    const reversed = rowOf(html, 'Odd2');
    expect(reversed.indexOf('>b-sem<')).toBeLessThan(reversed.indexOf('>b-odd<'));
  });
});

describe('flattenDescriptors', () => {
  it('collects nested descriptors by id and defaults the type to semantic', () => {
    const doc: AlpsDocument = {
      alps: {
        descriptor: [
          { id: 'Home', descriptor: [{ id: 'name' }, { href: '#go' }] },
          { id: 'go', type: 'safe', rt: '#Home' },
          { title: 'anonymous' },
        ],
      },
    };

    const flat = flattenDescriptors(doc);

    expect(flat.map(d => [d.id, d.type])).toEqual([['Home', 'semantic'], ['name', 'semantic'], ['go', 'safe']]);
  });

  it('returns nothing for a profile without descriptors', () => {
    expect(flattenDescriptors({} as AlpsDocument)).toEqual([]);
    expect(flattenDescriptors({ alps: {} })).toEqual([]);
  });
});

describe('tag lookup', () => {
  const descriptors: AlpsDescriptor[] = [
    { id: 'a', tag: 'x  y' },
    { id: 'b', tag: 'y' },
    { id: 'c' },
    { tag: 'y' },
  ];

  it('extracts unique tags sorted', () => {
    expect(extractTags(descriptors)).toEqual(['x', 'y']);
  });

  it('finds the descriptor ids carrying a tag, with an empty id for an id-less descriptor', () => {
    expect(getDescriptorIdsByTag(descriptors, 'y')).toEqual(['a', 'b', '']);
    expect(getDescriptorIdsByTag(descriptors, 'none')).toEqual([]);
  });
});

describe('links', () => {
  it('extracts a single link or a list, sorted by rel, with missing fields empty', () => {
    expect(extractLinks({ alps: { link: { rel: 'tag', href: 'tags.html' } } })).toEqual([
      { rel: 'tag', href: 'tags.html', title: '' },
    ]);
    expect(
      extractLinks({ alps: { link: [{ rel: 'b', href: 'two', title: 'Two' }, { rel: 'a', href: 'one' }, {} as any] } })
    ).toEqual([
      { rel: '', href: '', title: '' },
      { rel: 'a', href: 'one', title: '' },
      { rel: 'b', href: 'two', title: 'Two' },
    ]);
  });

  it('returns nothing without links', () => {
    expect(extractLinks({ alps: {} })).toEqual([]);
    expect(extractLinks({} as AlpsDocument)).toEqual([]);
  });

  it('renders each link with its title, or its rel when untitled, escaped', () => {
    expect(generateLinksHtml([])).toBe('');
    expect(
      generateLinksHtml([
        { rel: 'tag', href: 'tags.html', title: 'Vocabulary' },
        { rel: 'a<b', href: 'x"y', title: '' },
      ])
    ).toBe(
      '<h2>Links</h2>\n<ul>\n<li><a rel="tag" href="tags.html">Vocabulary</a></li>\n<li><a rel="a&lt;b" href="x&quot;y">a&lt;b</a></li>\n</ul>'
    );
  });

  it('links only http(s), relative and fragment hrefs, and shows the others as text', () => {
    const html = generateLinksHtml([
      { rel: 'a', href: 'https://example.com/', title: 'Web' },
      { rel: 'b', href: '#top', title: 'Top' },
      { rel: 'c', href: ' JavaScript:alert(1)', title: 'Script' },
      { rel: 'd', href: 'http://[broken', title: 'Broken' },
    ]);

    expect(html).toBe(
      '<h2>Links</h2>\n<ul>\n<li><a rel="a" href="https://example.com/">Web</a></li>\n<li><a rel="b" href="#top">Top</a></li>\n<li>Script</li>\n<li>Broken</li>\n</ul>'
    );
  });

  it("shows an href that leaves for another host with the page's own scheme as text", () => {
    const hrefs = ['//evil.example/x', '/\\evil.example/x', '\\\\evil.example\\x', '\\x', ' //evil.example', '/\t/evil.example'];
    const html = generateLinksHtml(hrefs.map((href, i) => ({ rel: `r${i}`, href, title: `T${i}` })));

    expect(html).not.toContain('<a ');
    expect(generateLinksHtml([{ rel: 'p', href: '/docs/x.html', title: 'Path' }])).toContain('<a rel="p" href="/docs/x.html">');
  });
});
