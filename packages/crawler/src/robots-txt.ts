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
  matcher: RegExp;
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
      const path = upperCaseEscapes(pathAndQuery);
      let best: Rule | undefined;
      for (const rule of rules) {
        if (!rule.matcher.test(path)) {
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
      current.agents.push(value.toLowerCase());
      readingAgents = true;
      continue;
    }
    if (key !== 'allow' && key !== 'disallow' && key !== 'crawl-delay') {
      continue;
    }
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
  const encoded = upperCaseEscapes(encodeNonAscii(pattern));
  const anchored = encoded.endsWith('$');
  const body = anchored ? encoded.slice(0, -1) : encoded;
  const source = body
    .split('*')
    .map(part => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return { allow, matcher: new RegExp(`^${source}${anchored ? '$' : ''}`), specificity: encoded.length };
}

/** A pattern may be written in UTF-8 (`/bbs/婚活`) while URLs carry it percent-encoded */
function encodeNonAscii(pattern: string): string {
  let encoded = '';
  for (const char of pattern) {
    encoded += /[\x21-\x7e]/.test(char) ? char : encodeURIComponent(char);
  }
  return encoded;
}

function upperCaseEscapes(value: string): string {
  return value.replace(/%[0-9a-f]{2}/gi, escape => escape.toUpperCase());
}
