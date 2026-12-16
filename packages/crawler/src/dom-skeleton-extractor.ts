/**
 * DOM Skeleton Extractor
 *
 * Extracts structural and semantic information from HTML while discarding prose/noise.
 * Produces compact skeletons suitable for both AI prompts and deterministic ALPS synthesis.
 */

import {
  HtmlElementNode,
  findElements,
  getTextContent,
  parseHtml,
} from './html-parser.js';
import { UrlPatternClassifier, normalizeCrawlUrl } from './url-pattern-classifier.js';

export interface DomElement {
  /** HTML tag name */
  tag: string;
  /** CSS classes */
  classes?: string[];
  /** Element ID */
  id?: string;
  /** Filtered attributes (e.g. role) */
  attrs?: Record<string, string>;
  /** Child elements */
  children?: DomElement[];
}

export interface FormInputInfo {
  name: string;
  type: string;
  required?: boolean;
  label?: string;
  placeholder?: string;
  options?: string[];
}

export interface FormInfo {
  /** Form ID or name (from the <form> element itself) */
  id?: string;
  /** Resolved form action URL */
  action?: string;
  /** Effective HTTP method (respects _method hidden input or data-method) */
  method?: string;
  /** Submit button label text */
  submitText?: string;
  /** Nearest heading inside the form */
  heading?: string;
  /** Input fields */
  inputs: FormInputInfo[];
}

export interface LinkInfo {
  /** Link category */
  type: 'navigation' | 'action' | 'external';
  /** Concrete normalized URL (for crawling / fetching) */
  url: string;
  /** URL path or pattern representation (for AI consumption) */
  href: string;
  /** Anchor text, aria-label, or title */
  text?: string;
  /** Link rel attribute */
  rel?: string;
  /** Inferred semantic meaning from context */
  semantic?: string;
}

export interface HeadingInfo {
  level: number;
  text: string;
}

export interface ButtonInfo {
  text: string;
  type?: string;
  action?: string;
}

export interface StructuredDataInfo {
  type: string;
  properties: string[];
}

export interface DomSkeleton {
  /** Normalized page URL */
  url?: string;
  /** Canonical URL if declared */
  canonicalUrl?: string;
  /** Page title */
  title?: string;
  /** Meta description */
  description?: string;
  /** Main headings (h1-h3) */
  headings?: HeadingInfo[];
  /** Schema.org types and properties extracted from JSON-LD */
  structuredData?: StructuredDataInfo[];
  /** Simplified structural DOM tree */
  structure: DomElement;
  /** Forms found on page */
  forms: FormInfo[];
  /** Links found on page */
  links: LinkInfo[];
  /** Standalone action buttons outside forms */
  buttons?: ButtonInfo[];
  /** Semantic landmarks (nav, main, aside, footer, header, etc.) */
  landmarks: Record<string, DomElement>;
}

const SKIP_PROTOCOLS = ['#', 'javascript:', 'mailto:', 'tel:', 'data:', 'blob:'];
const LANDMARK_TAGS = new Set(['header', 'nav', 'main', 'aside', 'footer']);
const ARIA_LANDMARK_ROLES = new Map<string, string>([
  ['banner', 'header'],
  ['navigation', 'nav'],
  ['main', 'main'],
  ['complementary', 'aside'],
  ['contentinfo', 'footer'],
  ['search', 'search'],
]);
const CSRF_INPUT_NAMES = new Set([
  '_token',
  'csrf_token',
  'csrftoken',
  'authenticity_token',
  '__requestverificationtoken',
  '_csrf',
  'csrfmiddlewaretoken',
  '__viewstate',
  '__eventvalidation',
]);
const STRUCTURE_TAGS = new Set([
  'header', 'nav', 'main', 'aside', 'footer', 'section', 'article', 'form', 'table',
]);
const NON_DATA_INPUT_TYPES = new Set(['submit', 'button', 'reset', 'image']);
const ACTION_HREF_RE = /\/(delete|remove|destroy|logout|signout|sign-out|add|create|cancel|approve|reject|subscribe|unsubscribe)(\/|$|\?)/i;

