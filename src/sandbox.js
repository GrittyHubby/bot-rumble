// Compiles a strategy file (plain JS source) into callable functions with a restricted scope.
// The real isolation boundary in the browser is the Web Worker; this just removes easy footguns
// and makes Math.random deterministic (seeded per match) so replays stay exact.
import { mulberry32 } from './rng.js';

const BLOCKED = ['fetch', 'XMLHttpRequest', 'WebSocket', 'importScripts', 'postMessage', 'self', 'globalThis', 'window', 'document',
  'localStorage', 'sessionStorage', 'indexedDB', 'require', 'process', 'setTimeout', 'setInterval', 'Function', 'Date', 'performance',
  'navigator', 'caches', 'close', 'addEventListener', 'onmessage', 'Worker', 'module', 'exports'];

export function parseHeader(src) {
  const h = {};
  const block = (src.match(/\/\*([\s\S]*?)\*\//) || [, ''])[1];
  for (const line of block.split('\n')) {
    const mm = line.match(/@(\w+)\s+(.*)$/);
    if (mm) h[mm[1]] = mm[2].trim();
  }
  if (h.version) h.version = parseInt(h.version, 10) || 1;
  return h;
}

export function compileStrategy(src) {
  let rng = mulberry32(1);
  const SafeMath = Object.create(Math);
  SafeMath.random = () => rng();
  const log = [];
  const fakeConsole = { log: (...a) => { if (log.length < 20) log.push(a.map(String).join(' ').slice(0, 200)); } };
  const factory = new Function(...BLOCKED, 'Math', 'console',
    '"use strict";\n' + src + '\n;return { decide: typeof decide === "function" ? decide : null, onMatchEnd: typeof onMatchEnd === "function" ? onMatchEnd : null };');
  const fns = factory(...BLOCKED.map(() => undefined), SafeMath, fakeConsole);
  if (!fns.decide) throw new Error('strategy has no decide() function');
  return { ...fns, header: parseHeader(src), setSeed(s) { rng = mulberry32(s); }, log };
}
