import { parseRobotsTxt, robotsProductToken } from './robots-txt.js';

describe('parseRobotsTxt', () => {
  it('obeys the group that names the crawler and falls back to *', () => {
    const text = [
      'User-agent: *',
      'Disallow: /private/',
      '',
      'User-agent: Other-Bot',
      'user-agent: ALPS-ASD-Crawler',
      'Disallow: /questions/',
      'Crawl-delay: 10',
    ].join('\n');

    const named = parseRobotsTxt(text, 'alps-asd-crawler');
    expect(named.isAllowed('/questions/123')).toBe(false);
    expect(named.isAllowed('/private/1')).toBe(true);
    expect(named.crawlDelayMs).toBe(10000);

    const other = parseRobotsTxt(text, 'someone-else');
    expect(other.isAllowed('/private/1')).toBe(false);
    expect(other.isAllowed('/questions/123')).toBe(true);
    expect(other.crawlDelayMs).toBeUndefined();
  });

  it('combines every group that names the crawler', () => {
    const rules = parseRobotsTxt('User-agent: bot\nDisallow: /a\n\nUser-agent: bot\nDisallow: /b\n', 'bot');

    expect(rules.isAllowed('/a')).toBe(false);
    expect(rules.isAllowed('/b')).toBe(false);
    expect(rules.isAllowed('/c')).toBe(true);
  });

  it('lets the longest matching rule win and Allow win a tie', () => {
    const rules = parseRobotsTxt(
      ['User-agent: *', 'Disallow: /bbs/', 'Allow: /bbs/public', 'Disallow: /tie', 'Allow: /tie'].join('\n'),
      'bot'
    );

    expect(rules.isAllowed('/bbs/123')).toBe(false);
    expect(rules.isAllowed('/bbs/public/1')).toBe(true);
    expect(rules.isAllowed('/tie')).toBe(true);
  });

  it('matches * anywhere, $ at the end, and the query', () => {
    const rules = parseRobotsTxt(
      ['User-agent: *', 'Disallow: /*/contact/', 'Disallow: /*.pdf$', 'Disallow: /*?sort='].join('\n'),
      'bot'
    );

    expect(rules.isAllowed('/c_3/contact/')).toBe(false);
    expect(rules.isAllowed('/files/a.pdf')).toBe(false);
    expect(rules.isAllowed('/files/a.pdf?download=1')).toBe(true);
    expect(rules.isAllowed('/list?sort=new')).toBe(false);
    expect(rules.isAllowed('/list?page=2')).toBe(true);
  });

  it('matches a UTF-8 pattern against the percent-encoded path, in either escape case', () => {
    const rules = parseRobotsTxt('User-agent: *\nDisallow: /bbs/婚活\n', 'bot');

    expect(rules.isAllowed('/bbs/%E5%A9%9A%E6%B4%BB/1')).toBe(false);
    expect(rules.isAllowed('/bbs/%e5%a9%9a%e6%b4%bb/1')).toBe(false);
    expect(rules.isAllowed('/bbs/%E7%A8%8E')).toBe(true);
  });

  it('allows everything for an empty Disallow, and /robots.txt always', () => {
    expect(parseRobotsTxt('User-agent: *\nDisallow:\n', 'bot').isAllowed('/anything')).toBe(true);
    expect(parseRobotsTxt('User-agent: *\nDisallow: / # all\n', 'bot').isAllowed('/robots.txt')).toBe(true);
    expect(parseRobotsTxt('User-agent: *\nDisallow: / # all\n', 'bot').isAllowed('/')).toBe(false);
  });

  it('ignores rules before any user-agent line', () => {
    expect(parseRobotsTxt('Disallow: /\nUser-agent: *\nAllow: /\n', 'bot').isAllowed('/a')).toBe(true);
  });
});

describe('robotsProductToken', () => {
  it('is the part of the User-Agent before the version', () => {
    expect(robotsProductToken('alps-asd-crawler/0.1.0 (+https://github.com/alps-asd/app-state-diagram)')).toBe(
      'alps-asd-crawler'
    );
    expect(robotsProductToken('Claude-User')).toBe('claude-user');
  });
});