function isSubmitControl(el: HtmlElementNode): boolean {
  const type = el.attrs.type?.toLowerCase();
  // A button with a missing, empty or unknown type submits its form
  return el.tag === 'button' ? type !== 'reset' && type !== 'button' : el.tag === 'input' && type === 'submit';
}

function isHiddenElement(el: HtmlElementNode): boolean {
  if ('hidden' in el.attrs) {
    return true;
  }
  const style = el.attrs.style;
  if (style && /display\s*:\s*none/i.test(style)) {
    return true;
  }
  return false;
}

function truncateText(text: string | undefined, maxLen = 120): string | undefined {
  if (!text) {
    return undefined;
  }
  const trimmed = text.replace(/\s+/g, ' ').trim();
  if (!trimmed) {
    return undefined;
  }
  return trimmed.length > maxLen ? `${trimmed.slice(0, maxLen - 1)}…` : trimmed;
}

/**
 * Extract DOM skeleton from HTML string using the lightweight HTML parser.
 */
export class DomSkeletonExtractor {
  /**
   * Extract skeleton from HTML content.
   */
  extract(html: string, baseUrl: string): DomSkeleton {
    const doc = parseHtml(html);
    const normalizedBaseUrl = this.safeNormalizeUrl(baseUrl, baseUrl);

    const title = this.extractTitle(doc);
    const description = this.extractMetaDescription(doc);
    const canonicalUrl = this.extractCanonicalUrl(doc, normalizedBaseUrl);
    const headings = this.extractHeadings(doc);
    const structuredData = this.extractStructuredData(doc);
    const forms = this.extractForms(doc, normalizedBaseUrl);
    const links = this.extractLinks(doc, normalizedBaseUrl);
    const buttons = this.extractStandaloneButtons(doc);
    const structure = this.extractStructure(doc);
    const landmarks = this.extractLandmarks(doc);

    return {
      url: normalizedBaseUrl,
      canonicalUrl,
      title,
      description,
      headings,
      structuredData,
      structure,
      forms,
      links,
      buttons,
      landmarks,
    };
  }

  private extractTitle(doc: HtmlElementNode): string | undefined {
    const titleEl = findElements(doc, el => el.tag === 'title')[0];
    if (titleEl) {
      const text = truncateText(getTextContent(titleEl), 200);
      if (text) {
        return text;
      }
    }
    const ogTitle = findElements(
      doc,
      el => el.tag === 'meta' && el.attrs.property?.toLowerCase() === 'og:title' && Boolean(el.attrs.content)
    )[0];
    return ogTitle ? truncateText(ogTitle.attrs.content, 200) : undefined;
  }

  private extractMetaDescription(doc: HtmlElementNode): string | undefined {
    const metas = findElements(doc, el => el.tag === 'meta' && Boolean(el.attrs.content));
    const desc = metas.find(el => el.attrs.name?.toLowerCase() === 'description');
    if (desc) {
      return truncateText(desc.attrs.content, 300);
    }
    const ogDesc = metas.find(el => el.attrs.property?.toLowerCase() === 'og:description');
    return ogDesc ? truncateText(ogDesc.attrs.content, 300) : undefined;
  }

  private extractCanonicalUrl(doc: HtmlElementNode, baseUrl: string): string | undefined {
    const linkEl = findElements(
      doc,
      el =>
        el.tag === 'link' &&
        Boolean(el.attrs.href) &&
        (el.attrs.rel?.toLowerCase().split(/\s+/).includes('canonical') ?? false)
    )[0];
    return linkEl ? this.safeNormalizeUrl(linkEl.attrs.href, baseUrl) : undefined;
  }

