import { useRef } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'

/** 10.0: a scrolling list that only draws the rows on screen (plus a few), so thousands of items scroll smoothly.
 *  Rows may have different heights (they are measured). */
export default function VirtualList({ items, estimate = 72, className = '', render, getKey, overscan = 6, testid }) {
  const box = useRef(null)
  const v = useVirtualizer({ count: items.length, getScrollElement: () => box.current, estimateSize: () => estimate, overscan,
    getItemKey: getKey ? (i) => getKey(items[i]) : undefined })
  return (
    <div ref={box} className={`overflow-y-auto overscroll-contain ${className}`} data-testid={testid}>
      <div style={{ height: v.getTotalSize(), position: 'relative' }}>
        {v.getVirtualItems().map((r) => (
          <div key={r.key} data-index={r.index} ref={v.measureElement} style={{ position: 'absolute', top: 0, left: 0, right: 0, transform: `translateY(${r.start}px)` }}>
            {render(items[r.index], r.index)}
          </div>
        ))}
      </div>
    </div>
  )
}
