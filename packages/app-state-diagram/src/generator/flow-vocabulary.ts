/**
 * Flow entries of an ALPS tag vocabulary (docs/tag-vocabulary.md), read at
 * generation time so a flow's title and description can head its filtered view.
 */

import * as fs from 'fs';
import * as path from 'path';
import type { AlpsDocument } from '../parser/alps-parser';
import type { FlowDocs } from './story-heading';

const REMOTE_HREF = /^[a-z][a-z0-9+.-]*:/i;
const ENTRY = /<dt\b([^>]*)>([\s\S]*?)<\/dt>\s*(?:<dd\b[^>]*>([\s\S]*?)<\/dd>)?/gi;
const ID_ATTRIBUTE = /\bid\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
const ROLE_PARAGRAPHS = /<p\b[^>]*\bdata-role\s*=\s*["'](?:goal|evidence)["'][^>]*>[\s\S]*?<\/p>/gi;

const ENTITIES: Record<string, string> = {
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#x27;': "'",
  '&nbsp;': ' ',
};

function plainText(html: string): string {
  return html
    .replace(/<\/?(?:p|br|div|li|ul|ol|dl|dd|dt|h[1-6])\b[^>]*>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:lt|gt|quot|#39|#x27|nbsp);/g, entity => ENTITIES[entity])
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

function roleText(dd: string, role: string): string {
  const paragraph = dd.match(new RegExp(`<p\\b[^>]*\\bdata-role\\s*=\\s*["']${role}["'][^>]*>([\\s\\S]*?)</p>`, 'i'));
  return paragraph ? plainText(paragraph[1]) : '';
}

/** The vocabulary file the profile links as rel="tag", or announces with an ext element; null for a remote or absent one. */
export function vocabularyHref(alpsData: AlpsDocument): string | null {
  const link = alpsData.alps?.link;
  const links = Array.isArray(link) ? link : link ? [link] : [];
  const href =
    links.find(l => l.rel === 'tag' && l.href)?.href ??
    (alpsData.alps?.ext || []).find(e => e.id === 'tag-vocabulary' && e.href)?.href;
  if (!href || REMOTE_HREF.test(href)) return null;
  return href.split('#')[0] || null;
}

/** flow-* entries of vocabulary HTML: the dt text is the title, the dd carries description, goal and evidence. */
export function parseFlowDocs(html: string): FlowDocs {
  const flows: FlowDocs = {};
  for (const match of html.matchAll(ENTRY)) {
    const idMatch = match[1].match(ID_ATTRIBUTE);
    const id = idMatch?.[1] ?? idMatch?.[2];
    if (!id || !id.startsWith('flow-')) continue;
    const dd = match[3] ?? '';
    flows[id] = {
      title: plainText(match[2]),
      description: plainText(dd.replace(ROLE_PARAGRAPHS, ' ')),
      goal: roleText(dd, 'goal'),
      evidence: roleText(dd, 'evidence'),
    };
  }
  return flows;
}

/** The linked vocabulary's flows, or none when it is not a local file reachable from basePath. */
export function loadFlowDocs(alpsData: AlpsDocument, basePath: string): FlowDocs {
  const href = vocabularyHref(alpsData);
  if (!href) return {};
  const file = path.resolve(basePath, href);
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return {};
  return parseFlowDocs(fs.readFileSync(file, 'utf-8'));
}
