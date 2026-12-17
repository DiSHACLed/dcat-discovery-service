import * as N3 from 'n3';
import type * as RDF from '@rdfjs/types';
import { Parser as SPARQLParser } from '@traqula/parser-sparql-1-1';
import { toAlgebra } from '@traqula/algebra-sparql-1-1';
import { declaresTargets, generateQuery, hierarchyFromQuads, shaclShapeFromQuads } from 'query-shape-detection';
import type { IHierarchy, IQuery, IShape } from 'query-shape-detection';
import { HYDRA_EXPECTS, HYDRA_RETURNS } from './types';
import type { ShapeRole } from './types';

const sparqlParser = new SPARQLParser();

const SH = 'http://www.w3.org/ns/shacl#';
const RDF_TYPE = 'http://www.w3.org/1999/02/22-rdf-syntax-ns#type';

/** The formal constraints of a discovery request: an input SPARQL query, or an input SHACL shape with an optional role. */
export type DiscoveryInput =
  | { kind: 'query'; query: IQuery }
  | {
    kind: 'shape';
    // the input SHACL shapes: the given shape, or else every node shape of the request with SHACL targets
    shapes: IShape[];
    // every node shape of the request, in which the sh:node references of the input shapes resolve
    linkedShapes: IShape[];
    // the rdfs:subClassOf and rdfs:subPropertyOf statements of the request
    hierarchy: IHierarchy;
    role?: ShapeRole;
  };

/** A discovery request that cannot be assessed; the client gets it back as a 400 response. */
export class InputError extends Error {}

/** The parameters of a discovery request, from the query string of a GET request or the JSON body of a POST request. */
export type DiscoveryParams = {
  query?: unknown;
  shape?: unknown;
  format?: unknown;
  shapeIri?: unknown;
  role?: unknown;
};

function optionalString(value: unknown, name: string): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string') throw new InputError(`${name} must be a string`);
  return value;
}

const ROLES: Record<string, ShapeRole> = {
  'hydra:expects': 'hydra:expects',
  'expects': 'hydra:expects',
  [HYDRA_EXPECTS]: 'hydra:expects',
  'hydra:returns': 'hydra:returns',
  'returns': 'hydra:returns',
  [HYDRA_RETURNS]: 'hydra:returns',
};

export async function parseDiscoveryRequest(params: DiscoveryParams): Promise<DiscoveryInput> {
  const query = optionalString(params.query, 'query');
  const shape = optionalString(params.shape, 'shape');
  if ((query === undefined) === (shape === undefined)) {
    throw new InputError('Provide either an input SPARQL query (query) or an input SHACL shape (shape)');
  }
  if (query !== undefined) {
    // a shape role only makes sense together with an input SHACL shape, so it is ignored with a query
    return { kind: 'query', query: parseQuery(query) };
  }

  const roleValue = optionalString(params.role, 'role');
  const role = roleValue === undefined ? undefined : ROLES[roleValue];
  if (roleValue !== undefined && role === undefined) {
    throw new InputError(`role must be hydra:expects or hydra:returns, not ${roleValue}`);
  }
  return parseShapeInput(shape!, optionalString(params.format, 'format') ?? 'text/turtle', optionalString(params.shapeIri, 'shapeIri'), role);
}

function parseQuery(text: string): IQuery {
  let query: IQuery;
  try {
    query = generateQuery(toAlgebra(sparqlParser.parse(text)));
  } catch (e) {
    throw new InputError(`Invalid SPARQL query: ${e instanceof Error ? e.message : e}`);
  }
  if (query.starPatterns.size === 0 && query.matchesAnyTriple !== true) {
    throw new InputError('The query has no triple pattern, so no relevance degree can be assigned' +
      (query.unsupported !== undefined ? `; discarded constructs: ${query.unsupported.join(', ')}` : ''));
  }
  return query;
}

async function parseShapeInput(text: string, format: string, shapeIri: string | undefined, role: ShapeRole | undefined): Promise<DiscoveryInput> {
  let quads: RDF.Quad[];
  try {
    quads = new N3.Parser({ format }).parse(text);
  } catch (e) {
    throw new InputError(`Invalid RDF (${format}): ${e instanceof Error ? e.message : e}`);
  }

  // the node shapes of the request: the instances of sh:NodeShape, the shape asked for, and what sh:node refers to
  const names = new Set<string>(shapeIri === undefined ? [] : [shapeIri]);
  for (const quad of quads) {
    if (quad.predicate.value === RDF_TYPE && quad.object.value === `${SH}NodeShape` && quad.subject.termType === 'NamedNode') {
      names.add(quad.subject.value);
    }
    if (quad.predicate.value === `${SH}node` && quad.object.termType === 'NamedNode') {
      names.add(quad.object.value);
    }
  }
  const parsed = await Promise.all(Array.from(names).map(name => shaclShapeFromQuads(quads, name)));
  const linkedShapes = parsed.filter((shape): shape is IShape => !(shape instanceof Error));

  let shapes: IShape[];
  if (shapeIri !== undefined) {
    const given = linkedShapes.find(shape => shape.name === shapeIri);
    if (given === undefined) {
      const error = parsed.find(shape => shape instanceof Error);
      throw new InputError(`No SHACL shape <${shapeIri}> in the request${error instanceof Error ? `: ${error.message}` : ''}`);
    }
    shapes = [given];
  } else {
    shapes = linkedShapes.filter(shape => declaresTargets(shape.targets));
  }
  // a shape without SHACL targets applies to no node, so it asks the data for nothing
  if (!shapes.some(shape => declaresTargets(shape.targets))) {
    throw new InputError('The input SHACL shape has no SHACL targets, so it applies to no node and no relevance degree can be assigned');
  }
  return {
    kind: 'shape',
    shapes,
    linkedShapes,
    hierarchy: hierarchyFromQuads(quads),
    ...(role !== undefined && { role }),
  };
}
