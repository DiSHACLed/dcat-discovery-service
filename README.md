This is a mu-microservice (using the [mu-javascript-template](https://github.com/mu-semtech/mu-javascript-template)) implementing the
discovery flow of the [DiSHACLed DCAT shape annotation specification](https://dishacled.github.io/dcat-shape-annotation-specification/).

Given a discovery request — an input SPARQL query, or an input SHACL shape with an optional shape role — it scans one or more configured DCAT-AP catalog sources loaded into memory, finds `dcat:Dataset`, `dcat:Distribution`, and `dcat:DataService` entities that have associated SHACL shapes, and returns for each entity its relevance degree, computed with the subsumption algorithms of the [DiSHACLed subsumption specification](https://dishacled.github.io/subsumption-specification/), as implemented by [subsumption-implementation](https://github.com/DiSHACLed/subsumption-implementation).

The service does **not** expose a catalog of its own, **nor** does it generate shapes.

# How it works

1. **On startup**, for all catalog sources (SPARQL endpoints or links to RDF files) listed in `CATALOG_SOURCES`, the service does the following:
   + look for dcat entities; `dcat:Dataset`, `dcat:Distribution`, and `dcat:DataService`
   + for each of these entities, look for any associated SHACL shapes via the following annotations:
     - `sh:shapesGraph`
     - `dct:conformsTo`
     - `dcat:qualifiedRelation`, keeping the `dcat:Relationship` and its `dcat:hadRole`
   + divide the shapes of each entity into **shape groups**: each `dcat:Relationship` with the role `hydra:expects` or `hydra:returns`, but not both, forms a group of its own, which describes one input or output; all other shapes form one more group, which describes the data of the entity as a whole;
   + load the shapes that `sh:node` references of these shapes lead to, directly or transitively, so that references resolve;
   + load the `rdfs:subClassOf` and `rdfs:subPropertyOf` statements of the catalog;
   + parse each shape with `shaclShapeFromQuads`, keeping all of this in memory.
2. On a `/search` request:
   + with a shape role, the shape groups whose role equals it are left out;
   + each remaining shape group is assessed on its own, never together with another: with an input SPARQL query through query-shape subsumption (`solveShapeQueryContainment`), with an input SHACL shape through shape-shape subsumption (`solveShapeSubsumption`). Without a role or with `hydra:expects`, the input shape is the required shape and the shapes of the group the provided shapes; with `hydra:returns`, the other way round, to find the data services that accept data of the input shape;
   + the relevance degree of an entity is the most favourable result among its groups, and `REJECTED` when role-based filtering leaves none.
3. The response lists, per catalog source, each entity ordered by relevance degree, together with the shape group that gave its relevance degree, and the result of each group.
4. A separate `POST /reload` endpoint allows what has been done in step (1) for a specific catalog (without restarting the service).

A SHACL shape without targets (`sh:targetClass`, `sh:targetNode`, `sh:targetSubjectsOf`, `sh:targetObjectsOf`) applies to no node on its own: it is only taken into account where another shape refers to it through `sh:node`. A catalog shape needs targets to make an entity relevant, and so does an input SHACL shape: a request with an input shape without targets gets a `400 Bad Request`.

---

# In-memory data model

After startup (and after each `POST /reload`), the service holds all catalog data in a single array:

```ts
const catalogStore: CatalogRecord[] = [];
```

The types that make up this store (see `types.ts`):

- A `CatalogRecord` has the `entities` of a catalog source, and its `hierarchy` of `rdfs:subClassOf` and `rdfs:subPropertyOf` statements.
- Each `CatalogEntity` has a `shapes` array — one `IShape` per shape IRI found via `sh:shapesGraph`, `dct:conformsTo`, or `dcat:qualifiedRelation` — its shape `groups`, each with an optional `role` (`hydra:expects` or `hydra:returns`) and `relation`, and the `linkedShapes` that `sh:node` references lead to. The shape's IRI is available as `shape.name`.
- `IShape` is the type returned by `shaclShapeFromQuads` from the [subsumption-implementation](https://github.com/DiSHACLed/subsumption-implementation) library.

# Configuration

`CATALOG_SOURCES` (defined in config/sources.ts) is **required**. The service will refuse to start without it.

# API

## `GET /search` and `POST /search`

Assesses the discovery request against all in-memory catalog entities. `GET` takes the parameters as query parameters, `POST` as a JSON body (`Content-Type: application/json`):

| Parameter | Description |
|-----------|-------------|
| `query`    | An input SPARQL query. |
| `shape`    | An input SHACL shape, in the RDF serialization `format`. |
| `format`   | The serialization of `shape`: `text/turtle` (default), `application/trig`, `application/n-triples`, or `application/n-quads`. |
| `shapeIri` | The IRI of the input shape within `shape`. By default, every node shape of `shape` that has SHACL targets is an input shape; the other node shapes only resolve `sh:node` references. |
| `role`     | The shape role of the input shape, `hydra:expects` or `hydra:returns` (or their full IRIs). With `hydra:expects`, the user expects data of the input shape: the service looks for entities whose data satisfies it, ignoring their `hydra:expects` groups. With `hydra:returns`, the user provides data of the input shape: the service looks for data services that accept it, ignoring their `hydra:returns` groups. It is ignored with a query. |

Exactly one of `query` and `shape` is required. A request that cannot be assessed — an invalid query or shape, a query without triple patterns, an input shape without SHACL targets, or an unknown role — gets a `400 Bad Request` with an `error` message.

The response lists all entities, per catalog source, ordered from the most to the least relevant. With `Accept: text/plain` (as curl sends by default), it is a readable summary; with `Accept: application/json`, it is:

```jsonc
{
  "results": [{
    "catalog": "water",
    "entities": [{
      "entity": "http://example.org/geocoder",
      "entityType": "dcat:DataService",
      // CONTAINED, ALIGNED, UNALIGNED, WEAKLY_REJECTED, or REJECTED
      "relevance": "CONTAINED",
      // the shape group that gave the relevance degree
      "group": {
        "role": "hydra:returns",
        "shapes": ["http://example.org/PlaceShape"],
        "result": "CONTAINED",
        // with an input SHACL shape: the result of each required shape, and the provided shape that gave it
        "shape": { "requiredShapes": { "http://example.org/MyPlaceShape": { "result": "CONTAINED", "providedShape": "http://example.org/PlaceShape", "constraints": [/* … */] } } }
        // with an input SPARQL query instead: "query": { "starPatternsContainment": { … }, "visitShapeBoundedResource": { … } }
      },
      // the result of every shape group that role-based filtering left
      "groups": [/* … */]
    }]
  }]
}
```

### Example requests

```bash
QUERY='PREFIX foaf: <http://xmlns.com/foaf/0.1/>
PREFIX schema: <http://schema.org/>

SELECT ?person ?friend WHERE {
  ?person schema:birthDate ?date ;
          foaf:name ?name .
  ?person foaf:knows ?friend.
}'

curl -G http://localhost/discovery/search \
  --data-urlencode "query=${QUERY}"
```

To find the data services that accept addresses with a street address, the next component of a pipeline that produces them:

```bash
SHAPE='@prefix sh: <http://www.w3.org/ns/shacl#> . @prefix ex: <http://example.org/> .
@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .

ex:MyStreetShape a sh:NodeShape ;
  sh:targetClass ex:Address ;
  sh:property [ sh:path ex:streetAddress ; sh:datatype xsd:string ; sh:minCount 1 ] .'

curl -G http://localhost/discovery/search \
  --data-urlencode "shape=${SHAPE}" \
  --data-urlencode "role=hydra:returns"
```

Direct access (dev port, bypasses dispatcher):

```bash
curl -G http://localhost:7777/search \
  --data-urlencode "query=${QUERY}"
```

## `GET /index`

Lists the catalog store: per catalog source, its entities with their shapes, shape groups and linked shapes.

## `POST /reload`

Reloads the relevant data (see step 1 from earlier) from a single catalog source into memory without restarting the service.
The request body must be a JSON object whose `id` is the key of the corresponding source in `CATALOG_SOURCES`.

### Error responses

| Status | Condition |
|--------|-----------|
| `400 Bad Request` | Index is not within scope of `CATALOG_SOURCES` |
| `500 Internal Server Error` | The source could not be fetched or parsed |

A typical use case is to call `POST /reload` after the shape-generation-service has annotated new distributions, rather than restarting the container.

# Subsumption library

This service depends on [`subsumption-implementation`](https://github.com/DiSHACLed/subsumption-implementation) (formerly `query-shape-matching-algorithm`), imported as `query-shape-detection` — a TypeScript library that implements query-shape subsumption between SPARQL queries and SHACL shapes, and shape-shape subsumption between SHACL shapes.

The repository is included as a local clone at `./query-shape-matching-algorithm`, which must be built (`npm install && npm run build` inside it). Reference it with a `file:` path so that local modifications are picked up automatically:

```json
"dependencies": {
  "query-shape-detection": "file:./query-shape-matching-algorithm"
}
```

The service needs a version with shape-shape subsumption (`solveShapeSubsumption`), and in which shapes without targets are ignored.

## Key functions

```ts
import {
  generateQuery,
  shaclShapeFromQuads,
  solveShapeQueryContainment,
  solveShapeSubsumption,
  ContainmentResult,
} from 'query-shape-detection';
import { Parser as SPARQLParser } from '@traqula/parser-sparql-1-1';
import { toAlgebra } from '@traqula/algebra-sparql-1-1';

// 1. Parse the client's SPARQL query into star patterns
const query = generateQuery(toAlgebra(new SPARQLParser().parse(sparqlString)));

// 2. Parse a SHACL shape from quads
//    quads: RDF.Quad[] fetched from the triplestore or an RDF file
//    shapeIri: the IRI of the sh:NodeShape to parse
const shape = await shaclShapeFromQuads(quads, shapeIri);

// 3. Query-shape subsumption of a query against the shapes of one shape group; the other shapes of the entity only
//    resolve sh:node references
const result = solveShapeQueryContainment({ query, shapes: group.shapes, dependentShapes });
// result.result: ContainmentResult, the aggregate result
// result.starPatternsContainment: Map<starPatternName, IContainmentResult>
// result.visitShapeBoundedResource: Map<shapeName, boolean>

// 4. Shape-shape subsumption of the shapes of one shape group against an input shape
const shapeResult = solveShapeSubsumption({
  requiredShapes: [inputShape], requiredLinkedShapes: requestShapes,
  providedShapes: group.shapes, providedLinkedShapes: entityShapes,
  hierarchy,
});
// shapeResult.result: ContainmentResult; shapeResult.requiredShapes: Map<shapeName, { result, providedShape?, constraints }>
```
