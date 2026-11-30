import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadFlowDocs, parseFlowDocs, vocabularyHref } from './flow-vocabulary';
import { MAX_EXTERNAL_DOC_BYTES } from '../resolver/doc-inliner';
import { AlpsDocument } from '../parser/alps-parser';

const vocabulary = `
<section data-facet="actor"><dl><dt id="actor-customer">Customer</dt><dd>A shopper.</dd></dl></section>
<section data-facet="flow"><dl>
  <dt id="flow-purchase" data-actor="customer">Customer <em>purchase</em></dt>
  <dd>
    A customer finds a product &amp; orders it, &lt;fast&gt;.
    <p data-role="goal">Order <b>recorded</b>.</p>
    <p data-role='evidence'>Order number shown.</p>
  </dd>
  <dt data-x="1" id='flow-quote'>Quoted ids</dt>
  <dt id="flow-no-description">No description</dt>
  <dt>No id</dt><dd>skipped</dd>
</dl></section>`;

describe('parseFlowDocs', () => {
  const flows = parseFlowDocs(vocabulary);

  it('reads only flow-* entries', () => {
    expect(Object.keys(flows)).toEqual(['flow-purchase', 'flow-quote', 'flow-no-description']);
  });

  it('takes the title from the dt and splits the dd into description, goal and evidence as plain text', () => {
    expect(flows['flow-purchase']).toEqual({
      title: 'Customer purchase',
      description: 'A customer finds a product & orders it, <fast>.',
      goal: 'Order recorded.',
      evidence: 'Order number shown.',
    });
  });

  it('accepts single-quoted ids and entries without a dd', () => {
    expect(flows['flow-quote']).toEqual({ title: 'Quoted ids', description: '', goal: '', evidence: '' });
    expect(flows['flow-no-description'].title).toBe('No description');
  });

  it('keeps a script in the vocabulary as inert text', () => {
    const evil = parseFlowDocs('<dt id="flow-x"><script>alert(1)</script>T</dt><dd>&lt;script&gt;x&lt;/script&gt;</dd>');

    expect(evil['flow-x'].title).toBe('alert(1)T');
    expect(evil['flow-x'].description).toBe('<script>x</script>');
  });
});

describe('parseFlowDocs edge cases', () => {
  it('ignores commented-out entries and reads an attribute named id, not data-id', () => {
    const flows = parseFlowDocs(
      '<!-- <dt id="flow-old">Old</dt><dd>gone</dd> --><dt data-id="flow-wrong" id="flow-right">Right</dt><dd>d</dd><!-- unterminated'
    );

    expect(Object.keys(flows)).toEqual(['flow-right']);
  });

  it('accepts unquoted data-role and keeps the first paragraph of a role', () => {
    const flows = parseFlowDocs(
      '<dt id=flow-a>A</dt><dd>text <p data-role=goal>first</p><p data-role="goal">second</p><p data-role="other">kept</p><p>plain</p></dd>'
    );

    expect(flows['flow-a']).toEqual({ title: 'A', description: 'text kept plain', goal: 'first', evidence: '' });
  });

  it('keeps going when a dd, a role paragraph or a tag is left open', () => {
    expect(parseFlowDocs('<dt id="flow-a">A</dt><dd>unclosed <p data-role="goal">g</p>')['flow-a'].description).toBe('');
    expect(parseFlowDocs('<dt id="flow-a">A</dt><dd>text <p data-role="goal">never closed</dd>')['flow-a']).toEqual({
      title: 'A',
      description: 'text never closed',
      goal: '',
      evidence: '',
    });
    expect(parseFlowDocs('<dt id="flow-a">A</dt><dd>x <p data-role="goal"</dd>')['flow-a'].description).toBe('x <p data-role="goal"');
    expect(parseFlowDocs('<dt id="flow-a">A <b</dt>')['flow-a'].title).toBe('A <b');
    expect(parseFlowDocs('<dt id="flow-a">A</dt><dd>one</dd><dt id="flow-b">B</dt><dd>two<dt id="flow-c">C</dt><dd>three')).toMatchObject({
      'flow-a': { description: 'one' },
      'flow-b': { description: '' },
      'flow-c': { description: '' },
    });
  });

  it('reads tags and attributes in any letter case', () => {
    const flows = parseFlowDocs(
      `<DT ID='flow-a'>A</DT><DD>desc <P DATA-ROLE="Goal">G</P><p data-role=EVIDENCE>E</P></DD><dt id="flow-b">B</DT><dd>two</DD>`
    );

    expect(flows).toEqual({
      'flow-a': { title: 'A', description: 'desc', goal: 'G', evidence: 'E' },
      'flow-b': { title: 'B', description: 'two', goal: '', evidence: '' },
    });
  });

  it('does not read an id= that sits inside a quoted attribute value with a leading space', () => {
    expect(Object.keys(parseFlowDocs('<dt data-note=" id=flow-wrong" id="flow-right">Right</dt>'))).toEqual(['flow-right']);
  });

  it('takes the id attribute, not an id= inside another attribute value, and does not parse a dt nested in a dd', () => {
    const flows = parseFlowDocs(
      '<dt title="see id=flow-evil here" id="flow-real">Real</dt><dd>outer <dt id="flow-nested">Nested</dt><dd>inner</dd> tail</dd>'
    );

    expect(Object.keys(flows)).toEqual(['flow-real']);
  });

  it('keeps the text on either side of a role paragraph apart', () => {
    const flows = parseFlowDocs(
      '<dt id="flow-a">A</dt><dd>before<p data-role="goal">g</p>after<p data-role="evidence">e</p>tail</dd>'
    );

    expect(flows['flow-a'].description).toBe('before after tail');
  });

  it('does not mistake tags that only start with dt or p for them', () => {
    const flows = parseFlowDocs('<dtx id="flow-no">No</dtx><dt id="flow-a">A</dt><dd><pre>code</pre> text <p data-role="goal">g</p></dd>');

    expect(flows).toEqual({ 'flow-a': { title: 'A', description: 'code text', goal: 'g', evidence: '' } });
  });

  it('parses a hostile vocabulary in linear time', () => {
    const size = 400_000;
    const hostile = [
      '<dt '.repeat(size / 4),
      '<dt id="flow-x">' + '<'.repeat(size),
      '<dt id="flow-y">y</dt><dd>' + '<p '.repeat(size / 3),
      '<dt id="flow-a">a</dt><dd>x'.repeat(size / 26) + '</dd>',
    ];
    const started = Date.now();

    hostile.forEach(html => parseFlowDocs(html));

    expect(Date.now() - started).toBeLessThan(2000);
  });
});

