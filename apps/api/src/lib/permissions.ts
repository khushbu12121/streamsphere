export const ROLES = ['VIEWER', 'CONTENT_EDITOR', 'MEDIA_OPS', 'SUBSCRIPTION_SUPPORT', 'ADMIN'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = {
  'content:write': ['CONTENT_EDITOR', 'ADMIN'],
  'content:publish': ['CONTENT_EDITOR', 'ADMIN'],
  'content:read-drafts': ['CONTENT_EDITOR', 'MEDIA_OPS', 'ADMIN'],
  'taxonomy:write': ['CONTENT_EDITOR', 'ADMIN'],
  'media:upload': ['MEDIA_OPS', 'CONTENT_EDITOR', 'ADMIN'],
  'media:read': ['MEDIA_OPS', 'CONTENT_EDITOR', 'ADMIN'],
  'jobs:manage': ['MEDIA_OPS', 'ADMIN'],
  'subscriptions:manage': ['SUBSCRIPTION_SUPPORT', 'ADMIN'],
  'sessions:manage': ['SUBSCRIPTION_SUPPORT', 'MEDIA_OPS', 'ADMIN'],
  'users:read': ['SUBSCRIPTION_SUPPORT', 'ADMIN'],
  'users:manage': ['ADMIN'],
  'analytics:read': ['CONTENT_EDITOR', 'MEDIA_OPS', 'SUBSCRIPTION_SUPPORT', 'ADMIN'],
  'audit:read': ['ADMIN', 'SUBSCRIPTION_SUPPORT'],
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role, perm: Permission) {
  return (PERMISSIONS[perm] as readonly Role[]).includes(role);
}

export function permissionsFor(role: Role): Permission[] {
  return (Object.keys(PERMISSIONS) as Permission[]).filter((p) => can(role, p));
}
