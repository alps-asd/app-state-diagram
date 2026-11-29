import { generateHtml } from './html-generator';
import { AlpsDocument } from '../parser/alps-parser';
import { FlowDocs, renderStoryHeading, resolveStoryHeading } from './story-heading';

const doc: AlpsDocument = {
  alps: {
    title: 'Test Profile',
    descriptor: [
      { id: 'Home' },
      { id: 'goHome', type: 'safe', rt: '#Home' }
    ]
  }
};

describe('generateHtml 3D branching', () => {
  it('omits all 3D markers when enable3d is false', () => {
    const html = generateHtml(doc, '<svg></svg>', '', 'botanical', false);

    expect(html).not.toContain('asd3d-overlay');
    expect(html).not.toContain('asd3dScript');
    expect(html).not.toContain('ASD3D_THEME');
  });

  it('embeds the overlay and script but no 2D entry button when enable3d is true', () => {
    const html = generateHtml(doc, '<svg></svg>', '', 'botanical', true);

    expect(html).not.toContain('asd3d-open');
    expect(html).toContain('id="asd3d-overlay"');
    expect(html).toContain('ASD3D_THEME');
    expect(html).toContain('3D Browse Mode');
  });

  it('whitelists the theme: unknown names fall back to botanical', () => {
    const html = generateHtml(doc, '<svg></svg>', '', 'not-a-theme', true);

    expect(html).toContain('ASD3D_THEME = "botanical"');
    expect(html).not.toContain('ASD3D_THEME = "not-a-theme"');
  });

  it('accepts the cosmos theme', () => {
    const html = generateHtml(doc, '<svg></svg>', '', 'cosmos', true);

    expect(html).toContain('ASD3D_THEME = "cosmos"');
  });

  it('escapes the profile title inside the 3D overlay', () => {
    const evil: AlpsDocument = {
      alps: {
        title: '"><script>alert(1)</script>',
        descriptor: [{ id: 'Home' }]
      }
    };
    const html = generateHtml(evil, '<svg></svg>', '', 'botanical', true);

    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>alert(1)</script>');
  });
});

describe('generateHtml tag selector', () => {
  const tagged: AlpsDocument = {
    alps: {
      title: 'Tagged',
      descriptor: [
        { id: 'Home', tag: 'actor-customer checkout' },
        { id: 'goHome', type: 'safe', rt: '#Home', tag: 'flow-buy' }
      ]
    }
  };

  it('puts "Show selected tags only" on its own row after the tag groups', () => {
    const html = generateHtml(tagged, '<svg></svg>', '', 'botanical', false);
    const tagsRow = html.indexOf('class="selector-row tag-selector-row"');
    const lastGroup = html.lastIndexOf('class="tag-group"');
    const tagOnlyRow = html.indexOf('class="selector-row tag-only-row"');
    const tagOnlyInput = html.indexOf('id="tag-only-mode"');

    expect(tagsRow).toBeGreaterThan(-1);
    expect(tagOnlyRow).toBeGreaterThan(lastGroup);
    expect(tagOnlyInput).toBeGreaterThan(tagOnlyRow);
    expect(html.slice(tagsRow, tagOnlyRow)).not.toContain('tag-only-mode');
  });

  it('omits the tag controls when no descriptor has a tag', () => {
    const html = generateHtml(doc, '<svg></svg>', '', 'botanical', false);

    expect(html).not.toContain('id="tag-only-mode"');
  });
});

describe('generateHtml header', () => {
  const page = (alps: AlpsDocument['alps'], ...rest: [theme?: string, enable3d?: boolean]): string =>
    generateHtml({ alps }, '<svg></svg>', '', ...rest);

  it('falls back to a generic title for a profile without one', () => {
    const html = page({ descriptor: [] });

    expect(html).toContain('<title>ALPS Profile</title>');
    expect(html).toContain('<h1>ALPS Profile</h1>');
  });

  it('shows a doc given as a string or as an object with a value, escaped', () => {
    expect(page({ doc: 'plain <b>doc</b>' })).toContain('<p>plain &lt;b&gt;doc&lt;/b&gt;</p>');
    expect(page({ doc: { format: 'text', value: 'object doc' } })).toContain('<p>object doc</p>');
  });

  it('shows an empty paragraph when there is no doc text', () => {
    expect(page({})).toContain('<h1>ALPS Profile</h1>\n<p></p>');
    expect(page({ doc: { format: 'text', value: '' } })).toContain('<h1>ALPS Profile</h1>\n<p></p>');
  });

  it('embeds 3D with the botanical theme when the options are omitted, and leaves it out when asked', () => {
    expect(page({})).toContain('id="asd3d-overlay"');
    expect(page({})).toContain('ASD3D_THEME = "botanical"');
    expect(page({}, undefined, false)).not.toContain('asd3d-overlay');
  });
});

describe('generateHtml descriptor table', () => {
  it('wraps the Semantic Descriptors table in an open details element', () => {
    const html = generateHtml(doc, '<svg></svg>', '', 'botanical', false);

    expect(html).toContain('<details id="descriptor-table" open>');
    expect(html).toContain('<summary>Semantic Descriptors</summary>');
    expect(html).toContain('</table>\n</details>');
  });

  it('embeds the diagram filter functions the page calls', () => {
    const html = generateHtml(doc, '<svg></svg>', '', 'botanical', false);

    expect(html).toContain('function collectVisibleDiagram(');
    expect(html).toContain('function collectStoryDescriptorIds(');
    expect(html).toContain('function findSourceStatesForTransition(');
  });
});

describe('generateHtml story heading', () => {
  const flowDocs: FlowDocs = {
    'flow-buy': { title: 'Buy', description: 'A customer orders.', goal: 'Order recorded.', evidence: 'Number shown.' },
  };
  const tagged: AlpsDocument = {
    alps: { title: 'Shop', descriptor: [{ id: 'Home', tag: 'flow-buy' }, { id: 'go', type: 'safe', rt: '#Home' }] },
  };

  it('has a hidden heading section above the diagram', () => {
    const html = generateHtml(tagged, '<svg></svg>', '', 'botanical', false, flowDocs);

    expect(html.indexOf('<section id="story-heading" hidden>')).toBeGreaterThan(-1);
    expect(html.indexOf('id="story-heading"')).toBeLessThan(html.indexOf('id="svg-container"'));
  });

  it('embeds the vocabulary flows and the functions that resolve and render the heading', () => {
    const html = generateHtml(tagged, '<svg></svg>', '', 'botanical', false, flowDocs);

    expect(html).toContain(`const flowDocs = ${JSON.stringify(flowDocs)};`);
    expect(html).toContain(resolveStoryHeading.toString());
    expect(html).toContain(renderStoryHeading.toString());
  });

  it('cannot be broken out of its script by vocabulary text', () => {
    const evil: FlowDocs = { 'flow-buy': { title: '</script><script>alert(1)</script>', description: '', goal: '', evidence: '' } };
    const html = generateHtml(tagged, '<svg></svg>', '', 'botanical', false, evil);

    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('\\u003c/script\\u003e');
  });

  it('defaults to no flows', () => {
    expect(generateHtml(tagged, '<svg></svg>', '')).toContain('const flowDocs = {};');
  });
});
