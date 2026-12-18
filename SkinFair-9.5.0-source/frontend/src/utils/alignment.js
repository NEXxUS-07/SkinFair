// Coordinates are in the exact square sampled from the video, before mirroring.
export function alignment(lesion, mirror = false) {
  if (!lesion?.centre || !lesion.outline?.length) return null
  const [x, y] = lesion.centre
  const dx = (x - .5) * (mirror ? -1 : 1)
  const dy = y - .5
  const direction = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'left' : 'right') : (dy > 0 ? 'up' : 'down')
  return {
    points: lesion.outline.map(([a,b]) => [mirror ? 1 - a : a, b].join(',')).join(' '),
    hint: Math.hypot(dx, dy) > .13 ? `Move the spot ${direction} on screen` : null,
  }
}
