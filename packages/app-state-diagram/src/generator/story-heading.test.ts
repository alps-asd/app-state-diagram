import { FlowDocs, renderStoryHeading, resolveStoryHeading, StoryHeadingSlots } from './story-heading';

const flows: FlowDocs = {
  'flow-purchase': {
    title: 'Purchase',
    description: 'A customer orders.',
    goal: 'Order recorded.',
    evidence: 'Order number shown.',
  },
  'flow-browse': { title: 'Browse', description: '', goal: '', evidence: '' },
};

describe('resolveStoryHeading', () => {
  it('uses the vocabulary entry of a flow tag that is the only selected tag', () => {
    expect(resolveStoryHeading(flows, ['flow-purchase'], '', '')).toEqual(flows['flow-purchase']);
  });

  it('shows nothing without a flow tag, with two flow tags, with another tag beside the flow tag, or with a flow tag the vocabulary lacks', () => {
    expect(resolveStoryHeading(flows, ['checkout'], '', '')).toBeNull();
    expect(resolveStoryHeading(flows, ['flow-purchase', 'flow-browse'], '', '')).toBeNull();
    expect(resolveStoryHeading(flows, ['actor-customer', 'flow-purchase'], '', '')).toBeNull();
    expect(resolveStoryHeading(flows, ['flow-unknown'], '', '')).toBeNull();
    expect(resolveStoryHeading(flows, ['flow-toString'], '', '')).toBeNull();
  });

  it('lets the URL title and doc override the flow entry and keep its goal and evidence', () => {
    expect(resolveStoryHeading(flows, ['flow-purchase'], 'Case 7', 'Runs the happy path.')).toEqual({
      title: 'Case 7',
      description: 'Runs the happy path.',
      goal: 'Order recorded.',
      evidence: 'Order number shown.',
    });
  });

  it('adds a heading to a view without a flow from the URL title or doc alone', () => {
    expect(resolveStoryHeading(flows, [], 'Case 7', '')).toEqual({ title: 'Case 7', description: '', goal: '', evidence: '' });
    expect(resolveStoryHeading(flows, ['checkout'], '', 'Only a note')).toEqual({ title: '', description: 'Only a note', goal: '', evidence: '' });
  });

  it('shows nothing for a flow whose entry is empty and no URL text', () => {
    expect(resolveStoryHeading({ 'flow-empty': { title: '', description: '', goal: '', evidence: '' } }, ['flow-empty'], '', '')).toBeNull();
  });
});

describe('renderStoryHeading', () => {
  const slot = () => ({ textContent: 'stale', hidden: false });
  const slots = (): StoryHeadingSlots => {
    const element = () => {
      const target = slot();
      Object.defineProperty(target, 'innerHTML', {
        set: () => {
          throw new Error('heading must be written as text');
        },
      });
      return target;
    };
    return { root: { hidden: true }, title: element(), description: element(), goal: element(), evidence: element() };
  };

  it('writes every field as text and hides the empty ones', () => {
    const target = slots();

    renderStoryHeading(target, { title: 'Purchase', description: '', goal: 'Order recorded.', evidence: '' });

    expect(target.root.hidden).toBe(false);
    expect([target.title.textContent, target.title.hidden]).toEqual(['Purchase', false]);
    expect([target.description.textContent, target.description.hidden]).toEqual(['', true]);
    expect([target.goal.textContent, target.goal.hidden]).toEqual(['Order recorded.', false]);
    expect([target.evidence.textContent, target.evidence.hidden]).toEqual(['', true]);
  });

  it('keeps markup in the heading as literal text', () => {
    const target = slots();
    const markup = '<script>alert(1)</script><img src=x onerror=alert(2)>';

    renderStoryHeading(target, { title: markup, description: markup, goal: markup, evidence: markup });

    expect(target.title.textContent).toBe(markup);
    expect(target.description.textContent).toBe(markup);
    expect(target.goal.textContent).toBe(markup);
    expect(target.evidence.textContent).toBe(markup);
  });

  it('hides the whole heading and clears its text without one', () => {
    const target = slots();
    target.root.hidden = false;

    renderStoryHeading(target, null);

    expect(target.root.hidden).toBe(true);
    expect(target.title.textContent).toBe('');
    expect(target.title.hidden).toBe(true);
  });
});