  private extractHeadings(doc: HtmlElementNode): HeadingInfo[] {
    const headings: HeadingInfo[] = [];
    const seen = new Set<string>();
    const els = findElements(doc, el => el.tag === 'h1' || el.tag === 'h2' || el.tag === 'h3');

    for (const el of els) {
      const text = truncateText(getTextContent(el), 120);
      if (!text) {
        continue;
      }
      const level = parseInt(el.tag[1], 10);
      const key = `${level}:${text}`;
      if (!seen.has(key)) {
        seen.add(key);
        headings.push({ level, text });
      }
      if (headings.length >= 20) {
        break;
      }
    }
    return headings;
  }

  private extractStructuredData(doc: HtmlElementNode): StructuredDataInfo[] {
    const scripts = findElements(
      doc,
      el => el.tag === 'script' && el.attrs.type?.toLowerCase().includes('ld+json')
    );
    const items: StructuredDataInfo[] = [];
    const seenTypes = new Map<string, Set<string>>();

    const collectObject = (obj: unknown) => {
      if (!obj || typeof obj !== 'object') {
        return;
      }
      if (Array.isArray(obj)) {
        obj.forEach(collectObject);
        return;
      }
      const record = obj as Record<string, unknown>;
      if (Array.isArray(record['@graph'])) {
        record['@graph'].forEach(collectObject);
      }
      const rawType = record['@type'];
      const types = Array.isArray(rawType) ? rawType : typeof rawType === 'string' ? [rawType] : [];
      const props = Object.keys(record).filter(k => !k.startsWith('@'));
      for (const t of types) {
        if (typeof t !== 'string' || !t) {
          continue;
        }
        const propSet = seenTypes.get(t) ?? new Set<string>();
        props.forEach(p => propSet.add(p));
        seenTypes.set(t, propSet);
      }
    };

    for (const script of scripts) {
      const rawJson = script.children
        .filter(c => c.type === 'text')
        .map(c => c.value)
        .join('')
        .trim();
      if (!rawJson) {
        continue;
      }
      try {
        collectObject(JSON.parse(rawJson));
      } catch {
        // Ignore malformed JSON-LD blocks
      }
    }

    for (const [type, propSet] of seenTypes.entries()) {
      items.push({ type, properties: Array.from(propSet) });
    }
    return items;
  }

