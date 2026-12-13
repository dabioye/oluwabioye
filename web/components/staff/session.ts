'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import type { Role } from '@/lib/types';

/** Who is signed in on this site (the cookie is per domain). undefined while checking. */
export function useSession() {
  const [role, setRole] = useState<Role | undefined>(undefined);
  // A planner's own name when they signed in with their own password.
  const [name, setName] = useState<string | null>(null);
  const refresh = useCallback(() => {
    api<{ role: Role; name?: string | null }>('/api/session')
      .then((r) => {
        setRole(r.role);
        setName(r.name || null);
      })
      .catch(() => setRole(null));
  }, []);
  useEffect(refresh, [refresh]);
  return { role, name, setRole, refresh };
}

export async function signOut(to = '/') {
  await api('/api/logout', { method: 'POST' }).catch(() => {});
  location.assign(to);
}
