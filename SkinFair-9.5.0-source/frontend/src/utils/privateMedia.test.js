import { expect, test } from 'vitest'
import { clearMedia, prepareMedia, signedPath, mediaPaths } from './privateMedia'

test('tickets stay local to their server and outside cached responses', async () => {
  const path = '/static/uploads/photo.jpg'
  const data = { items: [{ image_url: path },{ image_url: path }], ignored: '/static/avatars/a.jpg' }
  expect([...mediaPaths(data)]).toEqual([path])
  await prepareMedia(data, { post: async () => ({data:{[path]:path+'?ticket=demo'}}) }, 'clinic')
  expect(signedPath('clinic',path)).toContain('?ticket=')
  expect(signedPath('other',path)).toBe(path)
  expect(data.items[0].image_url).toBe(path)
  clearMedia()
  expect(signedPath('clinic',path)).toBe(path)
})
