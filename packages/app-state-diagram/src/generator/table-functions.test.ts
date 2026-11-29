import { generateTagSelector } from './table-functions';

const groupsOf = (html: string): Array<{ facet: string; tags: string[] }> =>
  [...html.matchAll(/<div class="tag-group" data-facet="([^"]*)">(.*?)<\/div>/gs)].map(m => ({
    facet: m[1],
    tags: [...m[2].matchAll(/data-tag="([^"]*)"/g)].map(t => t[1]),
  }));

describe('generateTagSelector', () => {
  it('returns nothing without tags', () => {
    expect(generateTagSelector([])).toBe('');
  });

  it('groups by the text before the first dash: registry prefixes first, other prefixes alphabetically, then tags without a dash', () => {
    const html = generateTagSelector([
      'checkout',
      'page-list',
      'zeta-b',
      'src-entity',
      'flow-purchase',
      'actor-customer',
      'client-user',
      'client-admin',
      'feature-purchase',
      'actor-admin',
      'admin-system',
      'catalog',
    ]);

    expect(groupsOf(html)).toEqual([
      { facet: 'actor', tags: ['actor-admin', 'actor-customer'] },
      { facet: 'flow', tags: ['flow-purchase'] },
      { facet: 'feature', tags: ['feature-purchase'] },
      { facet: 'src', tags: ['src-entity'] },
      { facet: 'page', tags: ['page-list'] },
      { facet: 'admin', tags: ['admin-system'] },
      { facet: 'client', tags: ['client-admin', 'client-user'] },
      { facet: 'zeta', tags: ['zeta-b'] },
      { facet: 'domain', tags: ['catalog', 'checkout'] },
    ]);
  });

  it('labels each group line', () => {
    const html = generateTagSelector(['actor-admin']);

    expect(html).toContain('<span class="tag-group-label">actor</span>');
  });
});
