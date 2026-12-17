import { ContainmentResult, ContainmentType as ContainmentTypeEnum } from 'query-shape-detection';
import type { IResult, IContainmentResult, IBindings, ITriple, IShapeSubsumptionResult } from 'query-shape-detection';
import type {
  Bindings,
  ContainmentTypeValue,
  RelevanceDegree,
  Result,
  ShapeResult,
  StarPatternContainment,
} from './types';

export function toRelevanceDegree(r: ContainmentResult): RelevanceDegree {
  switch (r) {
    case ContainmentResult.CONTAINED:       return "CONTAINED";
    case ContainmentResult.ALIGNED:         return "ALIGNED";
    case ContainmentResult.UNALINGED:       return "UNALIGNED";
    case ContainmentResult.WEAKLY_REJECTED: return "WEAKLY_REJECTED";
    case ContainmentResult.REJECTED:        return "REJECTED";
  }
}

function toContainmentTypeValue(t: ContainmentTypeEnum): ContainmentTypeValue {
  switch (t) {
    case ContainmentTypeEnum.FULL:    return "FULL";
    case ContainmentTypeEnum.PARTIAL: return "PARTIAL";
    case ContainmentTypeEnum.NONE:    return "NONE";
  }
}

function termValue(object: ITriple['object']): string {
  return Array.isArray(object)
    ? object.map(t => t.value).join(' ')
    : object.value;
}

function tripleToPlain(triple: ITriple) {
  return { subject: triple.subject, predicate: triple.predicate, object: termValue(triple.object) };
}

function toBindings(b: IBindings): Bindings {
  const rawBindings = b.getBindings();
  const bindings: Bindings['bindings'] = {};
  for (const [key, triple] of rawBindings) {
    bindings[key] = triple !== undefined ? tripleToPlain(triple) : undefined;
  }

  const shapesContained = b.getNestedContainedStarPatternNameShapesContained();
  const nestedContainedStarPatternShapesContained: Record<string, string[]> = {};
  for (const [key, shapes] of shapesContained) {
    nestedContainedStarPatternShapesContained[key] = shapes;
  }

  const containmentType = b.containmentType();

  return {
    isFullyBounded:   b.isFullyBounded(),
    containmentType:  { result: toContainmentTypeValue(containmentType.result) },
    shouldVisitShape: b.shouldVisitShape(),
    unboundedTriples: b.getUnboundedTriple().map(tripleToPlain),
    boundTriples:     b.getBoundTriple().map(tripleToPlain),
    bindings,
    nestedContainedStarPatterns: b.getNestedContainedStarPatternName().map(({ starPattern, shape, origin }) => ({
      starPattern,
      ...(shape !== undefined ? { shape } : {}),
      origin,
    })),
    nestedContainedStarPatternShapesContained,
  };
}

function toStarPatternContainment(c: IContainmentResult): StarPatternContainment {
  const bindings: Record<string, Bindings> = {};
  for (const [key, b] of c.bindings) {
    bindings[key] = toBindings(b);
  }

  return {
    result: toRelevanceDegree(c.result),
    ...(c.target !== undefined ? { target: c.target } : {}),
    bindings,
  };
}

export function toResult(r: IResult): Result {
  const visitShapeBoundedResource: Record<string, boolean> = {};
  for (const [shape, visited] of r.visitShapeBoundedResource) {
    visitShapeBoundedResource[shape] = visited;
  }

  const starPatternsContainment: Record<string, StarPatternContainment> = {};
  for (const [starPattern, containment] of r.starPatternsContainment) {
    starPatternsContainment[starPattern] = toStarPatternContainment(containment);
  }

  return {
    visitShapeBoundedResource,
    starPatternsContainment,
    ...(r.unsupported !== undefined ? { unsupported: r.unsupported } : {}),
  };
}

export function toShapeResult(r: IShapeSubsumptionResult): ShapeResult {
  const requiredShapes: ShapeResult['requiredShapes'] = {};
  for (const [shape, { result, providedShape, constraints }] of r.requiredShapes) {
    requiredShapes[shape] = {
      result: toRelevanceDegree(result),
      ...(providedShape !== undefined ? { providedShape } : {}),
      constraints: constraints.map(({ kind, predicate, outcome }) => ({
        kind,
        ...(predicate !== undefined ? { predicate } : {}),
        outcome,
      })),
    };
  }
  return { requiredShapes, ...(r.unsupported !== undefined ? { unsupported: r.unsupported } : {}) };
}
