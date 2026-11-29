import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { loadFlowDocs, parseFlowDocs, vocabularyHref } from './flow-vocabulary';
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
});
