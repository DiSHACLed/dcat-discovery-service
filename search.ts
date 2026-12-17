import { NoRequiredShapeError, solveShapeQueryContainment, solveShapeSubsumption } from 'query-shape-detection';
import type { IHierarchy, IShape } from 'query-shape-detection';
import type { CatalogEntity, CatalogRecord, SearchCatalogResult, SearchEntityResult, ShapeGroup } from './types';
import type { DiscoveryInput } from './input';
import type { GroupResult } from './result/types';
import { RELEVANCE_ORDER } from './result/types';
import { toRelevanceDegree, toResult, toShapeResult } from './result/result';

function rank(result: GroupResult['result']): number {
  return RELEVANCE_ORDER.indexOf(result);
}

function groupInfo(group: ShapeGroup): Pick<GroupResult, 'role' | 'relation' | 'shapes'> {
  return {
    ...(group.role !== undefined && { role: group.role }),
    ...(group.relation !== undefined && { relation: group.relation }),
    shapes: group.shapes.map(shape => shape.name),
  };
}

/**
 * Assess one shape group. The shapes of the group decide; every other shape extracted for the resource, including
 * those of groups removed by role-based filtering, and the shapes that sh:node references lead to, only resolve
 * sh:node references.
 */
function assessGroup(entity: CatalogEntity, group: ShapeGroup, input: DiscoveryInput, hierarchy: IHierarchy): GroupResult {
  const inGroup = new Set(group.shapes.map(shape => shape.name));
  const available: IShape[] = [...entity.shapes, ...entity.linkedShapes];

  if (input.kind === 'query') {
    const result = solveShapeQueryContainment({
      query: input.query,
      shapes: group.shapes,
      dependentShapes: available.filter(shape => !inGroup.has(shape.name)),
    });
    return { ...groupInfo(group), result: toRelevanceDegree(result.result), query: toResult(result) };
  }

  // With hydra:returns, the data that the user provides must satisfy the shapes of the candidate; otherwise the data
  // of the candidate must satisfy the input SHACL shape.
  const reversed = input.role === 'hydra:returns';
  try {
    const result = solveShapeSubsumption(reversed
      ? { requiredShapes: group.shapes, requiredLinkedShapes: available, providedShapes: input.shapes, providedLinkedShapes: input.linkedShapes, hierarchy }
      : { requiredShapes: input.shapes, requiredLinkedShapes: input.linkedShapes, providedShapes: group.shapes, providedLinkedShapes: available, hierarchy });
    return { ...groupInfo(group), result: toRelevanceDegree(result.result), shape: toShapeResult(result) };
  } catch (e) {
    if (reversed && e instanceof NoRequiredShapeError) {
      return { ...groupInfo(group), result: 'WEAKLY_REJECTED', note: 'no shape of the group has SHACL targets, so nothing is known about the data it accepts' };
    }
    throw e;
  }
}

/**
 * The relevance degree of a resource: the most favourable result among its shape groups that role-based filtering
 * leaves, and REJECTED without any.
 */
function assessEntity(entity: CatalogEntity, input: DiscoveryInput, hierarchy: IHierarchy): SearchEntityResult {
  const role = input.kind === 'shape' ? input.role : undefined;
  const groups = entity.groups
    .filter(group => role === undefined || group.role !== role)
    .map(group => assessGroup(entity, group, input, hierarchy));
  const best = groups.reduce<GroupResult | undefined>(
    (current, group) => current === undefined || rank(group.result) < rank(current.result) ? group : current, undefined);
  return {
    entity: entity.entity,
    entityType: entity.entityType,
    relevance: best?.result ?? 'REJECTED',
    ...(best !== undefined && { group: best }),
    groups,
  };
}

/** The hierarchy of the retrieved catalogs and of the discovery request. */
function combinedHierarchy(store: CatalogRecord[], input: DiscoveryInput): IHierarchy {
  const request = input.kind === 'shape' ? input.hierarchy : {};
  return {
    subClassOf: [...store.flatMap(record => record.hierarchy.subClassOf), ...request.subClassOf ?? []],
    subPropertyOf: [...store.flatMap(record => record.hierarchy.subPropertyOf), ...request.subPropertyOf ?? []],
  };
}

export function search(store: CatalogRecord[], input: DiscoveryInput): SearchCatalogResult[] {
  const hierarchy = combinedHierarchy(store, input);
  return store.map(record => ({
    catalog: record.id,
    entities: record.entities
      .map(entity => assessEntity(entity, input, hierarchy))
      .sort((a, b) => rank(a.relevance) - rank(b.relevance)),
  }));
}
