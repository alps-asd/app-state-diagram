/**
 * Graph utilities for ALPS state diagrams
 *
 * Extracts the application state graph (states and transitions) from an
 * ALPS document and answers reachability questions over it. Uses the same
 * state/transition model as generator/dot-generator.ts.
 */

import { localFragment, walkDescriptors } from '../parser/alps-parser';
import type { AlpsDocument, AlpsDescriptor } from '../parser/alps-parser';

export type TransitionType = 'safe' | 'unsafe' | 'idempotent';

export interface TransitionInfo {
  id: string;
  type: TransitionType;
  title?: string;
  /** States containing this transition */
  from: string[];
  /** Target state (rt) */
  to: string;
}

export interface StateGraph {
  states: AlpsDescriptor[];
  transitions: TransitionInfo[];
}

export interface PathStep {
  transition: string;
  type: TransitionType;
  to: string;
}

const TRANSITION_TYPES = new Set(['safe', 'unsafe', 'idempotent']);

/**
 * Whether a descriptor is a state transition (safe/unsafe/idempotent with rt)
 */
export function isTransition(descriptor: AlpsDescriptor): boolean {
  return !!descriptor.type && TRANSITION_TYPES.has(descriptor.type) && !!descriptor.rt;
}

/**
 * Extract the state graph from an ALPS document
 */
export function extractGraph(alpsData: AlpsDocument): StateGraph {
  const descriptors = alpsData.alps?.descriptor || [];

  const transitions: TransitionInfo[] = [];
  for (const desc of descriptors) {
    // External rt references (e.g. "other.json#State") are not part of this graph
    const rtTarget = localFragment(desc.rt);
    if (desc.id && isTransition(desc) && rtTarget) {
      transitions.push({
        id: desc.id,
        type: desc.type as TransitionType,
        title: desc.title,
        from: findContainers(desc.id, descriptors),
        to: rtTarget,
      });
    }
  }

  const stateIds = new Set<string>();
  for (const trans of transitions) {
    stateIds.add(trans.to);
    for (const from of trans.from) {
      stateIds.add(from);
    }
  }
  const states = descriptors.filter(d => d.id && stateIds.has(d.id));

  return { states, transitions };
}

/**
 * Find descriptors that contain the given descriptor (by href or inline id)
 */
export function findContainers(childId: string, descriptors: AlpsDescriptor[]): string[] {
  const containers: string[] = [];
  for (const desc of descriptors) {
    if (desc.id && Array.isArray(desc.descriptor)) {
      const contains = desc.descriptor.some(
        nested => nested.href === `#${childId}` || nested.id === childId
      );
      if (contains) {
        containers.push(desc.id);
      }
    }
  }
  return containers;
}

/**
 * Enumerate paths between two states (DFS, no state revisited within a path)
 */
export function findPaths(
  graph: StateGraph,
  from: string,
  to: string,
  maxPaths = 10,
  maxDepth = 10
): PathStep[][] {
  const edgesFrom = new Map<string, TransitionInfo[]>();
  for (const trans of graph.transitions) {
    for (const source of trans.from) {
      if (!edgesFrom.has(source)) {
        edgesFrom.set(source, []);
      }
      edgesFrom.get(source)!.push(trans);
    }
  }

  const paths: PathStep[][] = [];
  const visited = new Set<string>([from]);
  const current: PathStep[] = [];

  const dfs = (state: string): void => {
    if (paths.length >= maxPaths || current.length >= maxDepth) {
      return;
    }
    for (const trans of edgesFrom.get(state) || []) {
      if (visited.has(trans.to)) {
        continue;
      }
      current.push({ transition: trans.id, type: trans.type, to: trans.to });
      if (trans.to === to) {
        paths.push([...current]);
      } else {
        visited.add(trans.to);
        dfs(trans.to);
        visited.delete(trans.to);
      }
      current.pop();
      if (paths.length >= maxPaths) {
        return;
      }
    }
  };

  dfs(from);
  return paths;
}

/**
 * Format a path as a readable string: Home --goToCart(safe)--> ShoppingCart
 */
export function formatPath(from: string, path: PathStep[]): string {
  let result = from;
  for (const step of path) {
    result += ` --${step.transition}(${step.type})--> ${step.to}`;
  }
  return result;
}

/**
 * Collect ids of descriptors carrying any of the given tags
 * (space-separated tag attribute; nested descriptors included)
 */
export function getDescriptorIdsByTags(alpsData: AlpsDocument, tags: string[]): Set<string> {
  const wanted = new Set(tags.filter(Boolean));
  const ids = new Set<string>();
  walkDescriptors(alpsData.alps?.descriptor || [], desc => {
    if (!desc.id || !desc.tag) {
      return;
    }
    if (desc.tag.split(/\s+/).some(tag => wanted.has(tag))) {
      ids.add(desc.id);
    }
  });
  return ids;
}

/**
 * The part of the graph the selected tags show: the transitions and states
 * that carry a selected tag. A transition is drawn from its sources that carry
 * a selected tag, and from all its sources for each of its tags that none of
 * them carries. Tags that no transition carries show the transitions between
 * the states that carry any of them. Same rule as the HTML viewer's "Show
 * selected tags only" (collectVisibleDiagram).
 */
export function filterGraphByTags(alpsData: AlpsDocument, tags: string[]): StateGraph {
  const descriptors = alpsData.alps?.descriptor || [];
  const graph = extractGraph(alpsData);
  const selected = new Set(tags.filter(Boolean));
  const tagsById = new Map<string, string[]>();
  for (const desc of descriptors) {
    if (desc.id) {
      tagsById.set(desc.id, (desc.tag || '').split(/\s+/).filter(tag => selected.has(tag)));
    }
  }
  // Only called with ids of top-level descriptors, which are all in tagsById.
  const tagsOf = (id: string): string[] => tagsById.get(id)!;
  const transitionIds = new Set(descriptors.filter(isTransition).map(desc => desc.id));
  const drawable = graph.transitions.filter(trans => tagsById.has(trans.to) && !transitionIds.has(trans.to));
  const transitionTags = new Set(drawable.flatMap(trans => tagsOf(trans.id)));
  const hasStateOnlyTag = (id: string): boolean => tagsOf(id).some(tag => !transitionTags.has(tag));

  const shown = new Set<string>();
  for (const state of graph.states) {
    if (state.id && !transitionIds.has(state.id) && tagsOf(state.id).length > 0) {
      shown.add(state.id);
    }
  }
  const transitions: TransitionInfo[] = [];
  for (const trans of drawable) {
    const sources = trans.from.filter(source => !transitionIds.has(source));
    const from = new Set<string>();
    const ownTags = tagsOf(trans.id);
    if (ownTags.length > 0) {
      shown.add(trans.to);
      sources.filter(source => tagsOf(source).length > 0).forEach(source => from.add(source));
      for (const tag of ownTags) {
        if (!sources.some(source => tagsOf(source).includes(tag))) {
          sources.forEach(source => from.add(source));
        }
      }
    }
    if (hasStateOnlyTag(trans.to)) {
      sources.filter(hasStateOnlyTag).forEach(source => from.add(source));
    }
    if (from.size > 0) {
      transitions.push({ ...trans, from: [...from] });
      from.forEach(source => shown.add(source));
      shown.add(trans.to);
    }
  }
  const states = descriptors.filter(desc => desc.id && shown.has(desc.id));
  return { states, transitions };
}
