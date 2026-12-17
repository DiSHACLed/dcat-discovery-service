import type { CatalogEntity, CatalogRecord, SearchCatalogResult, SearchEntityResult } from './types';
import { prettyGroupResult } from './result/pretty';

function sourceLabel(record: CatalogRecord): string {
  const { source: inner, graph } = record.source;
  const graphPart = graph ? ` (graph: ${graph})` : '';
  const base = typeof inner === 'function'
    ? 'custom queryable'
    : inner.type === 'sparql'
      ? `sparql @ ${inner.endpoint}`
      : `rdf @ ${inner.url}`;
  return `${base}${graphPart}`;
}

function prettyCatalogEntity(entity: CatalogEntity): string[] {
  const lines = [`      · ${entity.entityType.padEnd(20)} ${entity.entity}`];
  for (const group of entity.groups)
    lines.push(`          ${(group.role ?? 'no role').padEnd(14)} ${group.shapes.map(s => s.name).join(', ')}`);
  if (entity.linkedShapes.length > 0)
    lines.push(`          ${'via sh:node'.padEnd(14)} ${entity.linkedShapes.map(s => s.name).join(', ')}`);
  return lines;
}

function prettyCatalogRecord(record: CatalogRecord): string[] {
  const lines = ['', `[${record.id}] ${sourceLabel(record)}`];
  if (record.entities.length === 0) {
    lines.push('    (no entities)');
  } else {
    lines.push(`    ${record.entities.length} entit${record.entities.length !== 1 ? 'ies' : 'y'}:`);
    for (const entity of record.entities)
      lines.push(...prettyCatalogEntity(entity));
  }
  return lines;
}

export function prettyCatalogStore(store: CatalogRecord[]): string {
  const lines = [`=== Catalog Store (${store.length} source${store.length !== 1 ? 's' : ''}) ===`];
  for (const record of store)
    lines.push(...prettyCatalogRecord(record));
  return lines.join('\n');
}

function prettySearchEntityResult(result: SearchEntityResult): string[] {
  return [`    ${result.relevance} [${result.entityType}] ${result.entity}`, ...result.groups.flatMap(prettyGroupResult)];
}

function prettySearchCatalogResult(result: SearchCatalogResult): string[] {
  const lines = ['', `  catalog: ${result.catalog}`];
  for (const entity of result.entities)
    lines.push(...prettySearchEntityResult(entity));
  return lines;
}

export function prettySearchResults(inputLabel: string, results: SearchCatalogResult[]): string {
  const lines = [`=== /search ===`, inputLabel];
  if (results.length === 0) {
    lines.push('  (no matches)');
  } else {
    for (const result of results)
      lines.push(...prettySearchCatalogResult(result));
  }
  return lines.join('\n');
}
