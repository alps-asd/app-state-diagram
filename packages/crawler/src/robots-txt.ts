/**
 * robots.txt rules for one crawler (RFC 9309), plus the non-standard Crawl-delay.
 */

export interface RobotsRules {
  /** `pathAndQuery` is the URL's path and query as the URL encodes them, e.g. `/bbs/%E5%A9%9A?page=2` */
  isAllowed(pathAndQuery: string): boolean;
  crawlDelayMs?: number;
}

interface Rule {
  allow: boolean;
  /** The pattern split on `*`; each part is matched literally */
  parts: string[];
  /** The pattern ended in `$` */
  anchored: boolean;
  /** Longer patterns are more specific and win */
  specificity: number;
}

interface Group {
  agents: string[];
  rules: Rule[];
  crawlDelaySeconds?: number;
}

const ALLOW_ALL: RobotsRules = { isAllowed: () => true };

export function allowAllRobotsRules(): RobotsRules {
  return ALLOW_ALL;
}

/** The product token a robots.txt group names: `alps-asd-crawler/0.1.0 (+https://…)` → `alps-asd-crawler` */
export function robotsProductToken(userAgent: string): string {
  return userAgent.trim().split(/[/\s]/)[0].toLowerCase();
}

export function parseRobotsTxt(text: string, productToken: string): RobotsRules {
  const groups = parseGroups(text);
  const token = productToken.toLowerCase();
  let matched = groups.filter(group => group.agents.includes(token));
  if (matched.length === 0) {
    matched = groups.filter(group => group.agents.includes('*'));
  }
  const rules = matched.flatMap(group => group.rules);
  const delays = matched.flatMap(group => (group.crawlDelaySeconds === undefined ? [] : [group.crawlDelaySeconds]));

  return {
    isAllowed: (pathAndQuery: string) => {
      if (pathAndQuery === '/robots.txt') {
        return true;
      }
      const path = normalizeEscapes(pathAndQuery);
      let best: Rule | undefined;
      for (const rule of rules) {
        if (!matches(rule, path)) {
          continue;
        }
        if (!best || rule.specificity > best.specificity || (rule.specificity === best.specificity && rule.allow)) {
          best = rule;
        }
      }
      return best?.allow ?? true;
    },
    ...(delays.length > 0 ? { crawlDelayMs: Math.max(...delays) * 1000 } : {}),
  };
}

function parseGroups(text: string): Group[] {
  const groups: Group[] = [];
  let current: Group | undefined;
  // Consecutive user-agent lines open one group; the first rule after them closes the list
  let readingAgents = false;
  for (const rawLine of text.split(/\r\n|\r|\n/)) {
    const line = rawLine.replace(/#.*/, '').trim();
    const colon = line.indexOf(':');
    if (colon === -1) {
      continue;
    }
    const key = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    if (key === 'user-agent') {
      if (!current || !readingAgents) {
        current = { agents: [], rules: [] };
        groups.push(current);
      }
      // `Googlebot/1.2` names the product token `googlebot`
      current.agents.push(robotsProductToken(value));
      readingAgents = true;
      continue;
    }
    if (key !== 'allow' && key !== 'disallow' && key !== 'crawl-delay') {
      continue;
    }
    // A group may hold only Crawl-delay; the next user-agent line opens another group
    readingAgents = false;
    if (!current) {
      continue;
    }
    if (key === 'crawl-delay') {
      const seconds = Number(value);
      if (value !== '' && Number.isFinite(seconds) && seconds >= 0) {
        current.crawlDelaySeconds = seconds;
      }
    } else if (value !== '') {
      current.rules.push(compileRule(key === 'allow', value));
    }
  }
  return groups;
}

function compileRule(allow: boolean, pattern: string): Rule {
  const encoded = normalizeEscapes(encodeNonAscii(pattern));
  const anchored = encoded.endsWith('$');
  const body = anchored ? encoded.slice(0, -1) : encoded;
  return { allow, parts: body.split('*'), anchored, specificity: encoded.length };
}

/**
 * Each literal part is looked for once, left to right, so the time is linear in the path:
 * a regex with many `.*` backtracks exponentially on a path the site also controls.
 */
function matches(rule: Rule, path: string): boolean {
  const { parts, anchored } = rule;
  const first = parts[0];
  if (!path.startsWith(first)) {
    return false;
  }
  if (parts.length === 1) {
    return !anchored || path.length === first.length;
  }
  const last = parts[parts.length - 1];
  // Under `$` the last part ends the path; the parts between must fit before it
  const end = anchored ? path.length - last.length : path.length;
  if (anchored && (end < first.length || !path.endsWith(last))) {
    return false;
  }
  let position = first.length;
  const middle = anchored ? parts.slice(1, -1) : parts.slice(1);
  for (const part of middle) {
    const found = path.indexOf(part, position);
    if (found === -1 || found + part.length > end) {
      return false;
    }
    position = found + part.length;
  }
  return true;
}

/** A pattern may be written in UTF-8 (`/bbs/婚活`) while URLs carry it percent-encoded */
function encodeNonAscii(pattern: string): string {
  let encoded = '';
  for (const char of pattern) {
    encoded += /[\x21-\x7e]/.test(char) ? char : encodeURIComponent(char);
  }
  return encoded;
}

/** RFC 9309 compares URIs with unreserved characters decoded (`%7E` is `~`) and other escapes in one case */
function normalizeEscapes(value: string): string {
  return value.replace(/%[0-9a-f]{2}/gi, escape => {
    const char = String.fromCharCode(parseInt(escape.slice(1), 16));
    return /[A-Za-z0-9\-._~]/.test(char) ? char : escape.toUpperCase();
  });
}
