import * as fs from 'fs';
import * as path from 'path';
import { collectStoryDescriptorIds, collectVisibleDiagram } from './diagram-filter';
import { AlpsDocument, parseAlpsAuto, walkDescriptors } from '../parser/alps-parser';
import { filterGraphByTags } from '../graph/graph';

const profile: AlpsDocument = {
  alps: {
    descriptor: [
      { id: 'name', title: 'Name' },
      { id: 'query', title: 'Search query' },
      { id: 'secret', title: 'Unrelated data', tag: 'unused' },
      { id: 'Home', tag: 'member', descriptor: [{ href: '#goList' }, { href: '#goAdmin' }, { href: '#name' }, { id: 'nick', title: 'Nickname' }, { rel: 'ignored' }, { href: 'common.json#shared', id: 'shared' }] },
      { id: 'shared', title: 'Shared data' },
      { id: 'List', tag: 'member', descriptor: [{ href: '#goHome' }, { href: '#doSearch' }] },
      { id: 'Admin', tag: 'admin-page', descriptor: [{ id: 'goHome' }] },
      { id: 'goList', type: 'safe', rt: '#List', tag: 'flow-browse' },
      { id: 'goAdmin', type: 'safe', rt: '#Admin' },
      { id: 'goHome', type: 'safe', rt: '#Home' },
      { type: 'safe', rt: '#Home' },
      { id: 'doSearch', type: 'safe', rt: '#List', tag: 'flow-browse', descriptor: [{ href: '#query' }] },
    ],
  },
};

const storyIds = (filter: string[] | null): string[] => {
  const diagram = collectVisibleDiagram(profile, filter);
  return [...collectStoryDescriptorIds(profile, diagram)].sort();
};

describe('collectVisibleDiagram', () => {
  it('shows every state and transition without a filter', () => {
    const diagram = collectVisibleDiagram(profile, null)!;

    expect(diagram.states.map(s => s.id)).toEqual(['Home', 'List', 'Admin']);
    expect(diagram.transitionEntries).toHaveLength(4);
  });

  it('keeps the transitions with the selected tags and the states they connect', () => {
    const diagram = collectVisibleDiagram(profile, ['flow-browse'])!;

    expect(diagram.states.map(s => s.id)).toEqual(['Home', 'List']);
    expect(diagram.transitionEntries.map(e => e.trans.id)).toEqual(['goList', 'doSearch']);
  });

  it('keeps a tagged state on its own when no transition between its tagged states exists', () => {
    const diagram = collectVisibleDiagram(profile, ['admin-page'])!;

    expect(diagram.states.map(s => s.id)).toEqual(['Admin']);
    expect(diagram.transitionEntries).toEqual([]);
  });

  it('draws the transitions between the states of a tag that no transition carries', () => {
    const diagram = collectVisibleDiagram(profile, ['member'])!;

    expect(diagram.states.map(s => s.id)).toEqual(['Home', 'List']);
    expect(diagram.transitionEntries.map(e => `${e.sourceStates.join(',')} ${e.trans.id}`)).toEqual([
      'Home goList',
      'List goHome',
      'List doSearch',
    ]);
  });

  it('draws nothing for a profile without descriptors', () => {
    expect(collectVisibleDiagram({ alps: {} }, null)).toEqual({ states: [], transitionEntries: [] });
  });

  it('returns null when the filter matches nothing drawn', () => {
    expect(collectVisibleDiagram(profile, ['unused'])).toBeNull();
  });
});

describe('collectVisibleDiagram and filterGraphByTags', () => {
  const amazon = parseAlpsAuto(fs.readFileSync(path.join(__dirname, '../../../../docs/demo/amazon/alps.json'), 'utf-8'));
  const tagSet = new Set<string>();
  walkDescriptors(amazon.alps.descriptor || [], d => (d.tag || '').split(/\s+/).filter(Boolean).forEach(tag => tagSet.add(tag)));
  const tags = [...tagSet];
  const selections = tags.flatMap((tag, i) => [[tag], ...tags.slice(i + 1).map(other => [tag, other])]);

  it.each(selections.map(selection => [selection.join(' ')]))('draw the same diagram for %s', selection => {
    const diagram = collectVisibleDiagram(amazon, selection.split(' '));
    const graph = filterGraphByTags(amazon, selection.split(' '));

    expect(diagram?.states.map(s => s.id) ?? []).toEqual(graph.states.map(s => s.id));
    expect(diagram?.transitionEntries.map(e => [e.trans.id, e.sourceStates]) ?? []).toEqual(
      graph.transitions.map(t => [t.id, t.from])
    );
  });
});

describe('collectStoryDescriptorIds', () => {
  it('lists shown states and transitions with their parameters and data', () => {
    expect(storyIds(['flow-browse'])).toEqual([
      'Home', 'List', 'doSearch', 'goList', 'name', 'nick', 'query', 'shared',
    ]);
  });

  it('leaves out transitions and states that a shown state only lists', () => {
    const ids = storyIds(['flow-browse']);

    expect(ids).not.toContain('goAdmin');
    expect(ids).not.toContain('goHome');
    expect(ids).not.toContain('Admin');
    expect(ids).not.toContain('secret');
  });

  it('is empty for a profile without descriptors', () => {
    expect([...collectStoryDescriptorIds({ alps: {} }, { states: [], transitionEntries: [] })]).toEqual([]);
  });

  it('is empty when nothing is shown', () => {
    expect(storyIds(['unused'])).toEqual([]);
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
