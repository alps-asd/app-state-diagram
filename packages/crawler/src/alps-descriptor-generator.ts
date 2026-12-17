/**
 * ALPS Descriptor Generator
 *
 * Converts extracted DOM skeletons into valid ALPS descriptors via:
 * 1. AI-powered extraction with cross-page context and robust response normalization
 * 2. Deterministic zero-AI heuristic synthesis from discovered site graphs
 * 3. Final reconciliation pass ensuring valid state-transition links and zero broken refs
 */

import { DomSkeleton, DomSkeletonExtractor, FormInfo } from './dom-skeleton-extractor.js';
import { UrlPatternClassifier } from './url-pattern-classifier.js';
import { AlpsDescriptor, AlpsDocument } from './types.js';

export interface PageDescriptors {
  /** Page state descriptor (with descriptor references to its semantics and transitions) */
  state: AlpsDescriptor;
  /** Semantic fields used in this page */
  semantics: AlpsDescriptor[];
  /** Transitions available from this page */
  transitions: AlpsDescriptor[];
}

export interface GenerationContext {
  /** States already discovered/named on previous pages */
  knownStates?: Array<{ id: string; urlPattern: string; title?: string }>;
  /** Semantic field IDs already defined */
  knownSemantics?: string[];
  /** Classifier for compacting link hrefs into URL patterns */
  classifier?: UrlPatternClassifier;
}

export interface DiscoveredPageInput {
  url: string;
  urlPattern: string;
  depth: number;
  skeleton: DomSkeleton;
}

export interface SiteEdgeInput {
  fromPattern: string;
  toPattern: string;
  href: string;
  linkText?: string;
  type: 'navigation' | 'action';
}

const VALID_TRANSITION_TYPES = new Set(['safe', 'unsafe', 'idempotent']);
const VALID_DESCRIPTOR_TYPES = new Set(['semantic', 'safe', 'unsafe', 'idempotent']);

const SCHEMA_ORG_MAP = new Map<string, string>([
  ['id', 'https://schema.org/identifier'],
  ['identifier', 'https://schema.org/identifier'],
  ['email', 'https://schema.org/email'],
  ['mail', 'https://schema.org/email'],
  ['phone', 'https://schema.org/telephone'],
  ['tel', 'https://schema.org/telephone'],
  ['telephone', 'https://schema.org/telephone'],
  ['name', 'https://schema.org/name'],
  ['username', 'https://schema.org/name'],
  ['fullname', 'https://schema.org/name'],
  ['title', 'https://schema.org/title'],
  ['description', 'https://schema.org/description'],
  ['url', 'https://schema.org/url'],
  ['price', 'https://schema.org/price'],
  ['quantity', 'https://schema.org/quantity'],
  ['qty', 'https://schema.org/quantity'],
  ['date', 'https://schema.org/dateCreated'],
  ['address', 'https://schema.org/address'],
  ['query', 'https://schema.org/query'],
  ['q', 'https://schema.org/query'],
  ['search', 'https://schema.org/query'],
  ['keyword', 'https://schema.org/keywords'],
  ['category', 'https://schema.org/category'],
]);

const IDEMPOTENT_ACTION_RE = /\b(update|edit|save|modify|delete|remove|destroy|cancel|unsubscribe|logout|signout|put|patch)\b/i;
const UNSAFE_ACTION_RE = /\b(create|add|new|submit|post|register|signup|buy|checkout|order|request|send|pay|book|subscribe)\b/i;

/**
 * System prompt for AI to extract ALPS descriptors from a DOM skeleton.
 */
