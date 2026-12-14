/**
 * Lightweight zero-dependency HTML tokenizer and DOM tree parser.
 *
 * Handles comments, doctypes, raw-text elements (script, style, textarea, title),
 * void elements, quoted/unquoted/boolean attributes, and HTML entity decoding.
 */

export interface HtmlElementNode {
  type: 'element';
  tag: string;
  attrs: Record<string, string>;
  children: HtmlNode[];
}

export interface HtmlTextNode {
  type: 'text';
  value: string;
}

export type HtmlNode = HtmlElementNode | HtmlTextNode;

const VOID_ELEMENTS = new Set([
  'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input',
  'link', 'meta', 'param', 'source', 'track', 'wbr',
]);

const RAW_TEXT_ELEMENTS = new Set(['script', 'style', 'textarea', 'title']);

const NON_VISIBLE_TEXT_TAGS = new Set(['script', 'style', 'noscript', 'template']);

/** Elements opened below this depth become leaves, so tree walkers can recurse safely (browsers cap at 512 too). */
const MAX_NESTING_DEPTH = 512;

const NAMED_ENTITIES = new Map<string, string>([
  ['amp', '&'],
  ['lt', '<'],
  ['gt', '>'],
  ['quot', '"'],
  ['apos', "'"],
  ['nbsp', ' '],
  ['ndash', '–'],
  ['mdash', '—'],
  ['copy', '©'],
  ['reg', '®'],
  ['trade', '™'],
  ['hellip', '…'],
  ['yen', '¥'],
  ['euro', '€'],
  ['pound', '£'],
  ['cent', '¢'],
  ['laquo', '«'],
  ['raquo', '»'],
  ['lsaquo', '‹'],
  ['rsaquo', '›'],
  ['larr', '←'],
  ['rarr', '→'],
  ['uarr', '↑'],
  ['darr', '↓'],
  ['harr', '↔'],
  ['lArr', '⇐'],
  ['rArr', '⇒'],
  ['uArr', '⇑'],
  ['dArr', '⇓'],
  ['hArr', '⇔'],
  ['lsquo', '‘'],
  ['rsquo', '’'],
  ['ldquo', '“'],
  ['rdquo', '”'],
  ['bull', '•'],
  ['middot', '·'],
  ['times', '×'],
  ['divide', '÷'],
  ['deg', '°'],
]);

/**
 * Decode common named and numeric HTML entities.
 */
export function decodeHtmlEntities(input: string): string {
  if (!input || !input.includes('&')) {
    return input;
  }
  return input.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? safeFromCodePoint(code, match) : match;
    }
    if (entity.startsWith('#')) {
      const code = parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? safeFromCodePoint(code, match) : match;
    }
    const named = NAMED_ENTITIES.get(entity) ?? NAMED_ENTITIES.get(entity.toLowerCase());
    return named !== undefined ? named : match;
  });
}

function safeFromCodePoint(code: number, fallback: string): string {
  if (code < 0 || code > 0x10ffff) {
    return fallback;
  }
  try {
    return String.fromCodePoint(code);
  } catch {
    return fallback;
  }
}

/**
 * Parse an HTML string into a lightweight DOM tree rooted at a synthetic `#document` element.
 */
export function parseHtml(html: string): HtmlElementNode {
  const root: HtmlElementNode = {
    type: 'element',
    tag: '#document',
    attrs: {},
    children: [],
  };
  const stack: HtmlElementNode[] = [root];
  const openTagCounts = new Map<string, number>();
  const len = html.length;
  let pos = 0;

  while (pos < len) {
    const lt = html.indexOf('<', pos);

    if (lt === -1) {
      pushText(stack[stack.length - 1], html.slice(pos));
      break;
    }

    if (lt > pos) {
      pushText(stack[stack.length - 1], html.slice(pos, lt));
    }

    // Comment: <!-- ... -->
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      pos = end === -1 ? len : end + 3;
      continue;
    }

    // Doctype / declaration / CDATA / processing instruction: <! ... > or <? ... >
    if (html[lt + 1] === '!' || html[lt + 1] === '?') {
      if (html.startsWith('<![CDATA[', lt)) {
        const end = html.indexOf(']]>', lt + 9);
        pos = end === -1 ? len : end + 3;
      } else {
        const end = html.indexOf('>', lt + 2);
        pos = end === -1 ? len : end + 1;
      }
      continue;
    }

    // Closing tag: </tag>
    if (html[lt + 1] === '/') {
      const end = html.indexOf('>', lt + 2);
      if (end === -1) {
        break;
      }
      const closeTag = html.slice(lt + 2, end).trim().toLowerCase();
      // Stray closing tags must not scan the stack: thousands of them would make parsing quadratic
      if (openTagCounts.get(closeTag)) {
        let top = stack.length - 1;
        while (stack[top].tag !== closeTag) {
          top--;
        }
        for (let i = stack.length - 1; i >= top; i--) {
          openTagCounts.set(stack[i].tag, openTagCounts.get(stack[i].tag)! - 1);
        }
        stack.length = top;
      }
      pos = end + 1;
      continue;
    }

    // Opening tag: <tagName ...> (HTML tag names must start with an ASCII letter)
    const nameStart = lt + 1;
    let nameEnd = nameStart;
    if (nameStart < len && /[a-zA-Z]/.test(html[nameStart])) {
      nameEnd = nameStart + 1;
      while (nameEnd < len && /[a-zA-Z0-9:-]/.test(html[nameEnd])) {
        nameEnd++;
      }
    }

    if (nameEnd === nameStart) {
      // Stray '<' character in text
      pushText(stack[stack.length - 1], '<');
      pos = lt + 1;
      continue;
    }

    const tag = html.slice(nameStart, nameEnd).toLowerCase();
    const { attrs, selfClosing, nextPos } = parseAttributes(html, nameEnd);
    pos = nextPos;

    const element: HtmlElementNode = {
      type: 'element',
      tag,
      attrs,
      children: [],
    };
    stack[stack.length - 1].children.push(element);

    const atDepthLimit = stack.length > MAX_NESTING_DEPTH;
    // A hidden element at the depth limit cannot hold child elements, so its content stays inside it as raw text
    const isRawText = RAW_TEXT_ELEMENTS.has(tag) || (atDepthLimit && NON_VISIBLE_TEXT_TAGS.has(tag));
    if (isRawText && !selfClosing) {
      const closeRe = new RegExp(`</${tag}\\s*>`, 'gi');
      closeRe.lastIndex = pos;
      const closeMatch = closeRe.exec(html);
      if (closeMatch) {
        const rawText = html.slice(pos, closeMatch.index);
        if (rawText) {
          element.children.push({
            type: 'text',
            value: tag === 'title' || tag === 'textarea' ? decodeHtmlEntities(rawText) : rawText,
          });
        }
        pos = closeMatch.index + closeMatch[0].length;
      } else {
        const rawText = html.slice(pos);
        if (rawText) {
          element.children.push({ type: 'text', value: rawText });
        }
        pos = len;
      }
      continue;
    }

    if (!selfClosing && !VOID_ELEMENTS.has(tag) && !atDepthLimit) {
      stack.push(element);
      openTagCounts.set(tag, (openTagCounts.get(tag) ?? 0) + 1);
    }
  }

  return root;
}

