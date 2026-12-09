import { metricsApi } from '../utils/api'
import useAsync from './useAsync'

export const useMetrics = () => useAsync(() => metricsApi.fairness(), [])
// the home's numbers are kept on the device (per user) so the home shows at once, then refreshes
export const useDashboard = (userId = '') => useAsync(() => metricsApi.dashboard(), [], userId ? `dash_${userId}` : '')
