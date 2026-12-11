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
});
