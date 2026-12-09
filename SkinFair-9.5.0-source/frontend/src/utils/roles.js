export const ADMIN_ROLES = ['admin', 'super_admin']
export const isAdmin = (u) => ADMIN_ROLES.includes(u?.role)
export const isSuperAdmin = (u) => u?.role === 'super_admin'
export const isPatient = (u) => u?.role === 'patient'
export const roleLabel = (r) => ({ super_admin: 'Super admin' })[r] || (r ? r[0].toUpperCase() + r.slice(1) : '')
