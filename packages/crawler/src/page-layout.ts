import { parseHtml, type HtmlElementNode } from './html-parser.js';

const SKIPPED_TAGS = new Set(['head', 'script', 'style', 'template', 'noscript', 'svg']);
/** Elements nested deeper belong to the page's content (an article body, a table), not its template */
const LAYOUT_DEPTH = 8;
/** Measured on quotes/books.toscrape.com, bengo4.com and ja.wikipedia.org: one template ≥ 0.93, different ones ≤ 0.91 */
const SAME_LAYOUT_SIMILARITY = 0.92;
/**
 * Classes that name one item or a state rather than the template:
 * WordPress `post-123` / `menu-item-45`, `active` on the current menu entry.
 */
const ITEM_CLASS_RE = /\d|^(active|current|selected|open|opened|show|shown|hidden|disabled|expanded|collapsed)$|^(is|has)-|^current[-_]/i;

/** The page's element paths (`>div.container>div.row`) down to LAYOUT_DEPTH */
export function pageLayout(html: string): Set<string> {
  const paths = new Set<string>();
  const walk = (node: HtmlElementNode, path: string, depth: number) => {
    if (depth > LAYOUT_DEPTH) {
      return;
    }
    for (const child of node.children) {
      if (child.type !== 'element' || SKIPPED_TAGS.has(child.tag)) {
        continue;
      }
      // <body class> names the page itself on many sites (MediaWiki: page-Tokyo)
      const classes = child.tag === 'html' || child.tag === 'body'
        ? ''
        : (child.attrs.class ?? '').trim().split(/\s+/).filter(c => c && !ITEM_CLASS_RE.test(c)).sort().join('.');
      const childPath = `${path}>${classes ? `${child.tag}.${classes}` : child.tag}`;
      paths.add(childPath);
      walk(child, childPath, depth + 1);
    }
  };
  walk(parseHtml(html), '', 0);
  return paths;
}

export function isSameLayout(a: Set<string>, b: Set<string>): boolean {
  let shared = 0;
  for (const path of a) {
    if (b.has(path)) {
      shared++;
    }
  }
  const union = a.size + b.size - shared;
  return union === 0 || shared / union >= SAME_LAYOUT_SIMILARITY;
}