  private extractForms(doc: HtmlElementNode, baseUrl: string): FormInfo[] {
    const forms: FormInfo[] = [];
    const formEls = findElements(doc, el => el.tag === 'form');

    for (const formEl of formEls) {
      // Read attributes strictly from the <form> element itself
      const formId = formEl.attrs.id || formEl.attrs.name || undefined;
      const rawAction = formEl.attrs.action;
      const action = rawAction !== undefined && rawAction.trim() !== ''
        ? this.safeNormalizeUrl(rawAction, baseUrl)
        : baseUrl;
      let method = (formEl.attrs['data-method'] || formEl.attrs.method || 'GET').toUpperCase();

      // Build label lookup map inside the form
      const labelByFor = new Map<string, string>();
      const labelEls = findElements(formEl, el => el.tag === 'label');
      for (const labelEl of labelEls) {
        const labelText = truncateText(getTextContent(labelEl), 80);
        // The first label names the control, as in HTMLInputElement.labels
        if (labelEl.attrs.for && labelText && !labelByFor.has(labelEl.attrs.for)) {
          labelByFor.set(labelEl.attrs.for, labelText);
        }
      }

      const headingEl = findElements(formEl, el => /^h[1-6]$/.test(el.tag))[0];
      const heading = headingEl ? truncateText(getTextContent(headingEl), 100) : undefined;

      // Extract submit text from <button> or <input type="submit">
      let submitText: string | undefined;
      const buttons = findElements(formEl, el => el.tag === 'button');
      for (const btn of buttons) {
        const btnType = (btn.attrs.type || 'submit').toLowerCase();
        if (btnType === 'submit') {
          submitText = truncateText(getTextContent(btn) || btn.attrs['aria-label'] || btn.attrs.title, 80);
          if (submitText) {
            break;
          }
        }
      }

      const inputs: FormInputInfo[] = [];
      const seenInputNames = new Set<string>();

      const walkFormFields = (node: HtmlElementNode, wrappingLabel?: string) => {
        for (const child of node.children) {
          if (child.type !== 'element') {
            continue;
          }
          if (child.tag === 'template' || child.tag === 'noscript') {
            continue;
          }

          const currentLabel = child.tag === 'label'
            ? truncateText(getTextContent(child), 80)
            : wrappingLabel;

          if (child.tag === 'input') {
            const inputType = (child.attrs.type || 'text').toLowerCase();
            if (inputType === 'submit' && !submitText && child.attrs.value) {
              submitText = truncateText(child.attrs.value, 80);
              continue;
            }
            if (NON_DATA_INPUT_TYPES.has(inputType)) {
              continue;
            }
            const name = child.attrs.name;
            if (!name) {
              continue;
            }
            // Detect HTTP method override hidden input (Rails / Laravel / Symfony)
            if (name === '_method' && child.attrs.value) {
              method = child.attrs.value.toUpperCase();
              continue;
            }
            if (inputType === 'hidden' && CSRF_INPUT_NAMES.has(name.toLowerCase())) {
              continue;
            }
            if (seenInputNames.has(name)) {
              continue;
            }
            seenInputNames.add(name);
            inputs.push({
              name,
              type: inputType,
              required: 'required' in child.attrs || child.attrs['aria-required'] === 'true',
              label: (child.attrs.id ? labelByFor.get(child.attrs.id) : undefined) || currentLabel || child.attrs['aria-label'],
              placeholder: truncateText(child.attrs.placeholder, 80),
            });
            continue;
          }

          if (child.tag === 'select') {
            const name = child.attrs.name;
            if (name && !seenInputNames.has(name)) {
              seenInputNames.add(name);
              const options = findElements(child, el => el.tag === 'option')
                .map(opt => (opt.attrs.value ?? getTextContent(opt)).trim())
                .filter(Boolean)
                .slice(0, 8);
              inputs.push({
                name,
                type: 'select',
                required: 'required' in child.attrs || child.attrs['aria-required'] === 'true',
                label: (child.attrs.id ? labelByFor.get(child.attrs.id) : undefined) || currentLabel || child.attrs['aria-label'],
                options: options.length > 0 ? options : undefined,
              });
            }
            continue;
          }

          if (child.tag === 'textarea') {
            const name = child.attrs.name;
            if (name && !seenInputNames.has(name)) {
              seenInputNames.add(name);
              inputs.push({
                name,
                type: 'textarea',
                required: 'required' in child.attrs || child.attrs['aria-required'] === 'true',
                label: (child.attrs.id ? labelByFor.get(child.attrs.id) : undefined) || currentLabel || child.attrs['aria-label'],
                placeholder: truncateText(child.attrs.placeholder, 80),
              });
            }
            continue;
          }

          walkFormFields(child, currentLabel);
        }
      };

      walkFormFields(formEl);
      // A GET form whose only data is its named submit button sends name=value (<button name="sort" value="price">)
      if (inputs.length === 0 && method === 'GET') {
        for (const control of findElements(formEl, el => isSubmitControl(el) && Boolean(el.attrs.name))) {
          if (!seenInputNames.has(control.attrs.name)) {
            seenInputNames.add(control.attrs.name);
            inputs.push({
              name: control.attrs.name,
              type: 'submit',
              required: false,
              label: truncateText(getTextContent(control) || control.attrs.value, 80),
            });
          }
        }
      }

      // Keep forms with inputs OR zero-input action forms (e.g. POST /logout, POST /delete)
      if (inputs.length > 0 || submitText || rawAction) {
        forms.push({
          id: formId,
          action,
          method,
          submitText,
          heading,
          inputs,
        });
      }
    }

    return forms;
  }

