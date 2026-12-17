import { app, errorHandler } from 'mu';
import type { NextFunction, Request, Response } from 'express';
import type { CatalogRecord } from './types';
import { filterNonNil } from './types';
import { loadCatalog } from './load';
import { search } from './search';
import { InputError, parseDiscoveryRequest } from './input';
import type { DiscoveryInput, DiscoveryParams } from './input';
import { prettyCatalogStore, prettySearchResults } from './pretty';
import { sources } from './config/sources';
import { MU_ID } from './config/sources';

export const catalogStore: CatalogRecord[] = filterNonNil(
  await Promise.all(Object.entries(sources).map(([id, src]) => loadCatalog(id, src)))
);
console.log(prettyCatalogStore(catalogStore));

// ─── GET /index ───────────────────────────────────────────────────────────────

app.get('/index', (req: Request, res: Response) => {
  if (req.accepts('application/json')) {
    return res.json(catalogStore.map(({ id, source, entities }) => ({
      id,
      source,
      entities: entities.map(({ entity, entityType, shapes, groups, linkedShapes }) => ({
        entity,
        entityType,
        shapes: shapes.map(s => s.toJson()),
        groups: groups.map(({ role, relation, shapes }) => ({
          ...(role !== undefined && { role }),
          ...(relation !== undefined && { relation }),
          shapes: shapes.map(s => s.name),
        })),
        linkedShapes: linkedShapes.map(s => s.toJson()),
      })),
    })));
  }
  res.type('text/plain').send(prettyCatalogStore(catalogStore));
});

// ─── GET and POST /search ─────────────────────────────────────────────────────
// The discovery request is either an input SPARQL query (`query`), or an input SHACL shape (`shape`, in the RDF
// serialization `format`, text/turtle by default), with optionally the IRI of the input shape (`shapeIri`) and a shape
// role (`role`: hydra:expects or hydra:returns). GET takes them as query parameters, POST as a JSON body.

function inputLabel(input: DiscoveryInput): string {
  if (input.kind === 'query')
    return `Query star patterns: ${Array.from(input.query.starPatterns.keys()).join(', ') || '(none)'}`;
  return `Input shapes: ${input.shapes.map(s => s.name).join(', ')}${input.role ? ` (role ${input.role})` : ''}`;
}

async function handleSearch(params: DiscoveryParams, req: Request, res: Response) {
  let input: DiscoveryInput;
  try {
    input = await parseDiscoveryRequest(params);
  } catch (e: unknown) {
    if (e instanceof InputError) return res.status(400).json({ error: e.message });
    throw e;
  }

  const results = search(catalogStore, input);
  const text = prettySearchResults(inputLabel(input), results);
  console.log(text);

  if (req.accepts('text/plain'))
    return res.type('text/plain').send(text);

  res.json({ results });
}

app.get('/search', (req: Request, res: Response, next: NextFunction) => {
  handleSearch(req.query as DiscoveryParams, req, res).catch(next);
});

app.post('/search', (req: Request, res: Response, next: NextFunction) => {
  handleSearch((req.body ?? {}) as DiscoveryParams, req, res).catch(next);
});

// ─── POST /reload ─────────────────────────────────────────────────────────────

async function reloadSource(id: string): Promise<void> {
  const record = await loadCatalog(id, sources[id]!);
  const existing = catalogStore.findIndex(r => r.id === id);
  if (record === null) {
    if (existing !== -1) catalogStore.splice(existing, 1);
  } else if (existing !== -1) {
    catalogStore.splice(existing, 1, record);
  } else {
    catalogStore.push(record);
  }
}

app.post('/reload', async (req: Request, res: Response) => {
  const body: { id?: unknown } = req.body;
  const id = typeof body?.id === 'string' ? body.id : undefined;
  const validIds = Object.keys(sources);
  if (id === undefined || !validIds.includes(id))
    return res.status(400).send(`id must be one of: ${validIds.join(', ')}`);

  try {
    await reloadSource(id);
    res.type('text/plain').send(prettyCatalogStore(catalogStore));
  } catch {
    res.status(500).send('Failed to reload source');
  }
});

// ─── POST /delta for mu-internal ──────────────────────────────────────────────────────────────

app.post('/delta', async (req: Request, res: Response) => {
  // we assume changeset has at least one dct:conformsTo (see rules.js of app)
  console.log('[DELTA] Received Changeset[]; refreshing mu index!');
  try {
    await reloadSource(MU_ID);
    console.log('[DELTA] Reloaded mu-internal due to dct:conformsTo change');
    console.log(prettyCatalogStore(catalogStore));
  } catch {
    console.error('[delta] Reload of mu-internal failed');
    return res.status(500).json({ error: 'Reload failed' });
  }
  res.status(200).end();
});

app.use(errorHandler);