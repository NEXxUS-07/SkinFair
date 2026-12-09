import { useMemo } from 'react'
import { useTheme } from '../context/ThemeContext'

/** Concrete colours for Recharts (SVG attributes cannot read CSS variables). */
export default function useChartTheme() {
  const { resolved } = useTheme()
  return useMemo(() => {
    const dark = resolved === 'dark'
    return {
      dark,
      grid: dark ? '#26302C' : '#EEF1F0',
      axis: dark ? '#919D98' : '#6E7773',
      label: dark ? '#C4CEC9' : '#3D4643',
      before: dark ? '#4A5A53' : '#B4BDB9',
      after: dark ? '#4ADE80' : '#1E9E57',
      cursor: dark ? 'rgba(148,184,163,.08)' : '#F1F4F3',
      tooltip: {
        borderRadius: 12, fontSize: 12, padding: '8px 12px',
        background: dark ? '#121816' : '#fff', border: `1px solid ${dark ? '#26302C' : '#E6EAE8'}`,
        color: dark ? '#ECF2EF' : '#111714', boxShadow: '0 8px 24px -8px rgba(12,20,16,.25)',
      },
    }
  }, [resolved])
}