export const ALPS_EXTRACTION_PROMPT = `You are an ALPS (Application-Level Profile Semantics) expert analyzing web page structures.

Your task: Analyze the provided DOM skeleton and extract ALPS descriptors.

## Input Format
You will receive a JSON object with:
- urlPattern: Normalized URL pattern for this page type
- title: Page title
- description: Meta description (optional)
- headings: Main h1-h3 headings (optional)
- structuredData: Schema.org JSON-LD types and properties found on the page (optional)
- forms: Array of forms with id, heading, action, method, submitText, and inputs
- links: Array of same-domain links with type (navigation/action), href, text, and rel
- buttons: Standalone action buttons outside forms (optional)
- landmarks: Semantic HTML5 / ARIA landmarks
- knownContext: Previously discovered states and semantic IDs to reuse for cross-page consistency (optional)

## Output Format
Return a JSON object with:

{
  "state": {
    "id": "PageName",
    "type": "semantic",
    "title": "Human-readable page name",
    "doc": {"value": "What user sees on this page"},
    "tag": "domain-xxx flow-yyy",
    "descriptor": [
      {"href": "#fieldName"},
      {"href": "#goTargetPage"},
      {"href": "#doSubmitForm"}
    ]
  },
  "semantics": [
    {
      "id": "fieldName",
      "type": "semantic",
      "title": "Field Title",
      "def": "https://schema.org/PropertyName",
      "doc": {"value": "Field description, format, validation rules"}
    }
  ],
  "transitions": [
    {
      "id": "goTargetPage",
      "type": "safe",
      "rt": "#TargetPage",
      "title": "Navigate to target",
      "tag": "domain-xxx flow-yyy",
      "doc": {"value": "What this action does"},
      "descriptor": [{"href": "#requiredField"}]
    },
    {
      "id": "doSubmitForm",
      "type": "unsafe",
      "rt": "#ResultPage",
      "title": "Submit form",
      "tag": "domain-xxx flow-yyy",
      "doc": {"value": "Creates new resource"},
      "descriptor": [{"href": "#field1"}, {"href": "#field2"}]
    }
  ]
}

## Analysis Guidelines

### 1. State Identification (Page Role)
- Use PascalCase (e.g., "ProductList", "ProductDetail", "UserProfile")
- Reuse matching State IDs from knownContext when present
- Include all page semantic fields and outgoing transitions in \`state.descriptor\` via \`{"href": "#id"}\`

### 2. Semantic Fields (Data Elements)
- Extract from form inputs and structuredData properties
- Use camelCase (e.g., "userId", "productName") and reuse IDs from knownContext
- Add schema.org links in \`def\` when applicable

### 3. Transition Extraction
**From Links and GET Forms (safe transitions):**
- Prefix: "go" (e.g., "goProductDetail", "goSearchResults")
- Type: "safe"
- \`rt\` MUST point to the target state (e.g., "#ProductDetail") and match knownContext when available

**From POST/PUT/PATCH/DELETE Forms and Action Buttons (unsafe/idempotent transitions):**
- Prefix: "do" (e.g., "doCreateOrder", "doUpdateProfile", "doDeleteBookmark")
- Type: "unsafe" for POST/create/add/submit, "idempotent" for PUT/PATCH/DELETE/update/edit/save/remove
- Use form method, submitText, heading, and action URL together to determine type
- List input fields in \`descriptor\` array via \`{"href": "#fieldName"}\`

### 4. Rules
1. Be conservative: extract only what is evidenced in the DOM skeleton
2. \`tag\` MUST be a space-separated string, NEVER an array
3. Every transition MUST have \`type\` (safe/unsafe/idempotent) and \`rt\` ("#TargetState")
4. Safe transitions start with \`go\`, unsafe/idempotent transitions start with \`do\`
5. Return ONLY the JSON object, with no surrounding commentary.`;

/**
 * Extract the first JSON object string from an AI response that may contain
 * prose and/or markdown code fences.
 */
function extractJsonObject(raw: string): string {
  const trimmed = raw.trim();

  // 1. Prefer an explicit markdown fenced block containing JSON
  const fenceRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
  let match: RegExpExecArray | null;
  while ((match = fenceRegex.exec(trimmed)) !== null) {
    const candidate = match[1].trim();
    if (candidate.startsWith('{') && candidate.endsWith('}')) {
      return candidate;
    }
  }

  // 2. Direct JSON object
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    return trimmed;
  }

  // 3. Scan for the first balanced {...} block outside string literals
  const start = trimmed.indexOf('{');
  if (start === -1) {
    throw new Error('AI response does not contain a JSON object');
  }

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0) {
        return trimmed.slice(start, i + 1);
      }
    }
  }

  throw new Error('AI response contains an unterminated JSON object');
}

function normalizeTag(tag: unknown): string | undefined {
  if (typeof tag === 'string') {
    const trimmed = tag.trim();
    return trimmed || undefined;
  }
  if (Array.isArray(tag)) {
    const joined = tag
      .map(t => String(t).trim())
      .filter(Boolean)
      .join(' ');
    return joined || undefined;
  }
  return undefined;
}

function normalizeDoc(doc: unknown): AlpsDescriptor['doc'] {
  if (typeof doc === 'string') {
    return { value: doc };
  }
  if (doc && typeof doc === 'object' && 'value' in doc) {
    const record = doc as { value: unknown; format?: unknown };
    return {
      value: String(record.value),
      ...(typeof record.format === 'string' ? { format: record.format } : {}),
    };
  }
  return undefined;
}

function isExternalRef(ref: string): boolean {
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(ref)) {
    return true;
  }
  const hashIdx = ref.indexOf('#');
  return hashIdx > 0 || ref.includes('/');
}

function normalizeRef(ref: string): string {
  const clean = ref.trim();
  if (clean.startsWith('#') || isExternalRef(clean)) {
    return clean;
  }
  return `#${clean}`;
}

function normalizeRt(rt: unknown, fallbackStateId: string): string {
  if (typeof rt === 'string' && rt.trim()) {
    return normalizeRef(rt);
  }
  return `#${fallbackStateId}`;
}

