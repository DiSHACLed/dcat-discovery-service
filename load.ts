import * as fs from 'fs';
import * as url from 'url';
import * as path from 'path';
import type * as RDF from '@rdfjs/types';
import { shaclShapeFromQuads } from 'query-shape-detection';
import type { IShape } from 'query-shape-detection';
import type { CatalogSource, CatalogRecord, CatalogEntity, EntityType, Hierarchy, Queryable, ShapeGroup, ShapeRole } from './types';
import { HYDRA_EXPECTS, HYDRA_RETURNS, isNonEmpty, filterNonNil } from './types';
import { constructQueryable } from './queryable';

const RELEVANT_QUADS_TEMPLATE = fs.readFileSync(
  path.join(path.dirname(url.fileURLToPath(import.meta.url)), 'relevant-quads.sparql'),
  'utf-8'
);

function relevantQuads(queryable: Queryable, shapeIri: string, shapesGraph?: string): Promise<RDF.Quad[]> {
  const query = RELEVANT_QUADS_TEMPLATE
    .replaceAll('<SHAPE_IRI>', `<${shapeIri}>`)
    .replace('<GRAPH_SCOPE>', shapesGraph ? `GRAPH <${shapesGraph}>` : '');
  return queryable.queryQuads(query);
}

const IRI_TO_ENTITY_TYPE: Record<string, EntityType> = {
  'http://www.w3.org/ns/dcat#Dataset':      'dcat:Dataset',
  'http://www.w3.org/ns/dcat#Distribution': 'dcat:Distribution',
  'http://www.w3.org/ns/dcat#DataService':  'dcat:DataService',
};

const HYDRA_ROLES: Record<string, ShapeRole> = {
  [HYDRA_EXPECTS]: 'hydra:expects',
  [HYDRA_RETURNS]: 'hydra:returns',
};

function curie(iri: string): EntityType {
  const type = IRI_TO_ENTITY_TYPE[iri];
  if (!type) throw new Error(`Unexpected entity type IRI: ${iri}`);
  return type;
}

function graphScope(body: string, graph?: string): string {
  return graph ? `GRAPH <${graph}> { ${body} }` : body;
}

type Row = {
  resource: string;
  type: EntityType;
  shapeIri: string;
  shapesGraph?: string;
  // the dcat:Relationship through which the shape was found, and one of its dcat:hadRole values
  relation?: RDF.Term;
  role?: string;
};

async function queryRows(queryable: Queryable, sparql: string): Promise<Row[]> {
  const rows: Row[] = [];
  const bindings = await queryable.queryBindings(sparql);
  for await (const b of bindings) {
    const shapesGraph = b.get('shapesGraph')?.value;
    const relation = b.get('relation');
    const role = b.get('role')?.value;
    rows.push({
      resource: b.get('resource')!.value,
      type:     curie(b.get('type')!.value),
      shapeIri: b.get('shape')!.value,
      ...(shapesGraph !== undefined && { shapesGraph }),
      ...(relation !== undefined && { relation }),
      ...(role !== undefined && { role }),
    });
  }
  return rows;
}

/** A shape as extracted for a resource: where it is, and through which dcat:Relationship it was found, if any. */
type ExtractedShape = { shapeIri: string; shapesGraph?: string };

/** The parsed shapes of a catalog source, by IRI and shapes graph, parsed once. */
class ShapeCache {
  private readonly shapes = new Map<string, Promise<IShape | null>>();

  public constructor(private readonly queryable: Queryable) {}

  public get({ shapeIri, shapesGraph }: ExtractedShape): Promise<IShape | null> {
    const key = `${shapesGraph ?? ''}\0${shapeIri}`;
    let shape = this.shapes.get(key);
    if (shape === undefined) {
      shape = relevantQuads(this.queryable, shapeIri, shapesGraph)
        .then(quads => shaclShapeFromQuads(quads, shapeIri))
        .then(parsed => parsed instanceof Error ? null : parsed);
      this.shapes.set(key, shape);
    }
    return shape;
  }

