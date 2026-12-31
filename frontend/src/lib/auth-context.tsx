'use client';

import React, { createContext, useContext, useState, useEffect, useCallback } from 'react';
import { api, getApiErrorMessage } from './api';
import type { AuthUser, FeatureKey, FeatureMap, PermissionAction } from './auth-types';
import { LOGIN_INTRO_SESSION_KEY } from './login-intro';

interface AuthContextType {
  user: AuthUser | null;
  loading: boolean;
  error: string | null;
  login: (login: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  isAuthenticated: boolean;
  isSuperAdmin: boolean;
  isDeveloper: boolean;
  hasPermission: (module: string, action: PermissionAction) => boolean;
  /** Paid features bought for this system. The developer account always has access. */
  features: FeatureMap;
  featureEnabled: (key: FeatureKey) => boolean;
  /** SMS is enabled and the developer has switched on "Show SMS setup to users". */
  smsSetupVisible: boolean;
  refreshFeatures: () => Promise<void>;
  /** Work in another of the user's branches. Reloads the app so every screen shows that branch. */
  switchBranch: (bc: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [features, setFeatures] = useState<FeatureMap>({});

  const refreshFeatures = useCallback(async () => {
    try {
      const res = await api.get<FeatureMap>('/v1/features');
      setFeatures(res.data ?? {});
    } catch {
      setFeatures({});
    }
  }, []);

  const checkAuth = useCallback(async () => {
    // The login lives in an httpOnly cookie that JavaScript cannot see, so ask the API.
    // getUser() does not redirect on 401, so this is safe on the login page too.
    try {
      const res = await api.getUser();
      if (res.success && res.data) {
        const featuresRes = await api.get<FeatureMap>('/v1/features').catch(() => null);
        setUser(res.data);
        setFeatures(featuresRes?.data ?? {});
      } else {
        api.clearSession();
      }
    } catch {
      api.clearSession();
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(checkAuth, 0);
    return () => window.clearTimeout(timer);
  }, [checkAuth]);

  const login = async (loginName: string, password: string) => {
    setError(null);
    setLoading(true);
    try {
      const res = await api.login(loginName, password);
      if (res.success && res.data) {
        setUser(res.data.user);
        await refreshFeatures();
      }
    } catch (error: unknown) {
      setError(getApiErrorMessage(error, 'Login failed.'));
      throw error;
    } finally {
      setLoading(false);
    }
  };

  const logout = async () => {
    try {
      await api.logout();
    } finally {
      setUser(null);
      setFeatures({});
      // So the login intro plays again on the way back, instead of being
      // treated as "already seen this session" from the session that just ended.
      try {
        sessionStorage.removeItem(LOGIN_INTRO_SESSION_KEY);
      } catch {
        // Storage can be unavailable (private mode, disabled) — nothing to clean up then.
      }
    }
  };

  const switchBranch = async (bc: string) => {
    await api.post('/v1/switch-branch', { bc });
    // Open screens hold records of the old branch; a full reload (not router.push) drops all of
    // that client state, and starts again from the dashboard.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign('/dashboard');
  };

  const isDeveloper = !!user?.is_developer;
  const featureEnabled = useCallback(
    (key: FeatureKey) => isDeveloper || !!features[key],
    [features, isDeveloper]
  );

  const hasPermission = useCallback((module: string, action: PermissionAction) => {
    if (user?.is_developer || user?.role?.name === 'Super Admin') return true;
    
    // Fallback if no permissions are loaded
    const perms = user?.role?.permissions;
    if (!perms) return false;

    // Find module permission entry
    const p = perms.find(x => x.module === module);
    if (!p) return false;

    // Return the boolean corresponding to the requested action
    return !!p[action];
  }, [user]);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        error,
        login,
        logout,
        isAuthenticated: !!user,
        isSuperAdmin: user?.role?.name === 'Super Admin',
        isDeveloper,
        hasPermission,
        features,
        featureEnabled,
        smsSetupVisible: !!features.sms && !!features.sms_setup,
        refreshFeatures,
        switchBranch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
}