function pushText(parent: HtmlElementNode, raw: string): void {
  if (!raw) {
    return;
  }
  const decoded = decodeHtmlEntities(raw);
  const last = parent.children[parent.children.length - 1];
  if (last && last.type === 'text') {
    last.value += decoded;
    return;
  }
  parent.children.push({
    type: 'text',
    value: decoded,
  });
}

function parseAttributes(
  html: string,
  startPos: number
): { attrs: Record<string, string>; selfClosing: boolean; nextPos: number } {
  const attrs: Record<string, string> = {};
  const len = html.length;
  let pos = startPos;
  let selfClosing = false;

  while (pos < len) {
    // Skip whitespace
    while (pos < len && /\s/.test(html[pos])) {
      pos++;
    }
    if (pos >= len) {
      break;
    }

    const ch = html[pos];
    if (ch === '>') {
      pos++;
      break;
    }
    if (ch === '/' && html[pos + 1] === '>') {
      selfClosing = true;
      pos += 2;
      break;
    }
    if (ch === '/') {
      pos++;
      continue;
    }

    // Read attribute name
    const attrStart = pos;
    while (pos < len && !/[\s=/>]/.test(html[pos])) {
      pos++;
    }
    const attrName = html.slice(attrStart, pos).toLowerCase();
    if (!attrName) {
      pos++;
      continue;
    }

    while (pos < len && /\s/.test(html[pos])) {
      pos++;
    }

    if (html[pos] === '=') {
      pos++;
      while (pos < len && /\s/.test(html[pos])) {
        pos++;
      }

      let value = '';
      const quote = html[pos];
      if (quote === '"' || quote === "'") {
        pos++;
        const valStart = pos;
        const closeIdx = html.indexOf(quote, pos);
        if (closeIdx === -1) {
          value = html.slice(valStart);
          pos = len;
        } else {
          value = html.slice(valStart, closeIdx);
          pos = closeIdx + 1;
        }
      } else {
        const valStart = pos;
        while (pos < len && !/[\s>]/.test(html[pos])) {
          pos++;
        }
        value = html.slice(valStart, pos);
      }

      attrs[attrName] = decodeHtmlEntities(value);
    } else {
      // Boolean attribute (e.g., required, disabled)
      attrs[attrName] = '';
    }
  }

  return { attrs, selfClosing, nextPos: pos };
}

/**
 * Find all element nodes matching a predicate (depth-first pre-order).
 * Skips descending into `<template>` and `<noscript>` by default.
 */
export function findElements(
  root: HtmlElementNode,
  predicate: (el: HtmlElementNode) => boolean,
  options: { includeTemplates?: boolean } = {}
): HtmlElementNode[] {
  const results: HtmlElementNode[] = [];

  const visit = (node: HtmlElementNode) => {
    for (const child of node.children) {
      if (child.type !== 'element') {
        continue;
      }
      if (!options.includeTemplates && (child.tag === 'template' || child.tag === 'noscript')) {
        continue;
      }
      if (predicate(child)) {
        results.push(child);
      }
      visit(child);
    }
  };

  visit(root);
  return results;
}

/**
 * Extract normalized visible text content from a node.
 */
export function getTextContent(node: HtmlNode): string {
  if (node.type === 'text') {
    return node.value;
  }
  if (NON_VISIBLE_TEXT_TAGS.has(node.tag)) {
    return '';
  }
  const parts: string[] = [];
  for (const child of node.children) {
    parts.push(getTextContent(child));
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}