  /**
   * The shapes that sh:node references of the given shapes lead to, directly or transitively, other than the given
   * shapes. A referenced shape is looked for in the shapes graph of the shape that references it.
   */
  public async linkedShapes(roots: { shape: IShape; shapesGraph?: string }[]): Promise<IShape[]> {
    const seen = new Set(roots.map(({ shape }) => shape.name));
    const linked: IShape[] = [];
    let frontier = roots;
    while (frontier.length > 0) {
      const references = frontier.flatMap(({ shape, shapesGraph }) => Array.from(shape.getLinkedShapeIri())
        .filter(shapeIri => !seen.has(shapeIri))
        .map(shapeIri => ({ shapeIri, ...(shapesGraph !== undefined && { shapesGraph }) })));
      for (const { shapeIri } of references) seen.add(shapeIri);
      const resolved = await Promise.all(references.map(async reference => {
        const shape = await this.get(reference);
        return shape === null ? null : { shape, ...(reference.shapesGraph !== undefined && { shapesGraph: reference.shapesGraph }) };
      }));
      frontier = filterNonNil(resolved);
      linked.push(...frontier.map(({ shape }) => shape));
    }
    return linked;
  }
}

/** The shape groups of a resource, see ShapeGroup. */
function shapeGroups(rows: Row[], shapes: Map<string, IShape>): ShapeGroup[] {
  const relations = new Map<string, { relation: RDF.Term; roles: Set<string>; shapes: Map<string, IShape> }>();
  const withoutRole = new Map<string, IShape>();
  for (const row of rows) {
    const shape = shapes.get(row.shapeIri);
    if (shape === undefined) continue;
    if (row.relation === undefined) {
      withoutRole.set(shape.name, shape);
      continue;
    }
    const key = `${row.relation.termType}\0${row.relation.value}`;
    let entry = relations.get(key);
    if (entry === undefined) {
      entry = { relation: row.relation, roles: new Set(), shapes: new Map() };
      relations.set(key, entry);
    }
    if (row.role !== undefined) entry.roles.add(row.role);
    entry.shapes.set(shape.name, shape);
  }

  const groups: ShapeGroup[] = [];
  for (const { relation, roles, shapes: relatedShapes } of relations.values()) {
    // a relationship with both roles has an undetermined role, and is assessed without role-based filtering
    const hydraRoles = Array.from(roles).filter(role => HYDRA_ROLES[role] !== undefined);
    const shapesOfRelation = Array.from(relatedShapes.values());
    if (hydraRoles.length === 1 && isNonEmpty(shapesOfRelation)) {
      groups.push({
        role: HYDRA_ROLES[hydraRoles[0]!]!,
        ...(relation.termType === 'NamedNode' && { relation: relation.value }),
        shapes: shapesOfRelation,
      });
    } else {
      for (const shape of shapesOfRelation) withoutRole.set(shape.name, shape);
    }
  }
  const shapesWithoutRole = Array.from(withoutRole.values());
  if (isNonEmpty(shapesWithoutRole)) groups.push({ shapes: shapesWithoutRole });
  return groups;
}