function normalizeRefList(refs: unknown): AlpsDescriptor[] | undefined {
  if (!Array.isArray(refs)) {
    return undefined;
  }
  const seenHrefs = new Set<string>();
  const seenIds = new Set<string>();
  const normalized: AlpsDescriptor[] = [];
  for (const item of refs) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const record = item as AlpsDescriptor & { href?: unknown; id?: unknown };
    if (typeof record.href === 'string' && record.href.trim()) {
      const href = normalizeRef(record.href);
      if (!seenHrefs.has(href)) {
        seenHrefs.add(href);
        normalized.push({ href });
      }
      continue;
    }
    if (typeof record.id === 'string' && record.id.trim()) {
      const id = record.id.trim();
      if (!seenIds.has(id)) {
        seenIds.add(id);
        normalized.push({
          ...record,
          id,
        });
      }
    }
  }
  return normalized.length > 0 ? normalized : undefined;
}

/**
 * Parse and validate an AI response into normalized PageDescriptors.
 * Guarantees that state.descriptor links its semantics and outgoing transitions.
 */
export function parseAIResponse(aiResponse: string): PageDescriptors {
  const jsonStr = extractJsonObject(aiResponse);
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonStr);
  } catch (err) {
    throw new Error(`Invalid JSON in AI response: ${err instanceof Error ? err.message : String(err)}`);
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('AI response JSON must be an object');
  }

  const record = parsed as Record<string, unknown>;
  const rawState = record.state;
  if (!rawState || typeof rawState !== 'object' || Array.isArray(rawState)) {
    throw new Error('AI response is missing required "state" object');
  }

  const stateRecord = rawState as Record<string, unknown>;
  const stateId = typeof stateRecord.id === 'string' ? stateRecord.id.trim() : '';
  if (!stateId) {
    throw new Error('AI response "state" is missing required "id"');
  }

  const rawSemantics = Array.isArray(record.semantics) ? record.semantics : [];
  const semantics: AlpsDescriptor[] = [];
  const semanticIds = new Set<string>();

  for (const raw of rawSemantics) {
    if (!raw || typeof raw !== 'object') {
      continue;
    }
    const s = raw as Record<string, unknown>;
    const id = typeof s.id === 'string' ? s.id.trim() : '';
    if (!id || semanticIds.has(id)) {
      continue;
    }
    semanticIds.add(id);
    const tag = normalizeTag(s.tag);
    const doc = normalizeDoc(s.doc);
    semantics.push({
      id,
      type: 'semantic',
      ...(typeof s.title === 'string' && s.title.trim() ? { title: s.title.trim() } : {}),
      ...(typeof s.def === 'string' && s.def.trim() ? { def: s.def.trim() } : {}),
      ...(doc ? { doc } : {}),
      ...(tag ? { tag } : {}),
    });
  }

  const rawTransitions = Array.isArray(record.transitions) ? record.transitions : [];
  const transitions: AlpsDescriptor[] = [];
  const transitionIds = new Set<string>();

  for (const raw of rawTransitions) {
    if (!raw || typeof raw !== 'object') {
      continue;
    }
    const t = raw as Record<string, unknown>;
    const id = typeof t.id === 'string' ? t.id.trim() : '';
    if (!id || transitionIds.has(id)) {
      continue;
    }
    transitionIds.add(id);

    const rawType = typeof t.type === 'string' ? t.type.toLowerCase() : '';
    const type: 'safe' | 'unsafe' | 'idempotent' = VALID_TRANSITION_TYPES.has(rawType)
      ? (rawType as 'safe' | 'unsafe' | 'idempotent')
      : id.startsWith('go')
        ? 'safe'
        : 'unsafe';

    const tag = normalizeTag(t.tag);
    const doc = normalizeDoc(t.doc);
    const descriptor = normalizeRefList(t.descriptor);

    transitions.push({
      id,
      type,
      rt: normalizeRt(t.rt, stateId),
      ...(typeof t.title === 'string' && t.title.trim() ? { title: t.title.trim() } : {}),
      ...(doc ? { doc } : {}),
      ...(tag ? { tag } : {}),
      ...(descriptor ? { descriptor } : {}),
    });
  }

  // Merge existing state.descriptor refs with extracted semantics and transitions
  const stateRefSet = new Set<string>();
  const stateRefs: AlpsDescriptor[] = [];
  const pushRef = (idOrHref: string) => {
    const href = normalizeRef(idOrHref);
    if (!stateRefSet.has(href)) {
      stateRefSet.add(href);
      stateRefs.push({ href });
    }
  };

  for (const existing of normalizeRefList(stateRecord.descriptor) ?? []) {
    if (existing.href) {
      pushRef(existing.href);
    } else if (existing.id) {
      stateRefs.push(existing);
    }
  }
  for (const semantic of semantics) {
    if (semantic.id) {
      pushRef(semantic.id);
    }
  }
  for (const transition of transitions) {
    if (transition.id) {
      pushRef(transition.id);
    }
  }

  const stateTag = normalizeTag(stateRecord.tag);
  const stateDoc = normalizeDoc(stateRecord.doc);
  const state: AlpsDescriptor = {
    id: stateId,
    type: 'semantic',
    ...(typeof stateRecord.title === 'string' && stateRecord.title.trim()
      ? { title: stateRecord.title.trim() }
      : {}),
    ...(stateDoc ? { doc: stateDoc } : {}),
    ...(stateTag ? { tag: stateTag } : {}),
    ...(stateRefs.length > 0 ? { descriptor: stateRefs } : {}),
  };

  return { state, semantics, transitions };
}

