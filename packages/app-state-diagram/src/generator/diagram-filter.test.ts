import { collectStoryDescriptorIds, collectVisibleDiagram } from './diagram-filter';
import { AlpsDocument } from '../parser/alps-parser';

const profile: AlpsDocument = {
  alps: {
    descriptor: [
      { id: 'name', title: 'Name' },
      { id: 'query', title: 'Search query' },
      { id: 'secret', title: 'Unrelated data' },
      { id: 'Home', descriptor: [{ href: '#goList' }, { href: '#goAdmin' }, { href: '#name' }, { id: 'nick', title: 'Nickname' }, { rel: 'ignored' }, { href: 'common.json#shared', id: 'shared' }] },
      { id: 'shared', title: 'Shared data' },
      { id: 'List', descriptor: [{ href: '#goHome' }, { href: '#doSearch' }] },
      { id: 'Admin', descriptor: [{ id: 'goHome' }] },
      { id: 'goList', type: 'safe', rt: '#List', tag: 'flow-browse' },
      { id: 'goAdmin', type: 'safe', rt: '#Admin' },
      { id: 'goHome', type: 'safe', rt: '#Home' },
      { type: 'safe', rt: '#Home' },
      { id: 'doSearch', type: 'safe', rt: '#List', tag: 'flow-browse', descriptor: [{ href: '#query' }] },
    ],
  },
};

const storyIds = (filter: string[] | null): string[] => {
  const diagram = collectVisibleDiagram(profile, filter && new Set(filter));
  return [...collectStoryDescriptorIds(profile, diagram)].sort();
};

describe('collectVisibleDiagram', () => {
  it('shows every state and transition without a filter', () => {
    const diagram = collectVisibleDiagram(profile, null)!;

    expect(diagram.states.map(s => s.id)).toEqual(['Home', 'List', 'Admin']);
    expect(diagram.transitionEntries).toHaveLength(4);
  });

  it('keeps the filtered transitions and the states they connect', () => {
    const diagram = collectVisibleDiagram(profile, new Set(['goList', 'doSearch']))!;

    expect(diagram.states.map(s => s.id)).toEqual(['Home', 'List']);
    expect(diagram.transitionEntries.map(e => e.trans.id)).toEqual(['goList', 'goHome', 'doSearch']);
  });

  it('keeps a filtered state on its own when none of its transitions connect two kept states', () => {
    const diagram = collectVisibleDiagram(profile, new Set(['Admin']))!;

    expect(diagram.states.map(s => s.id)).toEqual(['Admin']);
    expect(diagram.transitionEntries).toEqual([]);
  });

  it('draws nothing for a profile without descriptors', () => {
    expect(collectVisibleDiagram({ alps: {} }, null)).toEqual({ states: [], transitionEntries: [] });
  });

  it('returns null when the filter matches nothing drawn', () => {
    expect(collectVisibleDiagram(profile, new Set(['secret']))).toBeNull();
  });
});

describe('collectStoryDescriptorIds', () => {
  it('lists shown states and transitions with their parameters and data', () => {
    expect(storyIds(['goList', 'doSearch'])).toEqual([
      'Home', 'List', 'doSearch', 'goHome', 'goList', 'name', 'nick', 'query', 'shared',
    ]);
  });

  it('leaves out transitions and states that a shown state only lists', () => {
    const ids = storyIds(['goList', 'doSearch']);

    expect(ids).not.toContain('goAdmin');
    expect(ids).not.toContain('Admin');
    expect(ids).not.toContain('secret');
  });

  it('is empty for a profile without descriptors', () => {
    expect([...collectStoryDescriptorIds({ alps: {} }, { states: [], transitionEntries: [] })]).toEqual([]);
  });

  it('is empty when nothing is shown', () => {
    expect(storyIds(['secret'])).toEqual([]);
  });
});

describe('collectStoryDescriptorIds with an id-only reference after the full definition', () => {
  const ordered: AlpsDocument = {
    alps: {
      descriptor: [
        { id: 'goSearch', type: 'safe', rt: '#Home', descriptor: [{ href: '#query' }] },
        { id: 'Home', descriptor: [{ id: 'goSearch' }] },
        { id: 'query', title: 'Search query' },
      ],
    },
  };

  it('keeps the complete definition, so its parameters stay in the story', () => {
    const diagram = collectVisibleDiagram(ordered, null);

    expect([...collectStoryDescriptorIds(ordered, diagram)].sort()).toEqual(['Home', 'goSearch', 'query']);
  });
});

describe('collectStoryDescriptorIds with an inline reference as wide as the definition', () => {
  it('lets the top-level definition win, so a transition the diagram does not show stays out', () => {
    const doc: AlpsDocument = {
      alps: {
        descriptor: [
          { id: 'Home', descriptor: [{ id: 'goAdmin', title: 'To admin', tag: 'x' }] },
          { id: 'goAdmin', type: 'safe', rt: '#Admin' },
          { id: 'Admin' },
        ],
      },
    };
    const shown = { states: [doc.alps.descriptor![0]], transitionEntries: [] };

    expect([...collectStoryDescriptorIds(doc, shown)]).toEqual(['Home']);
  });
});
