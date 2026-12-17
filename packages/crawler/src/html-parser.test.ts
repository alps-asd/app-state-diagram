import { parseHtml, findElements, getTextContent, decodeHtmlEntities } from './html-parser.js';

describe('html-parser', () => {
  it('decodes named and numeric HTML entities', () => {
    expect(decodeHtmlEntities('A &amp; B &lt;tag&gt; &quot;hi&quot; &#39;ok&#x21;')).toBe(
      'A & B <tag> "hi" \'ok!'
    );
  });

  it('ignores HTML comments and does not parse tags inside scripts or styles', () => {
    const html = `
      <!DOCTYPE html>
      <html>
        <body>
          <!-- <a href="/commented-out">Fake Link</a> -->
          <script>const html = '<a href="/from-script">Script Link</a>';</script>
          <style>.a::before { content: "<form action='/fake'>"; }</style>
          <a href="/real?a=1&amp;b=2">Real &amp; Visible</a>
        </body>
      </html>
    `;
    const doc = parseHtml(html);
    const links = findElements(doc, el => el.tag === 'a');
    expect(links).toHaveLength(1);
    expect(links[0].attrs.href).toBe('/real?a=1&b=2');
    expect(getTextContent(links[0])).toBe('Real & Visible');
  });

  it('handles boolean attributes, unquoted attributes, and > inside quoted attributes', () => {
    const html = `<form action=/submit data-expr="a > b"><input name="email" type="email" required></form>`;
    const doc = parseHtml(html);
    const forms = findElements(doc, el => el.tag === 'form');
    expect(forms).toHaveLength(1);
    expect(forms[0].attrs.action).toBe('/submit');
    expect(forms[0].attrs['data-expr']).toBe('a > b');

    const inputs = findElements(forms[0], el => el.tag === 'input');
    expect(inputs).toHaveLength(1);
    expect('required' in inputs[0].attrs).toBe(true);
  });

  it('skips template and noscript subtrees by default', () => {
    const html = `
      <main>
        <template><form action="/tpl"><input name="x"></form></template>
        <noscript><a href="/nojs">No JS</a></noscript>
        <a href="/live">Live</a>
      </main>
    `;
    const doc = parseHtml(html);
    expect(findElements(doc, el => el.tag === 'form')).toHaveLength(0);
    expect(findElements(doc, el => el.tag === 'a').map(a => a.attrs.href)).toEqual(['/live']);
  });

  it('closes back to the nearest open tag of the same name and ignores stray closing tags', () => {
    const doc = parseHtml('<div><p>a<div>b</div></span>c</p></div><a href="/x">x</a>');

    expect(doc.children.map(c => (c.type === 'element' ? c.tag : 'text'))).toEqual(['div', 'a']);
    const [outer] = findElements(doc, el => el.tag === 'div');
    expect(getTextContent(outer)).toBe('a b c');
  });

  it('parses unclosed tags followed by stray closing tags without rescanning the open elements', () => {
    // Scanning the open elements for every closing tag would take minutes at this size
    const doc = parseHtml('<a href="/x">'.repeat(200_000) + '</b>'.repeat(200_000));

    expect(findElements(doc, el => el.tag === 'a')).toHaveLength(200_000);
  });

  it('caps nesting depth so deeply nested markup can be walked recursively', () => {
    const doc = parseHtml('<div>'.repeat(5000) + '<a href="/deep">deep</a>');

    expect(findElements(doc, el => el.tag === 'a')).toHaveLength(1);
    expect(getTextContent(doc)).toBe('deep');
  });

  it('keeps template content hidden at the depth cap', () => {
    const doc = parseHtml(`${'<div>'.repeat(600)}<template><a href="/hidden">Hidden</a></template><a href="/live">Live</a>`);

    expect(findElements(doc, el => el.tag === 'a').map(a => a.attrs.href)).toEqual(['/live']);
    expect(getTextContent(doc)).toBe('Live');
  });

  it('decodes arrows and typographic quotes used in pagination and titles', () => {
    expect(decodeHtmlEntities('Next &rarr; &larr; Previous &ldquo;quote&rdquo;')).toBe('Next → ← Previous “quote”');
    expect(decodeHtmlEntities('&lArr; &rArr; &hArr;')).toBe('⇐ ⇒ ⇔');
  });

  it('does not resolve Object.prototype properties as HTML entities and decodes &yen;', () => {
    expect(decodeHtmlEntities('&constructor; &toString; &yen;100')).toBe('&constructor; &toString; ¥100');
  });

  it('treats <3 in text as literal text rather than an HTML tag', () => {
    const doc = parseHtml('<p>We <3 ALPS &amp; <a href="/docs">docs</a></p>');
    expect(findElements(doc, el => el.tag === 'a').map(a => a.attrs.href)).toEqual(['/docs']);
    expect(getTextContent(doc)).toContain('<3 ALPS');
  });
});
