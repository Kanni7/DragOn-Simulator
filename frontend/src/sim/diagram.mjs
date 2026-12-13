// Parses and validates a diagram.json: known parts, valid pins, one board.
// Used by the simulation and by the editor (to show warnings before Run).

import { BOARDS, boardPinNames } from './boards.mjs';
import { PART_TYPES, partPins } from './parts/index.mjs';

export function parseDiagram(diagram) {
  const warnings = [];
  const parts = Array.isArray(diagram?.parts) ? diagram.parts : [];
  const rawConnections = Array.isArray(diagram?.connections) ? diagram.connections : [];
  const byId = new Map();
  let board = null;

  for (const part of parts) {
    if (!part || typeof part.id !== 'string' || typeof part.type !== 'string') {
      warnings.push('A part is missing its "id" or "type".');
      continue;
    }
    if (byId.has(part.id)) warnings.push(`Duplicate part id "${part.id}".`);
    byId.set(part.id, part);
    if (BOARDS[part.type]) {
      if (board) warnings.push(`Only one board is supported; ignoring "${part.id}".`);
      else board = part;
    } else if (!PART_TYPES[part.type]) {
      warnings.push(`Part "${part.id}" (${part.type}) has no simulation model yet; it will not react.`);
    }
  }
  if (!board) warnings.push('No supported board in the diagram (Arduino Uno, Nano or Mega).');

  const validPins = (part) => (BOARDS[part.type] ? boardPinNames(BOARDS[part.type]) : partPins(part.type, part.attrs));
  const checkEndpoint = (endpoint) => {
    if (typeof endpoint !== 'string' || !endpoint.includes(':')) {
      warnings.push(`Bad connection endpoint ${JSON.stringify(endpoint)} (expected "part:pin").`);
      return false;
    }
    const i = endpoint.indexOf(':');
    const part = byId.get(endpoint.slice(0, i));
    if (!part) {
      warnings.push(`Connection uses unknown part "${endpoint.slice(0, i)}".`);
      return false;
    }
    const pins = validPins(part);
    if (pins && !pins.includes(endpoint.slice(i + 1))) {
      warnings.push(`Part "${part.id}" has no pin "${endpoint.slice(i + 1)}".`);
      return false;
    }
    return true;
  };

  const connections = [];
  for (const conn of rawConnections) {
    if (!Array.isArray(conn) || conn.length < 2) {
      warnings.push('A connection is not a [from, to, ...] array.');
      continue;
    }
    if (checkEndpoint(conn[0]) && checkEndpoint(conn[1])) connections.push(conn);
  }

  // Parts whose pins all go nowhere are usually a wiring mistake.
  const used = new Set(connections.flatMap((c) => [c[0].split(':')[0], c[1].split(':')[0]]));
  for (const part of byId.values()) {
    if (part !== board && PART_TYPES[part.type] && !used.has(part.id)) {
      warnings.push(`Part "${part.id}" is not connected to anything.`);
    }
  }

  return { board, byId, connections, warnings };
}