  private extractLinks(doc: HtmlElementNode, baseUrl: string): LinkInfo[] {
    const links: LinkInfo[] = [];
    const seenUrls = new Set<string>();
    const baseUrlObj = new URL(baseUrl);
    const anchors = findElements(doc, el => el.tag === 'a' && Boolean(el.attrs.href));

    for (const anchor of anchors) {
      const rawHref = anchor.attrs.href.trim();
      if (!rawHref) {
        continue;
      }
      const lowerHref = rawHref.toLowerCase();
      if (SKIP_PROTOCOLS.some(prefix => lowerHref.startsWith(prefix))) {
        continue;
      }

      let normalizedUrl: string;
      let linkUrlObj: URL;
      try {
        const resolved = new URL(rawHref, baseUrl);
        if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
          continue;
        }
        normalizedUrl = normalizeCrawlUrl(resolved.href);
        linkUrlObj = new URL(normalizedUrl);
      } catch {
        continue;
      }

      if (seenUrls.has(normalizedUrl)) {
        continue;
      }
      seenUrls.add(normalizedUrl);

      const isExternal = linkUrlObj.hostname !== baseUrlObj.hostname;
      const text = truncateText(
        getTextContent(anchor) || anchor.attrs['aria-label'] || anchor.attrs.title,
        80
      );
      const rel = anchor.attrs.rel || undefined;
      const isAction = !isExternal && (
        Boolean(anchor.attrs['data-method']) ||
        anchor.attrs.role === 'button' ||
        'download' in anchor.attrs ||
        ACTION_HREF_RE.test(linkUrlObj.pathname)
      );

      links.push({
        type: isExternal ? 'external' : isAction ? 'action' : 'navigation',
        url: normalizedUrl,
        href: normalizedUrl,
        text,
        rel,
      });
    }