async function discoverCatalogEntities(queryable: Queryable, graph?: string): Promise<CatalogEntity[]> {
  const DCAT = 'http://www.w3.org/ns/dcat#';
  const DCT  = 'http://purl.org/dc/terms/';
  const SH   = 'http://www.w3.org/ns/shacl#';
  const PREFIXES = `PREFIX dcat: <${DCAT}> PREFIX dct: <${DCT}> PREFIX sh: <${SH}>`;
  const ALL_TYPES  = `VALUES ?type { dcat:Dataset dcat:Distribution dcat:DataService }`;
  const DATA_TYPES = `VALUES ?type { dcat:Dataset dcat:DataService }`;

  const rows = (await Promise.all([
    queryRows(queryable, `${PREFIXES}
      SELECT ?resource ?type ?shape WHERE {
        ${graphScope(`${ALL_TYPES} ?resource a ?type ; dct:conformsTo ?shape . ?shape a sh:NodeShape .`, graph)}
      }`),
    // the relationship and its roles decide the shape groups of the resource
    queryRows(queryable, `${PREFIXES}
      SELECT ?resource ?type ?shape ?relation ?role WHERE {
        ${graphScope(`${DATA_TYPES} ?resource a ?type ; dcat:qualifiedRelation ?relation . ?relation dct:relation ?shape .
          OPTIONAL { ?relation dcat:hadRole ?role . } ?shape a sh:NodeShape .`, graph)}
      }`),
    queryRows(queryable, `${PREFIXES}
      SELECT ?resource ?type ?shape ?shapesGraph WHERE {
        ${graphScope(`${ALL_TYPES} ?resource a ?type ; sh:shapesGraph ?shapesGraph .`, graph)}
        GRAPH ?shapesGraph { ?shape a sh:NodeShape . }
      }`),
  ])).flat();

  const byResource = new Map<string, { type: EntityType; rows: Row[] }>();
  for (const row of rows) {
    if (!byResource.has(row.resource)) byResource.set(row.resource, { type: row.type, rows: [] });
    byResource.get(row.resource)!.rows.push(row);
  }

  // parsing of each shape in parallel, once per shape IRI and shapes graph
  const cache = new ShapeCache(queryable);
  const entities = await Promise.all(Array.from(byResource.entries()).map(async ([entity, { type, rows }]) => {
    const extracted = new Map<string, ExtractedShape>();
    for (const { shapeIri, shapesGraph } of rows) {
      extracted.set(shapeIri, { shapeIri, ...(shapesGraph !== undefined && { shapesGraph }) });
    }
    const parsed = filterNonNil(await Promise.all(Array.from(extracted.values()).map(async location => {
      const shape = await cache.get(location);
      return shape === null ? null : { shape, ...(location.shapesGraph !== undefined && { shapesGraph: location.shapesGraph }) };
    })));
    const shapes = parsed.map(({ shape }) => shape);
    const groups = shapeGroups(rows, new Map(shapes.map(shape => [shape.name, shape])));
    if (!isNonEmpty(shapes) || !isNonEmpty(groups)) return null;
    const linkedShapes = await cache.linkedShapes(parsed);
    return { entity, entityType: type, shapes, groups, linkedShapes };
  }));
  return filterNonNil(entities);
}

/** The rdfs:subClassOf and rdfs:subPropertyOf statements between IRIs of a catalog. */
async function loadHierarchy(queryable: Queryable, graph?: string): Promise<Hierarchy> {
  const RDFS = 'http://www.w3.org/2000/01/rdf-schema#';
  const hierarchy: Hierarchy = { subClassOf: [], subPropertyOf: [] };
  try {
    const bindings = await queryable.queryBindings(`PREFIX rdfs: <${RDFS}>
      SELECT ?sub ?relation ?super WHERE {
        ${graphScope(`VALUES ?relation { rdfs:subClassOf rdfs:subPropertyOf } ?sub ?relation ?super .
          FILTER(isIRI(?sub) && isIRI(?super))`, graph)}
      }`);
    for await (const b of bindings) {
      const pair: [string, string] = [b.get('sub')!.value, b.get('super')!.value];
      (b.get('relation')!.value === `${RDFS}subClassOf` ? hierarchy.subClassOf : hierarchy.subPropertyOf).push(pair);
    }
  } catch (e) {
    console.warn(`[LOAD] Failed to load the class and property hierarchy: ${e}`);
  }
  return hierarchy;
}

export async function loadCatalog(id: string, source: CatalogSource): Promise<CatalogRecord | null> {
  const s = source.source;
  const label = typeof s === 'function'
    ? 'custom queryable'
    : s.type === 'sparql' ? s.endpoint : s.url;

  let queryable: Queryable;
  try {
    queryable = await constructQueryable(source);
  } catch (e) {
    console.warn(`[LOAD] Failed to load source ${id} (${label}): ${e}`);
    return null;
  }

  const [entities, hierarchy] = await Promise.all([
    discoverCatalogEntities(queryable, source.graph),
    loadHierarchy(queryable, source.graph),
  ]);
  if (!isNonEmpty(entities)) {
    console.warn(`[LOAD] No annotated entities found for source ${id} (${label}) — skipping catalog.`);
    return null;
  }
  return { id, source, entities, hierarchy };
}