/**
 * Generate an AI prompt from a DOM skeleton, optionally including cross-page context.
 */
export function generatePrompt(
  skeleton: DomSkeleton,
  urlPattern: string,
  context?: GenerationContext
): string {
  const extractor = new DomSkeletonExtractor();
  const baseObj = JSON.parse(
    extractor.serializeForAI(skeleton, { urlPattern, classifier: context?.classifier })
  ) as Record<string, unknown>;

  if (context && ((context.knownStates && context.knownStates.length > 0) || (context.knownSemantics && context.knownSemantics.length > 0))) {
    baseObj.knownContext = {
      ...(context.knownStates && context.knownStates.length > 0
        ? { knownStates: context.knownStates }
        : {}),
      ...(context.knownSemantics && context.knownSemantics.length > 0
        ? { knownSemantics: context.knownSemantics.slice(0, 60) }
        : {}),
    };
  }

  return `${ALPS_EXTRACTION_PROMPT}

## Input DOM Skeleton

\`\`\`json
${JSON.stringify(baseObj, null, 2)}
\`\`\`

Analyze this page and extract ALPS descriptors.`;
}

function toPascalCase(input: string): string {
  const words = input
    .replace(/[^a-zA-Z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) {
    return 'Page';
  }
  const joined = words
    .map(w => w.charAt(0).toUpperCase() + w.slice(1))
    .join('');
  return /^[0-9]/.test(joined) ? `Page${joined}` : joined;
}

function toCamelCase(input: string): string {
  const pascal = toPascalCase(input);
  return pascal.charAt(0).toLowerCase() + pascal.slice(1);
}

function singularizeSimple(word: string): string {
  if (word.endsWith('ies') && word.length > 4) {
    return word.slice(0, -3) + 'y';
  }
  if (word.endsWith('ses') || word.endsWith('xes') || word.endsWith('ches') || word.endsWith('shes')) {
    return word.slice(0, -2);
  }
  if (word.endsWith('s') && !word.endsWith('ss') && word.length > 3) {
    return word.slice(0, -1);
  }
  return word;
}

const PAGE_EXT_RE = /\.(?:html?|php|aspx)$/i;
const PARAM_RE = /\{[^}]+\}/g;
/** A word before a parameter (`page-{page_id}`) names the state; a short prefix (`a_{a_id}`) does not */
const NAMING_PREFIX_RE = /[a-zA-Z]{3}/;

/**
 * Derive a readable PascalCase ALPS State ID from a URL pattern.
 */
export function deriveStateIdFromPattern(urlPattern: string): string {
  const segments = urlPattern.split('/').filter(Boolean).map(s => s.replace(PAGE_EXT_RE, ''));
  if (segments.length === 0) {
    return 'Home';
  }

  const last = segments[segments.length - 1];
  const isDetail = last.includes('{');
  const staticSegments = segments
    .map(s => (s.includes('{') ? s.replace(PARAM_RE, '') : s))
    .filter((s, i) => !segments[i].includes('{') || NAMING_PREFIX_RE.test(s));

  if (staticSegments.length === 0) {
    return isDetail ? 'ResourceDetail' : 'Home';
  }

  if (isDetail) {
    const base = staticSegments.map((s, i) => (i === staticSegments.length - 1 ? singularizeSimple(s) : s));
    return `${toPascalCase(base.join(' '))}Detail`;
  }

  return toPascalCase(staticSegments.join(' '));
}

function inferFormTransitionType(form: FormInfo): 'safe' | 'unsafe' | 'idempotent' {
  const method = (form.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD') {
    return 'safe';
  }
  if (method === 'PUT' || method === 'PATCH' || method === 'DELETE') {
    return 'idempotent';
  }
  const signalText = `${form.submitText || ''} ${form.heading || ''} ${form.action || ''} ${form.id || ''}`;
  if (IDEMPOTENT_ACTION_RE.test(signalText)) {
    return 'idempotent';
  }
  if (UNSAFE_ACTION_RE.test(signalText)) {
    return 'unsafe';
  }
  return 'unsafe';
}