describe('vocabularyHref', () => {
  const profile = (alps: AlpsDocument['alps']): AlpsDocument => ({ alps });

  it('reads the rel="tag" link, as a list or a single object', () => {
    expect(vocabularyHref(profile({ link: [{ rel: 'describedby', href: 'other.html' }, { rel: 'tag', href: 'tags.html' }] }))).toBe('tags.html');
    expect(vocabularyHref(profile({ link: { rel: 'tag', href: 'docs/tags.html' } }))).toBe('docs/tags.html');
  });

  it('falls back to the tag-vocabulary ext element', () => {
    expect(vocabularyHref(profile({ ext: [{ id: 'other', href: 'x' }, { id: 'tag-vocabulary', href: 'tags.html' }] }))).toBe('tags.html');
  });

  it('prefers the link and drops a fragment', () => {
    expect(vocabularyHref(profile({ link: [{ rel: 'tag', href: 'a.html#flow-x' }], ext: [{ id: 'tag-vocabulary', href: 'b.html' }] }))).toBe('a.html');
  });

  it('ignores an ext that is not a list and entries that are not objects', () => {
    expect(vocabularyHref(profile({ ext: { id: 'tag-vocabulary', href: 'tags.html' } as any }))).toBeNull();
    expect(vocabularyHref(profile({ ext: [null as any, { id: 'tag-vocabulary', href: 'tags.html' }] }))).toBe('tags.html');
  });

  it('ignores a href that is not a string', () => {
    expect(vocabularyHref(profile({ link: [{ rel: 'tag', href: 123 as any }] }))).toBeNull();
    expect(vocabularyHref(profile({ ext: [{ id: 'tag-vocabulary', href: {} as any }] }))).toBeNull();
  });

  it('returns null for a remote vocabulary, a link without href, or none', () => {
    expect(vocabularyHref(profile({ link: [{ rel: 'tag', href: 'https://example.com/tags.html' }] }))).toBeNull();
    expect(vocabularyHref(profile({ link: [{ rel: 'tag', href: '' }] }))).toBeNull();
    expect(vocabularyHref(profile({ link: [{ rel: 'tag', href: '#frag' }] }))).toBeNull();
    expect(vocabularyHref(profile({}))).toBeNull();
    expect(vocabularyHref({} as AlpsDocument)).toBeNull();
  });
});

describe('loadFlowDocs', () => {
  let dir: string;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asd-flow-'));
    fs.writeFileSync(path.join(dir, 'tags.html'), vocabulary);
    fs.mkdirSync(path.join(dir, 'folder'));
    fs.writeFileSync(path.join(dir, 'huge.html'), '<dt id="flow-x">x</dt>' + ' '.repeat(MAX_EXTERNAL_DOC_BYTES));
    fs.mkdirSync(path.join(dir, 'profile'));
    fs.writeFileSync(path.join(dir, 'outside.html'), vocabulary);
    fs.symlinkSync(path.join(dir, 'outside.html'), path.join(dir, 'profile', 'link.html'));
  });
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }));

  const linking = (href: string): AlpsDocument => ({ alps: { link: [{ rel: 'tag', href }] } });

  it('reads the vocabulary next to the profile', () => {
    expect(Object.keys(loadFlowDocs(linking('tags.html'), dir))).toEqual(['flow-purchase', 'flow-quote', 'flow-no-description']);
  });

  it('finds none when the file is missing, a directory, remote, or not linked', () => {
    expect(loadFlowDocs(linking('missing.html'), dir)).toEqual({});
    expect(loadFlowDocs(linking('folder'), dir)).toEqual({});
    expect(loadFlowDocs(linking('https://example.com/tags.html'), dir)).toEqual({});
    expect(loadFlowDocs({ alps: {} }, dir)).toEqual({});
  });

  it('finds none for a file over the size cap', () => {
    expect(loadFlowDocs(linking('huge.html'), dir)).toEqual({});
  });

  it('stays inside the profile directory: parent paths, absolute paths and symlinks out are not read', () => {
    const profileDir = path.join(dir, 'profile');

    expect(loadFlowDocs(linking('../outside.html'), profileDir)).toEqual({});
    expect(loadFlowDocs(linking(path.join(dir, 'outside.html')), profileDir)).toEqual({});
    expect(loadFlowDocs(linking('link.html'), profileDir)).toEqual({});
  });
});
