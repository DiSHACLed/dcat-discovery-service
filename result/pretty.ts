import { RELEVANCE_ORDER } from './types';
import type { GroupResult } from './types';

const RESULT_WIDTH = Math.max(...RELEVANCE_ORDER.map(s => s.length));

function groupLabel(group: GroupResult): string {
  const role = group.role ?? 'no role';
  return `${role}: ${group.shapes.join(', ')}`;
}

export function prettyGroupResult(group: GroupResult): string[] {
  const lines = [`      ${group.result.padEnd(RESULT_WIDTH)}  ${groupLabel(group)}${group.note ? `  (${group.note})` : ''}`];
  for (const [starPattern, c] of Object.entries(group.query?.starPatternsContainment ?? {})) {
    const shape = c.target?.[0] ? `  ${c.target[0]}` : '';
    lines.push(`          ${starPattern.padEnd(20)}  →  ${c.result.padEnd(RESULT_WIDTH)}${shape}`);
  }
  for (const [required, r] of Object.entries(group.shape?.requiredShapes ?? {})) {
    const provided = r.providedShape ? `  ←  ${r.providedShape}` : '';
    lines.push(`          ${required}  →  ${r.result.padEnd(RESULT_WIDTH)}${provided}`);
  }
  return lines;
}
