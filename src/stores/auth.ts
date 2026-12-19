import { create } from 'zustand';
import type { PermissionCode } from '../../shared/permissions';
import type { SessionUser } from '../../shared/types';
import { api, setUnauthenticatedHandler } from '../services/api';

interface AuthState {
  user: SessionUser | null;
  ready: boolean;
  restore(): Promise<void>;
  login(username: string, password: string): Promise<void>;
  logout(): Promise<void>;
  clear(): void;
}

export const useAuth = create<AuthState>((set) => ({
  user: null,
  ready: false,
  restore: async () => {
    try { set({ user: await api.me(), ready: true }); } catch { set({ user: null, ready: true }); }
  },
  login: async (u, p) => set({ user: await api.login(u, p) }),
  logout: async () => {
    try { await api.logout(); } finally { set({ user: null }); }
  },
  clear: () => set({ user: null }),
}));

// Session expired in the main process -> return to the login screen immediately.
setUnauthenticatedHandler(() => useAuth.getState().clear());

export const can = (user: SessionUser | null, permission: PermissionCode): boolean => !!user && user.permissions.includes(permission);
