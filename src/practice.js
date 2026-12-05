// Practice ring: 1-2 gentle generation-1 house bots, no hunting, extra forgiving bot reactions.
export const PRACTICE_BOTS = [
  { id: 'peacemaker', name: 'The Cheer', color: '#c77dff', build: 'balanced', version: 1, author: 'House', model: 'House', house: true, origin: 'bots' },
  { id: 'titfortat', name: 'Payback', color: '#4ea8de', build: 'balanced', version: 1, author: 'House', model: 'House', house: true, origin: 'bots' },
];
export function practiceLineup(n = 1) { return PRACTICE_BOTS.slice(0, Math.max(1, Math.min(2, n))); }