const ID_WORD_RE = /[a-zA-Z0-9]/;
const DO_PREFIXED_RE = /^Do[A-Z0-9]/;
const MAX_EVIDENCE_TEXTS = 5;

function quoteTexts(texts: Iterable<string>): string {
  return [...new Set(texts)].slice(0, MAX_EVIDENCE_TEXTS).map(t => JSON.stringify(t)).join(', ');
}

/** Lets a relative action be parsed for its pathname */
const PATHNAME_BASE = 'https://example.com';

function deriveFormTransitionId(form: FormInfo, type: 'safe' | 'unsafe' | 'idempotent', targetStateId: string): string {
  if (type === 'safe') {
    return `go${targetStateId}`;
  }
  const actionPath = form.action && URL.canParse(form.action, PATHNAME_BASE)
    ? new URL(form.action, PATHNAME_BASE).pathname
    : '';
  // A label without ASCII words (e.g. Japanese) cannot name an id, so the next source is tried
  const source = [form.id, form.submitText, form.heading, actionPath].find(s => s && ID_WORD_RE.test(s))
    ?? targetStateId;
  const base = toPascalCase(source);
  return DO_PREFIXED_RE.test(base) ? `do${base.slice(2)}` : `do${base}`;
}

function inferSchemaOrgDef(fieldId: string): string | undefined {
  const lower = fieldId.toLowerCase();
  const direct = SCHEMA_ORG_MAP.get(lower);
  if (direct) {
    return direct;
  }
  for (const [key, def] of SCHEMA_ORG_MAP.entries()) {
    if (key.length >= 4 && lower.endsWith(key)) {
      return def;
    }
  }
  return undefined;
}

/**
 * Build a valid, diagram-ready ALPS document deterministically without AI calls.
 * Useful as a baseline profile or as structured input for MCP/AI refinement.
 */
