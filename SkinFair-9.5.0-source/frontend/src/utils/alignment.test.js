import { expect, test } from 'vitest'
import { alignment } from './alignment'

test('direction follows the on-screen spot including selfie mode', () => {
  const target = { centre: [.75,.5], outline: [[.75,.4],[.8,.5],[.75,.6]] }
  expect(alignment(target).hint).toContain('left')
  expect(alignment(target,true).hint).toContain('right')
  expect(alignment(target,true).points).toMatch(/^0.25,0.4/)
  expect(alignment({...target,centre:[.5,.2]}).hint).toContain('down')
  expect(alignment({...target,centre:[.5,.5]}).hint).toBeNull()
  expect(alignment(null)).toBeNull()
})
