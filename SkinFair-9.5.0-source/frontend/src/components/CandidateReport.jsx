import { useState } from 'react'
import { Card } from './ui'
import { pct } from '../utils/classes'
import { parseCandidate, measures } from '../utils/candidate'

export default function CandidateReport() {
  const [report, setReport] = useState(null)
  const [error, setError] = useState(false)
  async function load(e) {
    const file = e.target.files[0]
    if (!file) return
    setError(false)
    setReport(null)
    try {
      if (file.size > 200000) throw Error()
      setReport(parseCandidate(await file.text()))
    } catch { setError(true) }
    e.target.value = ''
  }
  return <Card className="p-5 space-y-3">
    <h2 className="font-semibold text-ink">Kaggle training results</h2>
    <p className="text-sm text-muted">Open report.json from the SkinFair 9.8 notebook. The file stays on this device. The active classifier remains unchanged.</p>
    <input type="file" aria-label="Open Kaggle report" accept=".json" className="max-w-full text-sm" onChange={load} />
    {error && <p role="alert">Choose a complete SkinFair 9.8 report.json under 200 KB.</p>}
    {report && <div className="overflow-auto text-sm">
      <table className="w-full text-right tabular-nums">
        <caption className="text-left py-3">HAM10000 · EfficientNet-B0 · selected epoch {report.selected} of {report.history.length}</caption>
        <thead><tr><th className="text-left">Metric</th><th>First validation</th><th>Selected validation</th><th>Test</th></tr></thead>
        <tbody>{Object.entries(measures).map(([k,label]) => <tr key={k} className="border-t border-line">
          <th className="py-2 text-left font-medium">{label}</th>
          {[report.history[0], report.history[report.selected-1], report.test].map((m,i) => <td key={i}>{pct(m[k])}</td>)}
        </tr>)}</tbody>
      </table>
      <p className="text-muted mt-3">Research only. Scores use the highest probability class. Skin tone fairness and clinical safety remain unverified.</p>
      <p className="break-all text-xs mt-2">Checkpoint SHA-256 · {report.sha256}</p>
      <button className="mt-3 text-accent" onClick={() => setReport(null)}>Close report</button>
    </div>}
  </Card>
}