export function buildHeuristicAlps(
  pages: DiscoveredPageInput[],
  edges: SiteEdgeInput[],
  options: { title?: string; startUrl?: string; classifier?: UrlPatternClassifier } = {}
): AlpsDocument {
  const patternToStateId = new Map<string, string>();
  const usedStateIds = new Set<string>();

  const registerPatternState = (pattern: string): string => {
    const existing = patternToStateId.get(pattern);
    if (existing) {
      return existing;
    }
    const base = deriveStateIdFromPattern(pattern);
    let candidate = base;
    let counter = 2;
    while (usedStateIds.has(candidate)) {
      candidate = `${base}${counter++}`;
    }
    usedStateIds.add(candidate);
    patternToStateId.set(pattern, candidate);
    return candidate;
  };

  for (const page of pages) {
    registerPatternState(page.urlPattern);
  }
  const crawledPatterns = new Set(pages.map(page => page.urlPattern));
  const linkedPatterns = new Set(edges.map(edge => edge.toPattern));

  const semanticsMap = new Map<string, AlpsDescriptor>();
  const statesMap = new Map<string, AlpsDescriptor>();
  const transitionsMap = new Map<string, AlpsDescriptor>();

  const ensureSemantic = (rawName: string, detail?: { title?: string; type?: string; required?: boolean; def?: string }): string => {
    const id = toCamelCase(rawName);
    if (!semanticsMap.has(id)) {
      const def = detail?.def ?? inferSchemaOrgDef(id);
      const docParts: string[] = [];
      if (detail?.type) {
        docParts.push(`Input type: ${detail.type}`);
      }
      if (detail?.required) {
        docParts.push('Required');
      }
      semanticsMap.set(id, {
        id,
        type: 'semantic',
        ...(detail?.title ? { title: detail.title } : {}),
        ...(def ? { def } : {}),
        ...(docParts.length > 0 ? { doc: { value: docParts.join('. ') } } : {}),
      });
    }
    return id;
  };

  // Pre-index edges by source pattern
  const edgesBySource = new Map<string, SiteEdgeInput[]>();
  for (const edge of edges) {
    const list = edgesBySource.get(edge.fromPattern) ?? [];
    list.push(edge);
    edgesBySource.set(edge.fromPattern, list);
  }

  const classifier = options.classifier;
  /** "METHOD actionPattern name target" -> transition id, so the same form on several pages is one transition */
  const formTransitionIds = new Map<string, string>();
  // A title or heading on several pages (site name, sidebar) does not tell pages apart
  const pageCountByText = new Map<string, number>();
  for (const { skeleton } of pages) {
    for (const text of new Set([skeleton.title, ...(skeleton.headings ?? []).map(h => h.text)])) {
      if (text) {
        pageCountByText.set(text, (pageCountByText.get(text) ?? 0) + 1);
      }
    }
  }
  const isDistinctive = (text: string) => pageCountByText.get(text) === 1;
  /** Link texts seen per transition: evidence for the client that names it */
  const linkTextsByTransition = new Map<string, Set<string>>();
  const noteLinkText = (transId: string, text: string | undefined) => {
    if (!text) {
      return;
    }
    const texts = linkTextsByTransition.get(transId) ?? new Set<string>();
    texts.add(text);
    linkTextsByTransition.set(transId, texts);
  };

  for (const page of pages) {
    const stateId = registerPatternState(page.urlPattern);
    const stateRefIds: string[] = [];
    const pushStateRef = (id: string) => {
      if (!stateRefIds.includes(id)) {
        stateRefIds.push(id);
      }
    };

    // Structured data properties -> semantic fields
    for (const sd of page.skeleton.structuredData ?? []) {
      for (const prop of sd.properties.slice(0, 12)) {
        const semId = ensureSemantic(prop, { def: `https://schema.org/${prop}` });
        pushStateRef(semId);
      }
    }

    // Outgoing links -> safe navigation transitions or unsafe/idempotent action transitions
    const outgoingEdges = edgesBySource.get(page.urlPattern) ?? [];
    for (const edge of outgoingEdges) {
      if (edge.type === 'action') {
        const targetStateId = registerPatternState(edge.toPattern);
        const signal = `${edge.linkText || ''} ${edge.toPattern}`;
        const transType: 'unsafe' | 'idempotent' = IDEMPOTENT_ACTION_RE.test(signal)
          ? 'idempotent'
          : 'unsafe';
        const actionBase = toPascalCase(
          (edge.linkText && ID_WORD_RE.test(edge.linkText) ? edge.linkText : edge.toPattern.replace(/\{[^}]+\}/g, ''))
          || targetStateId
        );
        const baseActionId = DO_PREFIXED_RE.test(actionBase) ? `do${actionBase.slice(2)}` : `do${actionBase}`;
        // An id is shared only by transitions to the same state (a logout form stays on its page, a logout link does not)
        let transId = baseActionId;
        for (let suffix = 2; transitionsMap.has(transId) && transitionsMap.get(transId)?.rt !== `#${targetStateId}`; suffix++) {
          transId = `${baseActionId}${suffix}`;
        }
        if (!transitionsMap.has(transId)) {
          transitionsMap.set(transId, {
            id: transId,
            type: transType,
            rt: `#${targetStateId}`,
            doc: { value: `Action link to ${edge.toPattern}` },
          });
        }
        noteLinkText(transId, edge.linkText);
        pushStateRef(transId);
        continue;
      }

      // A page not crawled has no evidence beyond the link; the client adds it when it belongs to the app
      if (edge.toPattern === page.urlPattern || !crawledPatterns.has(edge.toPattern)) {
        continue;
      }
      const targetStateId = registerPatternState(edge.toPattern);
      const transId = `go${targetStateId}`;
      if (!transitionsMap.has(transId)) {
        transitionsMap.set(transId, {
          id: transId,
          type: 'safe',
          rt: `#${targetStateId}`,
          doc: { value: `Navigate to ${targetStateId} (${edge.toPattern})` },
        });
      }
      noteLinkText(transId, edge.linkText);
      pushStateRef(transId);
    }

    // Forms -> transitions + semantic inputs
    for (const form of page.skeleton.forms) {
      let actionPattern = page.urlPattern;
      if (form.action) {
        try {
          actionPattern = classifier
            ? classifier.predict(form.action).pattern.pattern
            : new URL(form.action).pathname;
        } catch {
          // Keep the current page as the action
        }
      }

      const transType = inferFormTransitionType(form);
      // Reloads the page with nothing to send (e.g. a JS-driven "Add to basket" button); another URL of
      // the same pattern (/products/456 from /products/123) is a link to a different page, and so is
      // the page without its query (a GET submission from /search?q=foo leads to /search)
      const reloadsPage = (!form.action || form.action.split('#')[0] === page.url.split('#')[0])
        && !new URL(page.url).search;
      if (transType === 'safe' && form.inputs.length === 0 && actionPattern === page.urlPattern && reloadsPage) {
        continue;
      }
      // A GET form leads to its action page. Where another method lands is unknown,
      // so it stays on the current state unless the site also links to the action page.
      const targetStateId = transType === 'safe' || crawledPatterns.has(actionPattern) || linkedPatterns.has(actionPattern)
        ? registerPatternState(actionPattern)
        : stateId;

      const baseId = deriveFormTransitionId(form, transType, targetStateId);
      // A form whose landing is unknown stays on each page it is on, so the target is part of the key
      const formKey = `${(form.method || 'GET').toUpperCase()} ${actionPattern} ${baseId} ${targetStateId}`;
      let transId = formTransitionIds.get(formKey);
      if (!transId) {
        transId = baseId;
        // go<State> is shared with the link to the same page; a do* clash is a different form
        if (transType !== 'safe') {
          for (let suffix = 2; transitionsMap.has(transId); suffix++) {
            transId = `${baseId}${suffix}`;
          }
        }
        formTransitionIds.set(formKey, transId);
      }

      const formFieldRefs: AlpsDescriptor[] = [];
      for (const input of form.inputs) {
        const semId = ensureSemantic(input.name, {
          title: input.label || input.placeholder,
          type: input.type,
          required: input.required,
        });
        pushStateRef(semId);
        formFieldRefs.push({ href: `#${semId}` });
      }

      const formEvidence: string[] = [];
      if (form.heading) {
        formEvidence.push(`Form heading: ${JSON.stringify(form.heading)}`);
      }
      if (form.submitText) {
        formEvidence.push(`Submit button: ${JSON.stringify(form.submitText)}`);
      }

      const existing = transitionsMap.get(transId);
      if (existing) {
        const doc = typeof existing.doc === 'object' ? existing.doc.value : existing.doc;
        const newEvidence = formEvidence.filter(line => !doc?.includes(line));
        if (newEvidence.length > 0) {
          existing.doc = { value: [doc, ...newEvidence].filter(Boolean).join('. ') };
        }
        const knownRefs = new Set((existing.descriptor ?? []).map(d => d.href));
        const newRefs = formFieldRefs.filter(ref => !knownRefs.has(ref.href));
        if (newRefs.length > 0) {
          existing.descriptor = [...(existing.descriptor ?? []), ...newRefs];
        }
      } else {
        const docParts = [`${form.method || 'GET'} ${form.action || page.urlPattern}`, ...formEvidence];
        transitionsMap.set(transId, {
          id: transId,
          type: transType,
          rt: `#${targetStateId}`,
          doc: { value: docParts.join('. ') },
          ...(formFieldRefs.length > 0 ? { descriptor: formFieldRefs } : {}),
        });
      }
      pushStateRef(transId);
    }

    const { title, description, headings = [] } = page.skeleton;
    const stateDocParts = [`Page state for ${page.urlPattern}`, `Sample URL: ${page.url}`];
    if (title && isDistinctive(title)) {
      stateDocParts.push(`Page title: ${JSON.stringify(title)}`);
    }
    const pageHeadings = headings.map(h => h.text).filter(isDistinctive);
    if (pageHeadings.length > 0) {
      stateDocParts.push(`Headings: ${quoteTexts(pageHeadings)}`);
    }
    if (description) {
      stateDocParts.push(`Description: ${JSON.stringify(description)}`);
    }
    statesMap.set(stateId, {
      id: stateId,
      type: 'semantic',
      doc: { value: stateDocParts.join('. ') },
      ...(stateRefIds.length > 0
        ? { descriptor: stateRefIds.map(id => ({ href: `#${id}` })) }
        : {}),
    });
  }

  // Where action links and forms lead, which the crawler does not fetch. A pattern registered for a
  // transition whose id was taken by another one is no transition's target and stays out.
  const rtTargets = new Set([...transitionsMap.values()].map(transition => transition.rt?.slice(1)));
  for (const [pattern, stateId] of patternToStateId) {
    if (!crawledPatterns.has(pattern) && rtTargets.has(stateId)) {
      statesMap.set(stateId, {
        id: stateId,
        type: 'semantic',
        tag: 'not-crawled',
        doc: { value: `Not crawled: ${pattern}` },
      });
    }
  }

  for (const [transId, texts] of linkTextsByTransition) {
    const transition = transitionsMap.get(transId);
    if (transition?.doc && typeof transition.doc === 'object') {
      transition.doc = { value: `${transition.doc.value}. Link text: ${quoteTexts(texts)}` };
    }
  }

  const docTitle = options.title
    || (options.startUrl ? `ALPS Profile for ${new URL(options.startUrl).hostname}` : 'Generated ALPS Profile');

  return reconcileAlpsDocument({
    alps: {
      title: docTitle,
      doc: {
        value: `Auto-generated ALPS profile from website crawl. ${pages.length} unique page pattern(s) analyzed.`,
      },
      descriptor: [
        ...Array.from(semanticsMap.values()),
        ...Array.from(statesMap.values()),
        ...Array.from(transitionsMap.values()),
      ],
    },
  });
}

