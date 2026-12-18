export const measures = {
  accuracy: 'Accuracy', balanced_accuracy: 'Balanced accuracy', macro_f1: 'Macro F1',
  mel_recall: 'Melanoma recall', mel_precision: 'Melanoma precision',
}
export function parseCandidate(text) {
  const r = JSON.parse(text)
  const valid = m => Object.keys(measures).every(k => Number.isFinite(m?.[k]) && m[k] >= 0 && m[k] <= 1)
  if (r?.schema !== 'skinfair-9.8' || r.split !== 'e6e3e0d79c5d588a8d393f46c8af2a306f45d5743b0e680fa7f6ce09b07b7352' ||
      !/^[a-f0-9]{64}$/.test(r.sha256) || !Array.isArray(r.history) || !r.history.every(valid) ||
      !Number.isInteger(r.selected) || r.selected < 1 || r.selected > r.history.length || !valid(r.test)) {
    throw Error('Invalid candidate report')
  }
  return r
}
