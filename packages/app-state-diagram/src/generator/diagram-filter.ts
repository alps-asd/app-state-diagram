/**
 * Diagram derivation shared by the generated page and its tests.
 *
 * html-generator embeds these functions into the page with
 * Function.prototype.toString(): each must stay self-contained and refer
 * only to the other functions in this file.
 */

import type { AlpsDescriptor, AlpsDocument } from '../parser/alps-parser';

export interface TransitionEntry {
  trans: AlpsDescriptor;
  targetState: string;
  sourceStates: string[];
}

export interface VisibleDiagram {
  states: AlpsDescriptor[];
  transitionEntries: TransitionEntry[];
}

export function findSourceStatesForTransition(
  transitionId: string,
  descriptors: AlpsDescriptor[]
): string[] {
  const sources: string[] = [];
  descriptors.forEach(d => {
    if (d.descriptor && Array.isArray(d.descriptor)) {
      const hasTransition = d.descriptor.some(child => {
        const childId = child.href ? child.href.replace('#', '') : child.id;
        return childId === transitionId;
      });
      if (hasTransition && d.id) {
        sources.push(d.id);
      }
    }
  });
  return sources;
}

/**
 * States and transitions to draw. With selectedTags, only the transitions and
 * states that carry a selected tag: a transition is drawn from its sources that
 * carry a selected tag, and from all its sources for each of its tags that none
 * of them carries. Tags that no transition carries show the transitions
 * between the states that carry any of them. Null when that leaves nothing.
 */
export function collectVisibleDiagram(
  data: AlpsDocument,
  selectedTags: string[] | null
): VisibleDiagram | null {
  const descriptors = data.alps?.descriptor || [];
  const transitions = descriptors.filter(d => d.type && d.rt);
  const rtTargets = new Set(transitions.map(t => (t.rt as string).replace('#', '')));
  const states = descriptors.filter(d => d.id && rtTargets.has(d.id));
  const transitionEntries: TransitionEntry[] = transitions
    .filter(trans => trans.id && trans.rt)
    .map(trans => ({
      trans,
      targetState: (trans.rt as string).replace('#', ''),
      sourceStates: findSourceStatesForTransition(trans.id as string, descriptors),
    }));

  if (!selectedTags || selectedTags.length === 0) {
    return { states, transitionEntries };
  }

  const selected = new Set(selectedTags.filter(Boolean));
  const tagsById = new Map<string, string[]>();
  descriptors.forEach(d => {
    if (d.id) tagsById.set(d.id, (d.tag || '').split(/\s+/).filter(tag => selected.has(tag)));
  });
  // Only called with transition ids and ids that pass isState, which are all in tagsById.
  const tagsOf = (id: string): string[] => tagsById.get(id)!;
  const transitionIds = new Set(transitionEntries.map(entry => entry.trans.id as string));
  const isState = (id: string): boolean => tagsById.has(id) && !transitionIds.has(id);

  const shown = new Set<string>();
  transitionEntries.forEach(entry => {
    [entry.targetState, ...entry.sourceStates].forEach(id => {
      if (isState(id) && tagsOf(id).length > 0) shown.add(id);
    });
  });

  const drawable = transitionEntries
    .filter(entry => isState(entry.targetState))
    .map(entry => ({ ...entry, sourceStates: entry.sourceStates.filter(isState) }));
  const transitionTags = new Set(drawable.flatMap(entry => tagsOf(entry.trans.id as string)));
  const hasStateOnlyTag = (id: string): boolean => tagsOf(id).some(tag => !transitionTags.has(tag));

  const visibleTransitionEntries: TransitionEntry[] = [];
  drawable.forEach(entry => {
    const sources = entry.sourceStates;
    const from = new Set<string>();
    const ownTags = tagsOf(entry.trans.id as string);
    if (ownTags.length > 0) {
      shown.add(entry.targetState);
      sources.filter(source => tagsOf(source).length > 0).forEach(source => from.add(source));
      ownTags.forEach(tag => {
        if (!sources.some(source => tagsOf(source).includes(tag))) {
          sources.forEach(source => from.add(source));
        }
      });
    }
    if (hasStateOnlyTag(entry.targetState)) {
      sources.filter(hasStateOnlyTag).forEach(source => from.add(source));
    }
    if (from.size > 0) {
      from.forEach(source => shown.add(source));
      shown.add(entry.targetState);
      visibleTransitionEntries.push({ ...entry, sourceStates: Array.from(from) });
    }
  });

  const visibleStates = descriptors.filter(d => d.id && shown.has(d.id));
  if (visibleStates.length === 0) {
    return null;
  }
  return { states: visibleStates, transitionEntries: visibleTransitionEntries };
}

/**
 * Ids of the descriptors the diagram shows: its states and transitions with
 * what they contain (a transition's parameters, a state's data). The
 * transitions and states a shown descriptor merely lists are left out.
 */
export function collectStoryDescriptorIds(
  data: AlpsDocument,
  diagram: VisibleDiagram | null
): Set<string> {
  const ids = new Set<string>();
  if (!diagram) return ids;

  const byId: Record<string, AlpsDescriptor> = {};
  const top = data.alps?.descriptor || [];
  top.forEach(d => {
    if (d.id) byId[d.id] = d;
  });
  const indexNested = (descs: AlpsDescriptor[] | undefined): void => {
    (descs || []).forEach(d => {
      if (d.id && !byId[d.id]) byId[d.id] = d;
      indexNested(d.descriptor);
    });
  };
  top.forEach(d => indexNested(d.descriptor));

  const stateIds = new Set<string>();
  Object.keys(byId).forEach(id => {
    const rt = byId[id].rt;
    if (byId[id].type && rt) stateIds.add(rt.replace('#', ''));
  });
  const shown = new Set<string>();
  diagram.states.forEach(s => s.id && shown.add(s.id));
  diagram.transitionEntries.forEach(e => e.trans.id && shown.add(e.trans.id));

  const visit = (descriptor: AlpsDescriptor): void => {
    const id = descriptor.id;
    if (!id || ids.has(id)) return;
    ids.add(id);
    (descriptor.descriptor || []).forEach(child => {
      const childId = child.id || (child.href ? child.href.replace(/^.*#/, '') : undefined);
      const resolved = childId ? byId[childId] : undefined;
      if (!resolved) return;
      const isDiagramPart = Boolean(resolved.type && resolved.rt) || stateIds.has(resolved.id as string);
      if (isDiagramPart && !shown.has(resolved.id as string)) return;
      visit(resolved);
    });
  };

  diagram.states.forEach(visit);
  diagram.transitionEntries.forEach(entry => visit(entry.trans));
  return ids;
}
