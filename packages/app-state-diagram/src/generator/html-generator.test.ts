import { generateHtml } from './html-generator';
import { AlpsDocument } from '../parser/alps-parser';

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