/**
 * Reconcile and normalize an ALPS document so that:
 * - No duplicate top-level descriptor IDs exist (E005)
 * - Every tag is a space-separated string (E011)
 * - Every transition has a valid type and rt (E002, E003)
 * - Every rt target and internal #href reference resolves to a defined descriptor (E004)
 * - Descriptors are ordered cleanly: semantics -> states -> transitions
 */
export function reconcileAlpsDocument(doc: AlpsDocument): AlpsDocument {
  const rawDescriptors = doc.alps?.descriptor ?? [];
  const byId = new Map<string, AlpsDescriptor>();

  for (const raw of rawDescriptors) {
    if (!raw.id) {
      continue;
    }
    const id = raw.id.trim();
    if (!id) {
      continue;
    }

    const normalizedType = raw.type && VALID_DESCRIPTOR_TYPES.has(raw.type)
      ? raw.type
      : 'semantic';
    const tag = normalizeTag(raw.tag);
    const normalizedDoc = normalizeDoc(raw.doc);
    const refs = normalizeRefList(raw.descriptor);

    const existing = byId.get(id);
    if (!existing) {
      const cleaned: AlpsDescriptor = {
        id,
        type: normalizedType,
        ...(raw.title ? { title: raw.title } : {}),
        ...(raw.def ? { def: raw.def } : {}),
        ...(raw.rel ? { rel: raw.rel } : {}),
        ...(raw.href ? { href: raw.href } : {}),
        ...(raw.rt ? { rt: normalizeRef(raw.rt) } : {}),
        ...(normalizedDoc ? { doc: normalizedDoc } : {}),
        ...(tag ? { tag } : {}),
        ...(refs ? { descriptor: refs } : {}),
      };
      byId.set(id, cleaned);
    } else if (refs && refs.length > 0) {
      // Merge nested descriptor references when the same state/transition appears across pages
      const mergedHrefs = new Set((existing.descriptor ?? []).map(d => d.href).filter(Boolean));
      const mergedIds = new Set((existing.descriptor ?? []).map(d => d.id).filter(Boolean));
      const combined = [...(existing.descriptor ?? [])];
      for (const ref of refs) {
        if (ref.href && !mergedHrefs.has(ref.href)) {
          mergedHrefs.add(ref.href);
          combined.push(ref);
        } else if (ref.id && !mergedIds.has(ref.id)) {
          mergedIds.add(ref.id);
          combined.push(ref);
        }
      }
      existing.descriptor = combined;
    }
  }

  // Ensure every transition has rt and every referenced #id exists (prevents E002 and E004)
  const snapshot = Array.from(byId.values());
  const firstState = snapshot.find(d => (!d.type || d.type === 'semantic') && (d.descriptor?.length ?? 0) > 0)
    ?? snapshot.find(d => !d.type || d.type === 'semantic');

  for (const desc of snapshot) {
    const isTransition = desc.type === 'safe' || desc.type === 'unsafe' || desc.type === 'idempotent';
    if (isTransition) {
      if (!desc.rt) {
        desc.rt = `#${firstState?.id ?? 'Home'}`;
      }
      if (desc.rt.startsWith('#')) {
        const targetId = desc.rt.slice(1);
        if (targetId && !byId.has(targetId)) {
          byId.set(targetId, {
            id: targetId,
            type: 'semantic',
            doc: { value: 'Referenced target state (not crawled)' },
          });
        }
      }
    }

    for (const child of desc.descriptor ?? []) {
      if (child.href && child.href.startsWith('#')) {
        const refId = child.href.slice(1);
        if (refId && !byId.has(refId)) {
          byId.set(refId, {
            id: refId,
            type: 'semantic',
          });
        }
      }
    }
  }

  // Partition into Ontology (fields), Taxonomy (states), Choreography (transitions)
  const transitions: AlpsDescriptor[] = [];
  const rtTargets = new Set<string>();
  for (const desc of byId.values()) {
    if (desc.type === 'safe' || desc.type === 'unsafe' || desc.type === 'idempotent') {
      transitions.push(desc);
      if (desc.rt && desc.rt.startsWith('#')) {
        rtTargets.add(desc.rt.slice(1));
      }
    }
  }

  const states: AlpsDescriptor[] = [];
  const semantics: AlpsDescriptor[] = [];
  for (const desc of byId.values()) {
    if (desc.type === 'safe' || desc.type === 'unsafe' || desc.type === 'idempotent') {
      continue;
    }
    const isState = rtTargets.has(desc.id!) || (desc.descriptor && desc.descriptor.length > 0);
    if (isState) {
      states.push(desc);
    } else {
      semantics.push(desc);
    }
  }

  return {
    alps: {
      title: doc.alps?.title || 'Generated ALPS Profile',
      ...(doc.alps?.doc ? { doc: doc.alps.doc } : {}),
      ...(doc.alps?.link ? { link: doc.alps.link } : {}),
      descriptor: [...semantics, ...states, ...transitions],
    },
  };
}

/**
 * ALPS Descriptor Generator (AI-powered).
 */
export class AlpsDescriptorGenerator {
  /**
   * Generate ALPS descriptors from DOM skeleton using an AI callback.
   */
  async generate(
    skeleton: DomSkeleton,
    urlPattern: string,
    callAI: (prompt: string) => Promise<string>,
    context?: GenerationContext
  ): Promise<PageDescriptors> {
    const prompt = generatePrompt(skeleton, urlPattern, context);
    const aiResponse = await callAI(prompt);
    return parseAIResponse(aiResponse);
  }
}
