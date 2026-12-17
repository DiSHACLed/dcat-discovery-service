import type * as RDF from '@rdfjs/types';
import type { IShape } from 'query-shape-detection';
import type { GroupResult, RelevanceDegree } from './result/types';

export type SparqlSource  = { type: "sparql"; endpoint: string };
export type RdfSource     = { type: "rdf"; url: string; format: string };

export type Queryable = {
  queryBindings: (sparql: string) => Promise<AsyncIterable<RDF.Bindings>>;
  queryQuads:    (sparql: string) => Promise<RDF.Quad[]>;
};

export type CatalogSource = {
  source: SparqlSource | RdfSource | (() => Queryable | Promise<Queryable>);
  graph?: string;
};

export type EntityType = "dcat:Dataset" | "dcat:Distribution" | "dcat:DataService";

export type NonEmptyArray<T> = [T, ...T[]];

export function isNonEmpty<T>(arr: T[]): arr is NonEmptyArray<T> {
  return arr.length > 0;
}

export function filterNonNil<T>(arr: (T | null)[]): T[] {
  const result: T[] = [];
  for (const x of arr) { if (x !== null) result.push(x); }
  return result;
}

export const HYDRA_EXPECTS = 'http://www.w3.org/ns/hydra/core#expects';
export const HYDRA_RETURNS = 'http://www.w3.org/ns/hydra/core#returns';

/** The roles of the shapes of a data service: the data it accepts as input, or returns as output. */
export type ShapeRole = "hydra:expects" | "hydra:returns";

/**
 * A shape group of a resource: the shapes of one `dcat:Relationship` with the role `hydra:expects` or `hydra:returns`,
 * but not both, which describe one input or output; or, without role, all its other shapes, which describe its data as
 * a whole. Each group is assessed on its own.
 */
export type ShapeGroup = {
  role?: ShapeRole;
  // the IRI of that dcat:Relationship, when it has one
  relation?: string;
  shapes: NonEmptyArray<IShape>;
};

export type CatalogEntity = {
  entity: string;
  entityType: EntityType;
  // every shape extracted for the entity, once
  shapes: NonEmptyArray<IShape>;
  groups: NonEmptyArray<ShapeGroup>;
  // the shapes that sh:node references of its shapes lead to, directly or transitively, and that were not extracted
  linkedShapes: IShape[];
};

/** The rdfs:subClassOf and rdfs:subPropertyOf statements of a catalog, as [sub, super] pairs of IRIs. */
export type Hierarchy = {
  subClassOf: [string, string][];
  subPropertyOf: [string, string][];
};

export type CatalogRecord = {
  id: string;
  source: CatalogSource;
  entities: NonEmptyArray<CatalogEntity>;
  hierarchy: Hierarchy;
};

export type SearchEntityResult = {
  entity: string;
  entityType: EntityType;
  // the most favourable result among the shape groups left after role-based filtering, and REJECTED without any
  relevance: RelevanceDegree;
  // the shape group that gave the relevance degree
  group?: GroupResult;
  // the result of each shape group left after role-based filtering
  groups: GroupResult[];
};

export type SearchCatalogResult = {
  catalog: string;
  // ordered by relevance degree, most relevant first
  entities: SearchEntityResult[];
};
