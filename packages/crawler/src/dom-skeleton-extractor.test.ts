import { DomSkeletonExtractor } from './dom-skeleton-extractor.js';
import { UrlPatternClassifier } from './url-pattern-classifier.js';

describe('DomSkeletonExtractor', () => {
  const extractor = new DomSkeletonExtractor();

  it('extracts forms accurately including 0-input forms, _method overrides, select/textarea required, labels, and submit text', () => {
    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <title>Profile &amp; Settings</title>
          <meta content="Manage your profile" name="description">
          <link rel="canonical" href="https://example.com/profile">
        </head>
        <body>
          <header><nav><a href="/">Home</a></nav></header>
          <main>
            <h1>User Profile</h1>
            <form action="/profile" method="POST">
              <h3>Edit Profile</h3>
              <input type="hidden" name="_method" value="PUT">
              <label for="display-name">Display Name</label>
              <input id="display-name" type="text" name="displayName" required>
              <select name="role" required>
                <option value="member">Member</option>
                <option value="admin">Admin</option>
              </select>
              <textarea name="bio" placeholder="Short bio" required></textarea>
              <button type="submit">Save Changes</button>
            </form>

            <form action="/logout" method="POST">
              <button type="submit">Log Out</button>
            </form>

            <button class="save-note">Save Note</button>
          </main>
          <div role="contentinfo">Footer</div>
        </body>
      </html>
    `;

    const skeleton = extractor.extract(html, 'https://example.com/profile');

    expect(skeleton.title).toBe('Profile & Settings');
    expect(skeleton.description).toBe('Manage your profile');
    expect(skeleton.canonicalUrl).toBe('https://example.com/profile');
    expect(skeleton.headings).toEqual([
      { level: 1, text: 'User Profile' },
      { level: 3, text: 'Edit Profile' },
    ]);

    expect(skeleton.forms).toHaveLength(2);

    // Form 1: form has NO id/name attr -> must NOT pick up child input's name!
    const editForm = skeleton.forms[0];
    expect(editForm.id).toBeUndefined();
    expect(editForm.method).toBe('PUT');
    expect(editForm.heading).toBe('Edit Profile');
    expect(editForm.submitText).toBe('Save Changes');
    expect(editForm.inputs).toEqual([
      {
        name: 'displayName',
        type: 'text',
        required: true,
        label: 'Display Name',
        placeholder: undefined,
      },
      {
        name: 'role',
        type: 'select',
        required: true,
        label: undefined,
        options: ['member', 'admin'],
      },
      {
        name: 'bio',
        type: 'textarea',
        required: true,
        label: undefined,
        placeholder: 'Short bio',
      },
    ]);

    // Form 2: zero-input POST form must be preserved
    const logoutForm = skeleton.forms[1];
    expect(logoutForm.action).toBe('https://example.com/logout');
    expect(logoutForm.method).toBe('POST');
    expect(logoutForm.submitText).toBe('Log Out');
    expect(logoutForm.inputs).toEqual([]);

    // Standalone button outside form
    expect(skeleton.buttons).toEqual([{ text: 'Save Note', type: 'button', action: undefined }]);

    // Landmarks including ARIA role="contentinfo" -> footer
    expect(Object.keys(skeleton.landmarks)).toEqual(
      expect.arrayContaining(['header', 'nav', 'main', 'footer'])
    );
    expect(skeleton.structure.children?.some(c => c.tag === 'main')).toBe(true);
  });

  it('names a control by its first label when two labels point at it', () => {
    const html = `<form method="post" action="/login">
      <label for="username">Username</label><input type="text" id="username" name="username">
      <label for="username">Password</label><input type="password" id="password" name="password">
    </form>`;

    const [form] = new DomSkeletonExtractor().extract(html, 'https://example.com/login').forms;

    expect(form.inputs.map(i => [i.name, i.label])).toEqual([['username', 'Username'], ['password', undefined]]);
  });

  it('treats a link with role="button" as navigation', () => {
    const html = '<a href="/topics/" role="button">News</a><a href="/items/5/delete" role="button">Delete</a>';

    const links = new DomSkeletonExtractor().extract(html, 'https://example.com/').links;

    expect(links.map(l => [l.url, l.type])).toEqual([
      ['https://example.com/topics/', 'navigation'],
      ['https://example.com/items/5/delete', 'action'],
    ]);
  });

  it('keeps a GET form whose only data is its named submit button', () => {
    const html = `<form method="get" action="/books"><button name="sort" value="price">Sort by price</button></form>
      <form method="post" action="/posts"><input name="title"><input type="submit" name="commit" value="Save"></form>`;

    const [sort, post] = new DomSkeletonExtractor().extract(html, 'https://example.com/books').forms;

    expect(sort.inputs).toEqual([{ name: 'sort', type: 'submit', required: false, label: 'Sort by price' }]);
    // A named submit beside other fields (Rails "commit") is not data of its own
    expect(post.inputs.map(i => i.name)).toEqual(['title']);
  });

  it('preserves concrete normalized link URLs, link text, action detection, and ignores comments/scripts', () => {
    const html = `
      <html><body>
        <!-- <a href="/comment-link">Comment</a> -->
        <script>const x = '<a href="/script-link">Script</a>';</script>
        <a href="/products/123?ref=nav&amp;page=2#top">iPhone 15</a>
        <a href="/products/456/delete" data-method="delete">Delete Product</a>
        <a href="https://external.org/docs">External Docs</a>
        <a href="mailto:test@example.com">Email</a>
        <a href="javascript:void(0)">Noop</a>
      </body></html>
    `;

    const skeleton = extractor.extract(html, 'https://example.com/products');

    expect(skeleton.links).toEqual([
      {
        type: 'navigation',
        url: 'https://example.com/products/123?ref=nav&page=2',
        href: 'https://example.com/products/123?ref=nav&page=2',
        text: 'iPhone 15',
        rel: undefined,
      },
      {
        type: 'action',
        url: 'https://example.com/products/456/delete',
        href: 'https://example.com/products/456/delete',
        text: 'Delete Product',
        rel: undefined,
      },
      {
        type: 'external',
        url: 'https://external.org/docs',
        href: 'https://external.org/docs',
        text: 'External Docs',
        rel: undefined,
      },
    ]);

    const classifier = new UrlPatternClassifier();
    const serialized = JSON.parse(
      extractor.serializeForAI(skeleton, { urlPattern: '/products', classifier })
    );
    expect(serialized.links).toEqual([
      { type: 'navigation', href: '/products/{id}', text: 'iPhone 15' },
      { type: 'action', href: '/products/{id}/delete', text: 'Delete Product' },
    ]);
  });

  it('extracts Schema.org types and properties from JSON-LD scripts', () => {
    const html = `
      <html><head>
        <script type="application/ld+json">
          {
            "@context": "https://schema.org",
            "@type": "Product",
            "name": "iPhone 15",
            "sku": "IP15",
            "offers": { "@type": "Offer", "price": "999" }
          }
        </script>
      </head><body><h1>iPhone 15</h1></body></html>
    `;

    const skeleton = extractor.extract(html, 'https://example.com/products/15');
    expect(skeleton.structuredData).toEqual([
      { type: 'Product', properties: ['name', 'sku', 'offers'] },
    ]);
  });

  it('ignores CSRF hidden inputs and prototype-named ARIA roles', () => {
    const html = `
      <html><body>
        <div role="constructor">Not a landmark</div>
        <form action="/orders" method="POST">
          <input type="hidden" name="authenticity_token" value="secret">
          <input type="hidden" name="_token" value="secret2">
          <input type="hidden" name="itemId" value="42">
          <button type="submit">Order</button>
        </form>
      </body></html>
    `;
    const skeleton = extractor.extract(html, 'https://example.com/checkout');
    expect(Object.keys(skeleton.landmarks)).toEqual([]);
    expect(skeleton.forms[0].inputs.map(i => i.name)).toEqual(['itemId']);
  });
});
