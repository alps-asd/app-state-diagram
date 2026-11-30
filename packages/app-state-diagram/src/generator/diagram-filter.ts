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
 * States and transitions to draw. With filterIds, only the descriptors in it,
 * plus the states they connect; null when that leaves nothing.
 */
export function collectVisibleDiagram(
  data: AlpsDocument,
  filterIds: Set<string> | null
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

  if (!filterIds || filterIds.size === 0) {
    return { states, transitionEntries };
  }

  const diagramNodeIds = new Set(rtTargets);
  transitionEntries.forEach(entry => {
    entry.sourceStates.forEach(sourceState => diagramNodeIds.add(sourceState));
  });
  const diagramNodes = descriptors.filter(d => d.id && diagramNodeIds.has(d.id));

  const visibleNodeIds = new Set<string>();
  diagramNodes.forEach(node => {
    if (filterIds.has(node.id as string)) {
      visibleNodeIds.add(node.id as string);
    }
  });
  transitionEntries.forEach(entry => {
    if (filterIds.has(entry.trans.id as string)) {
      visibleNodeIds.add(entry.targetState);
      entry.sourceStates.forEach(sourceState => visibleNodeIds.add(sourceState));
    }
  });

  const visibleStates = diagramNodes.filter(node => node.id && visibleNodeIds.has(node.id));
  const visibleTransitionEntries = transitionEntries
    .map(entry => ({
      ...entry,
      sourceStates: entry.sourceStates.filter(
        sourceState => visibleNodeIds.has(sourceState) && visibleNodeIds.has(entry.targetState)
      ),
    }))
    .filter(entry => entry.sourceStates.length > 0);

  if (visibleStates.length === 0 && visibleTransitionEntries.length === 0) {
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