    return links;
  }

  private extractStandaloneButtons(doc: HtmlElementNode): ButtonInfo[] {
    const buttons: ButtonInfo[] = [];
    const seen = new Set<string>();

    const walk = (node: HtmlElementNode, insideForm: boolean) => {
      for (const child of node.children) {
        if (child.type !== 'element') {
          continue;
        }
        if (child.tag === 'template' || child.tag === 'noscript' || isHiddenElement(child)) {
          continue;
        }
        if (child.tag === 'form') {
          continue;
        }
        if (!insideForm && child.tag === 'button') {
          const text = truncateText(
            getTextContent(child) || child.attrs['aria-label'] || child.attrs.title,
            80
          );
          const action = child.attrs['data-action'] || child.attrs['data-url'] || child.attrs.formaction;
          if (text) {
            const key = `${text}|${action || ''}`;
            if (!seen.has(key)) {
              seen.add(key);
              buttons.push({
                text,
                type: child.attrs.type || 'button',
                action,
              });
            }
          }
          continue;
        }
        walk(child, insideForm);
      }
    };

    walk(doc, false);
    return buttons.slice(0, 20);
  }

  private extractStructure(doc: HtmlElementNode): DomElement {
    const body = findElements(doc, el => el.tag === 'body')[0] ?? doc;

    const summarize = (node: HtmlElementNode, depth: number): DomElement[] => {
      if (depth > 4) {
        return [];
      }
      const results: DomElement[] = [];
      for (const child of node.children) {
        if (child.type !== 'element') {
          continue;
        }
        if (child.tag === 'script' || child.tag === 'style' || child.tag === 'template' || child.tag === 'noscript') {
          continue;
        }
        const role = child.attrs.role?.toLowerCase();
        const isInteresting = STRUCTURE_TAGS.has(child.tag) || Boolean(role && ARIA_LANDMARK_ROLES.has(role));
        if (isInteresting) {
          const classes = child.attrs.class
            ? child.attrs.class.trim().split(/\s+/).filter(Boolean).slice(0, 4)
            : undefined;
          const nested = summarize(child, depth + 1);
          const summary: DomElement = {
            tag: child.tag,
            ...(child.attrs.id ? { id: child.attrs.id } : {}),
            ...(classes && classes.length > 0 ? { classes } : {}),
            ...(role ? { attrs: { role } } : {}),
            ...(nested.length > 0 ? { children: nested } : {}),
          };
          results.push(summary);
        } else {
          results.push(...summarize(child, depth));
        }
      }
      return results;
    };

    return {
      tag: 'body',
      children: summarize(body, 0),
    };
  }

  private extractLandmarks(doc: HtmlElementNode): Record<string, DomElement> {
    const landmarks: Record<string, DomElement> = {};
    const allEls = findElements(doc, el => {
      const role = el.attrs.role?.toLowerCase();
      return LANDMARK_TAGS.has(el.tag) || Boolean(role && ARIA_LANDMARK_ROLES.has(role));
    });

    for (const el of allEls) {
      const role = el.attrs.role?.toLowerCase();
      const name = LANDMARK_TAGS.has(el.tag) ? el.tag : ARIA_LANDMARK_ROLES.get(role!)!;
      if (!landmarks[name]) {
        const classes = el.attrs.class
          ? el.attrs.class.trim().split(/\s+/).filter(Boolean).slice(0, 4)
          : undefined;
        landmarks[name] = {
          tag: el.tag,
          ...(el.attrs.id ? { id: el.attrs.id } : {}),
          ...(classes && classes.length > 0 ? { classes } : {}),
          ...(role ? { attrs: { role } } : {}),
        };
      }
    }

    return landmarks;
  }

  private safeNormalizeUrl(url: string, baseUrl: string): string {
    try {
      return normalizeCrawlUrl(new URL(url, baseUrl).href);
    } catch {
      return url;
    }
  }

  /**
   * Serialize skeleton to a compact JSON string for AI consumption.
   * Groups same-origin links by URL pattern when a classifier is provided to save tokens.
   */
  serializeForAI(
    skeleton: DomSkeleton,
    options: { urlPattern?: string; classifier?: UrlPatternClassifier } = {}
  ): string {
    const classifier = options.classifier;
    const groupedLinks: Array<{ type: string; href: string; text?: string; rel?: string }> = [];
    const seenLinkKeys = new Set<string>();

    for (const link of skeleton.links) {
      if (link.type === 'external') {
        continue;
      }
      let compactHref = link.href;
      if (classifier) {
        try {
          compactHref = classifier.predict(link.url).pattern.pattern;
        } catch {
          compactHref = link.href;
        }
      } else {
        try {
          const parsed = new URL(link.url);
          compactHref = parsed.pathname + parsed.search;
        } catch {
          compactHref = link.href;
        }
      }

      const key = `${link.type}|${compactHref}`;
      if (!seenLinkKeys.has(key)) {
        seenLinkKeys.add(key);
        groupedLinks.push({
          type: link.type,
          href: compactHref,
          ...(link.text ? { text: link.text } : {}),
          ...(link.rel ? { rel: link.rel } : {}),
        });
      }
    }

    const payload: Record<string, unknown> = {
      ...(options.urlPattern ? { urlPattern: options.urlPattern } : {}),
      title: skeleton.title,
      ...(skeleton.description ? { description: skeleton.description } : {}),
      ...(skeleton.headings && skeleton.headings.length > 0
        ? { headings: skeleton.headings.map(h => `h${h.level}: ${h.text}`) }
        : {}),
      ...(skeleton.structuredData && skeleton.structuredData.length > 0
        ? { structuredData: skeleton.structuredData }
        : {}),
      forms: skeleton.forms.map(f => ({
        ...(f.id ? { id: f.id } : {}),
        ...(f.heading ? { heading: f.heading } : {}),
        action: f.action,
        method: f.method,
        ...(f.submitText ? { submitText: f.submitText } : {}),
        inputs: f.inputs.map(i => {
          const labelPart = i.label ? ` (${i.label})` : i.placeholder ? ` (${i.placeholder})` : '';
          return `${i.name}:${i.type}${i.required ? '*' : ''}${labelPart}`;
        }),
      })),
      links: groupedLinks.slice(0, 40),
      ...(skeleton.buttons && skeleton.buttons.length > 0
        ? { buttons: skeleton.buttons }
        : {}),
      landmarks: Object.keys(skeleton.landmarks),
    };

    return JSON.stringify(payload, null, 2);
  }
}
