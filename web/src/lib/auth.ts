import type { Profile, Role } from './types';

export function resolveProfileRole(profiles: Profile[], authUserId: string | null | undefined): { role: Role | null; agentId: string | null } {
  if (!authUserId) return { role: null, agentId: null };
  const matches = profiles.filter(p => p.auth_user_id === authUserId);
  const profile = matches.length === 1 ? matches[0] : null;
  return { role: profile?.role ?? null, agentId: profile?.agent_id ?? null };
}
