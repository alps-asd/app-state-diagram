/**
 * Heading shown above the diagram for a filtered view.
 *
 * html-generator embeds these functions into the page with
 * Function.prototype.toString(): each must stay self-contained and refer
 * only to the other functions in this file.
 */

export interface FlowDoc {
  title: string;
  description: string;
  goal: string;
  evidence: string;
}

/** Flow vocabulary entries by tag value */
export type FlowDocs = Record<string, FlowDoc>;

export type StoryHeading = FlowDoc;

export interface TextSlot {
  textContent: string;
  hidden: boolean;
}

export interface StoryHeadingSlots {
  root: { hidden: boolean };
  title: TextSlot;
  description: TextSlot;
  goal: TextSlot;
  evidence: TextSlot;
}

/**
 * The heading for the current view: the single selected flow-* tag's
 * vocabulary entry, with a title or doc from the URL overriding or adding to it.
 */
export function resolveStoryHeading(
  flows: FlowDocs,
  selectedTags: string[],
  titleParam: string,
  docParam: string
): StoryHeading | null {
  const flowTags = selectedTags.filter(tag => tag.startsWith('flow-'));
  const flow =
    flowTags.length === 1 && Object.prototype.hasOwnProperty.call(flows, flowTags[0])
      ? flows[flowTags[0]]
      : null;

  const heading = {
    title: titleParam || (flow ? flow.title : ''),
    description: docParam || (flow ? flow.description : ''),
    goal: flow ? flow.goal : '',
    evidence: flow ? flow.evidence : '',
  };
  return heading.title || heading.description || heading.goal || heading.evidence ? heading : null;
}

/** Writes the heading as text only. */
export function renderStoryHeading(slots: StoryHeadingSlots, heading: StoryHeading | null): void {
  const text = heading || { title: '', description: '', goal: '', evidence: '' };
  slots.root.hidden = !heading;
  (['title', 'description', 'goal', 'evidence'] as const).forEach(key => {
    slots[key].textContent = text[key];
    slots[key].hidden = !text[key];
  });
}
