import { expect, test } from 'vitest'
import { clinicalGuidance, URGENCY } from './conditions'
import { summaryText } from './share'

const acne = { skin_conditions: [{ name: 'Acne and Rosacea', probability: 0.29 }] }
test('low certainty does not display routine care', () => {
  expect(clinicalGuidance(acne).urgency).toBe(URGENCY.medium)
})
test('screening alert takes precedence in the result and spoken summary', () => {
  const alert = { ...acne, malignancy_risk: { flag: true } }
  expect(clinicalGuidance(alert).urgency).toBe(URGENCY.high)
  expect(summaryText(alert)).toContain('prompt dermatologist review')
})
