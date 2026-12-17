import type { ShapeRole } from '../types';

/** The subsumption results, from the most to the least favourable. */
export type RelevanceDegree = "CONTAINED" | "ALIGNED" | "UNALIGNED" | "WEAKLY_REJECTED" | "REJECTED";

export const RELEVANCE_ORDER: RelevanceDegree[] = ["CONTAINED", "ALIGNED", "UNALIGNED", "WEAKLY_REJECTED", "REJECTED"];

export type ContainmentTypeValue = "FULL" | "PARTIAL" | "NONE";

export type ContainmentType = {
  result: ContainmentTypeValue;
};

export type DependentStarPattern = {
  starPattern: string;
  shape?: string[];
  origin: string;
};

/** Mirrors IBindings — all method return values captured as plain data fields. */
export type Bindings = {
  isFullyBounded: boolean;
  containmentType: ContainmentType;
  shouldVisitShape: boolean;
  unboundedTriples: { subject: string; predicate: string; object: string }[];
  boundTriples:     { subject: string; predicate: string; object: string }[];
  bindings: Record<string, { subject: string; predicate: string; object: string } | undefined>;
  nestedContainedStarPatterns: DependentStarPattern[];
  nestedContainedStarPatternShapesContained: Record<string, string[]>;
};

/** Mirrors IContainmentResult. */
export type StarPatternContainment = {
  result: RelevanceDegree;
  target?: string[];
  bindings: Record<string, Bindings>;
};

/** The query-shape subsumption result of a shape group; mirrors IResult. */
export type Result = {
  visitShapeBoundedResource: Record<string, boolean>;
  starPatternsContainment: Record<string, StarPatternContainment>;
  // constructs of the input query outside the supported profile, which were discarded
  unsupported?: string[];
};

/** Mirrors IShapeConstraintOutcome. */
export type ConstraintOutcome = {
  kind: "property" | "negative" | "closed" | "disjunction" | "unsupported";
  predicate?: string;
  outcome: "met" | "possible" | "excluded" | "unknown";
};

/** The shape-shape subsumption result of a shape group; mirrors IShapeSubsumptionResult. */
export type ShapeResult = {
  // the result of each required shape, and the provided shape that gave it
  requiredShapes: Record<string, { result: RelevanceDegree; providedShape?: string; constraints: ConstraintOutcome[] }>;
  // constructs of the required shapes outside the supported profile
  unsupported?: string[];
};

/** The result of one shape group. */
export type GroupResult = {
  role?: ShapeRole;
  relation?: string;
  shapes: string[];
  result: RelevanceDegree;
  // with an input SPARQL query
  query?: Result;
  // with an input SHACL shape
  shape?: ShapeResult;
  // why the group has a result without the algorithm
  note?: string;
};
