/**
 * Flow entries of an ALPS tag vocabulary (docs/tag-vocabulary.md), read at
 * generation time so a flow's title and description can head its filtered view.
 *
 * The scanners below walk the text with indexOf and never backtrack, so a
 * hostile vocabulary costs time linear in its size.
 */

import * as fs from 'fs';
import type { AlpsDocument } from '../parser/alps-parser';
import { MAX_EXTERNAL_DOC_BYTES, resolveSafeLocalPath } from '../resolver/doc-inliner';
import type { FlowDocs } from './story-heading';

const REMOTE_HREF = /^[a-z][a-z0-9+.-]*:/i;
const ID_ATTRIBUTE = /(?:^|\s)id\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;
const ROLE_ATTRIBUTE = /(?:^|\s)data-role\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i;
const BLOCK_TAG = /^<\/?(?:p|br|div|li|ul|ol|dl|dd|dt|h[1-6])(?![a-z0-9])/i;
const DD_OPEN = /\s*<dd(?![a-z0-9])[^>]*>/iy;

const ENTITIES: Record<string, string> = {
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#x27;': "'",
  '&nbsp;': ' ',
};

function stripComments(html: string): string {
  let out = '';
  let pos = 0;
  for (;;) {
    const start = html.indexOf('<!--', pos);
    if (start < 0) return out + html.slice(pos);
    out += html.slice(pos, start);
    const end = html.indexOf('-->', start + 4);
    if (end < 0) return out;
    pos = end + 3;
  }
}

function stripTags(html: string): string {
  let out = '';
  let pos = 0;
  for (;;) {
    const lt = html.indexOf('<', pos);
    if (lt < 0) return out + html.slice(pos);
    out += html.slice(pos, lt);
    const gt = html.indexOf('>', lt + 1);
    if (gt < 0) return out + html.slice(lt);
    out += BLOCK_TAG.test(html.slice(lt, gt + 1)) ? ' ' : '';
    pos = gt + 1;
  }
}

function plainText(html: string): string {
  return stripTags(html)
    .replace(/&(?:lt|gt|quot|#39|#x27|nbsp);/g, entity => ENTITIES[entity])
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function findTag(html: string, name: string, from: number): number {
  const needle = '<' + name;
  for (let at = html.indexOf(needle, from); at >= 0; at = html.indexOf(needle, at + 1)) {
    if (/[\s>/]/.test(html.charAt(at + needle.length))) return at;
  }
  return -1;
}

function attribute(pattern: RegExp, attributes: string): string | undefined {
  const match = attributes.match(pattern);
  return match ? (match[1] ?? match[2] ?? match[3]) : undefined;
}

interface DdParts {
  description: string;
  goal: string;
  evidence: string;
}

function splitDd(dd: string): DdParts {
  const roles: Record<string, string> = {};
  let rest = '';
  let pos = 0;
  for (;;) {
    const open = findTag(dd, 'p', pos);
    const openEnd = open < 0 ? -1 : dd.indexOf('>', open);
    if (openEnd < 0) {
      rest += dd.slice(pos);
      break;
    }
    const role = attribute(ROLE_ATTRIBUTE, dd.slice(open + 2, openEnd));
    if (role !== 'goal' && role !== 'evidence') {
      rest += dd.slice(pos, openEnd + 1);
      pos = openEnd + 1;
      continue;
    }
    const close = dd.indexOf('</p>', openEnd + 1);
    if (close < 0) {
      rest += dd.slice(pos);
      break;
    }
    rest += dd.slice(pos, open);
    roles[role] ??= plainText(dd.slice(openEnd + 1, close));
    pos = close + 4;
  }
  return { description: plainText(rest), goal: roles.goal ?? '', evidence: roles.evidence ?? '' };
}

/** The vocabulary file the profile links as rel="tag", or announces with an ext element; null for a remote or absent one. */
export function vocabularyHref(alpsData: AlpsDocument): string | null {
  const link = alpsData.alps?.link;
  const links = Array.isArray(link) ? link : link ? [link] : [];
  const ext = alpsData.alps?.ext;
  const href =
    links.find(l => l.rel === 'tag' && l.href)?.href ??
    (Array.isArray(ext) ? ext : []).find(e => e?.id === 'tag-vocabulary' && e.href)?.href;
  if (!href || REMOTE_HREF.test(href)) return null;
  return href.split('#')[0] || null;
}

/** flow-* entries of vocabulary HTML: the dt text is the title, the dd carries description, goal and evidence. */
export function parseFlowDocs(html: string): FlowDocs {
  const text = stripComments(html);
  const flows: FlowDocs = {};
  let pos = 0;
  let ddCloses = true;
  for (;;) {
    const open = findTag(text, 'dt', pos);
    const openEnd = open < 0 ? -1 : text.indexOf('>', open);
    const close = openEnd < 0 ? -1 : text.indexOf('</dt>', openEnd + 1);
    if (close < 0) break;
    pos = close + 5;
    const id = attribute(ID_ATTRIBUTE, text.slice(open + 3, openEnd));
    if (!id || !id.startsWith('flow-')) continue;

    let dd: DdParts = { description: '', goal: '', evidence: '' };
    DD_OPEN.lastIndex = pos;
    const ddOpen = ddCloses ? DD_OPEN.exec(text) : null;
    if (ddOpen) {
      const ddStart = pos + ddOpen[0].length;
      const ddEnd = text.indexOf('</dd>', ddStart);
      if (ddEnd < 0) {
        ddCloses = false;
      } else {
        dd = splitDd(text.slice(ddStart, ddEnd));
      }
    }
    flows[id] = { title: plainText(text.slice(openEnd + 1, close)), ...dd };
  }
  return flows;
}

/** The linked vocabulary's flows; none when it is not a readable file inside the profile's directory. */
export function loadFlowDocs(alpsData: AlpsDocument, basePath: string): FlowDocs {
  const href = vocabularyHref(alpsData);
  const file = href ? resolveSafeLocalPath(basePath, href) : undefined;
  if (!file) return {};
  try {
    if (!fs.statSync(file).isFile() || fs.statSync(file).size > MAX_EXTERNAL_DOC_BYTES) return {};
    return parseFlowDocs(fs.readFileSync(file, 'utf-8'));
  } catch {
    return {};
  }
}
