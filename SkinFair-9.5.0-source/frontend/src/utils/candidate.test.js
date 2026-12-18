import { expect, test } from 'vitest'
import { parseCandidate, measures } from './candidate'
const m = Object.fromEntries(Object.keys(measures).map(k => [k, .7]))
const r = { schema: 'skinfair-9.8', split: 'e6e3e0d79c5d588a8d393f46c8af2a306f45d5743b0e680fa7f6ce09b07b7352', sha256: 'a'.repeat(64), selected: 1, history: [m], test: m }
test('loads candidate', () => expect(parseCandidate(JSON.stringify(r))).toEqual(r))
test.each([{selected:0},{split:'other'},{test:{...m,accuracy:3}},{schema:'skinfair-9.8-smoke'}])('rejects incompatible input %j', patch => {
  expect(() => parseCandidate(JSON.stringify({...r,...patch}))).toThrow()
})
