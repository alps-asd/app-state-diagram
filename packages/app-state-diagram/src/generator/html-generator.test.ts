import { generateHtml } from './html-generator';
import { AlpsDocument } from '../parser/alps-parser';
import { FlowDocs, renderStoryHeading, resolveStoryHeading } from './story-heading';
import { fullViewUrl, isEmbedMode, limitEmbedShrink } from './embed-mode';
import { fitViewBoxToContent } from './diagram-fit';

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

  it('leaves 3D out and defaults to the botanical theme when the options are omitted', () => {
    expect(page({})).not.toContain('asd3d-overlay');
    expect(page({}, undefined, true)).toContain('ASD3D_THEME = "botanical"');
  });
});

describe('generateHtml descriptor table', () => {
  it('wraps the Semantic Descriptors table in an open details element', () => {
    const html = generateHtml(doc, '<svg></svg>', '', 'botanical', false);

    expect(html).toContain('<details id="semantic-descriptors" open>');
    expect(html).toContain('<summary><h2>Semantic Descriptors</h2></summary>');
    expect(html).toContain('</table>\n</details>');
  });

  it('opens the table only for a click, not when the URL state replays the hash', () => {
    const html = generateHtml(doc, '<svg></svg>', '', 'botanical', false);

    expect(html).toContain('function scrollToDescriptor(id, reveal = true)');
    expect(html.match(/scrollToDescriptor\(currentDescriptorHash, false\)/g)).toHaveLength(2);
  });

  it('reveals a hidden row when a link to it is followed', () => {
    const html = generateHtml(doc, '<svg></svg>', '', 'botanical', false);

    expect(html.match(/targetRow\.hidden = false;/g)).toHaveLength(2);
  });

  it('shows the row the URL hash names when the URL state is applied, not when a tag change redraws the diagram', () => {
    const html = generateHtml(doc, '<svg></svg>', '', 'botanical', false);

    expect(html).toContain("if (hashRow) hashRow.hidden = false;\n                scrollToDescriptor(currentDescriptorHash, false);");
    expect(html).toContain('setTimeout(() => scrollToDescriptor(currentDescriptorHash, false), 0);');
    expect(html.match(/hashRow\.hidden = false/g)).toHaveLength(1);
  });

  it('treats a hash that does not decode as no hash', () => {
    const html = generateHtml(doc, '<svg></svg>', '', 'botanical', false);

    expect(html).toContain("try {\n        return decodeURIComponent(window.location.hash.substring(1));\n    } catch (error) {\n        return '';\n    }");
  });

  it('drops the result of a diagram regeneration that a newer one superseded', () => {
    const html = generateHtml(doc, '<svg></svg>', '', 'botanical', false);

    expect(html).toContain('const regeneration = ++latestRegeneration;');
    expect(html).toContain('if (regeneration !== latestRegeneration) return;');
  });

  it('colors the diagram and marks table rows by tag only when Show selected tags only is off', () => {
    const html = generateHtml(doc, '<svg></svg>', '', 'botanical', false);

    expect(html).toContain('if (isTagOnlyMode()) return;\n        colorDiagram(false);\n        markRows(true);');
    expect(html).toContain('if (!isTagOnlyMode()) colorDiagram(true);');
    expect(html).toContain("const row = document.getElementById('descriptor-' + id);");
    expect(html).not.toContain('tr:has(a[href=');
    expect(html).toContain('markRows(false);');
  });

  it('publishes a size only when the user or the URL chose one, so an auto-chosen size is never frozen into the URL', () => {
    const html = generateHtml(doc, '<svg></svg>', '', 'botanical', false);
    const autoSelect = html.slice(html.indexOf('function autoSelectSizeMode()'), html.indexOf('async function applyUrlState'));

    expect(html).toContain("size: hasExplicitSizeMode ? getCurrentSizeMode() : '',");
    expect(autoSelect.indexOf("classList.remove('fit-width', 'half-size')")).toBeGreaterThan(autoSelect.indexOf('setTimeout('));
  });

  it('measures the diagram unfitted inside the delayed size check, so overlapping checks cannot undo each other', () => {
    const html = generateHtml(doc, '<svg></svg>', '', 'botanical', false);
    const delayed = html.slice(html.indexOf('setTimeout(() => {\n        if (hasExplicitSizeMode) return;'));
    const measure = delayed.indexOf('svgElement.getBoundingClientRect().width');

    expect(delayed.indexOf("const svgElement = document.querySelector('#svg-graph svg');")).toBeGreaterThan(-1);
    expect(delayed.indexOf("svgContainer.classList.remove('fit-width', 'half-size');")).toBeLessThan(measure);
    expect(delayed.indexOf("const svgElement = document.querySelector('#svg-graph svg');")).toBeLessThan(measure);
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

  it('reports the heading override in the URL state it publishes', () => {
    const html = generateHtml(tagged, '<svg></svg>', '');

    expect(html).toContain('title: headingOverride.title,');
    expect(html).toContain("['title', 'doc'].forEach(key => {");
  });

  it('defaults to no flows', () => {
    expect(generateHtml(tagged, '<svg></svg>', '')).toContain('const flowDocs = {};');
  });
});

describe('generateHtml diagram fit', () => {
  const html = generateHtml(doc, '<svg></svg>', '');

  it('fits the viewBox to what is drawn, on the first diagram and on each redraw', () => {
    expect(html).toContain(fitViewBoxToContent.toString());
    expect(html).toContain('fitRenderedSvg();\napplyUrlState();');
    expect(html).toContain('svgGraph.innerHTML = svgString;\n        fitRenderedSvg();');
  });

  it('fits again when the diagram is resized, so one drawn in a hidden frame is fitted once shown', () => {
    expect(html).toContain("setTimeout(() => {\n    // fits a diagram drawn while hidden once it is shown\n    new ResizeObserver(() => requestAnimationFrame(fitRenderedSvg)).observe(document.getElementById('svg-graph'));");
  });
});

describe('generateHtml embed mode', () => {
  const html = generateHtml(doc, '<svg></svg>', '', 'botanical', true);

  it('marks the page as embedded in the head, before the body renders', () => {
    const flag = html.indexOf("if (asdEmbed) document.documentElement.classList.add('asd-embed');");

    expect(html).toContain(isEmbedMode.toString());
    expect(html).toContain('const asdEmbed = isEmbedMode(window.location.search);');
    expect(flag).toBeGreaterThan(-1);
    expect(flag).toBeLessThan(html.indexOf('</head>'));
  });

  it('hides everything in the page body but the diagram', () => {
    expect(html).toContain('html.asd-embed .markdown-body > :not(#svg-container){display:none !important;}');
  });

  it('fits the diagram to the frame width whatever size mode is chosen', () => {
    const fit = 'html.asd-embed #svg-container #svg-graph svg{max-width:100% !important;width:auto !important;height:auto !important;';

    expect(html).toContain(fit);
  });

  it('stops shrinking a wide diagram at a readable size and scrolls it sideways', () => {
    expect(html).toContain(limitEmbedShrink.toString());
    expect(html).toContain('if (asdEmbed) limitEmbedShrink(svg);');
    expect(html).toContain('html.asd-embed #svg-container{overflow-x:auto;margin:0;}');
  });

  it('opens a scrolling diagram at its start whatever size the URL asks for', () => {
    expect(html).toContain("if (!asdEmbed && (normalizedSize === 'original' || normalizedSize === 'half')) {\n            centerSvgScroll();");
  });

  it('opens the full page on the clicked descriptor instead of scrolling to a hidden row', () => {
    expect(html).toContain(fullViewUrl.toString());
    expect(html).toContain("window.open(fullViewUrl(window.location.href, id), '_blank', 'noopener');\n            return;");
  });

  it('handles diagram clicks with one listener on the container, so a redraw cannot bind a link twice', () => {
    expect(html).toContain("document.getElementById('svg-graph').addEventListener('click', function(e) {");
    expect(html.match(/setupSvgEventHandlers\(\)/g)).toHaveLength(2);
  });

  it('reports the diagram height to the parent only when embedded in a frame', () => {
    expect(html).toContain('if (asdEmbed && window.parent !== window) {');
    expect(html).toContain("new ResizeObserver(() => requestAnimationFrame(() => {\n            const height = Math.ceil(svgContainer.getBoundingClientRect().height);\n            window.parent.postMessage({ type: 'diagramResized', height }, '*');");
  });

  it('leaves the 3D view out of an embedded page', () => {
    expect(html).toContain('if (!asdEmbed) {\n// ===== 3D Browse Mode =====');
  });
});
