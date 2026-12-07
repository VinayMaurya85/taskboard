import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiFetch, getStoredToken, setStoredToken } from '../api/client.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [token, setToken] = useState(() => getStoredToken());
  const [user, setUser] = useState(null);
  const [pendingInvitesCount, setPendingInvitesCount] = useState(0);
  const [loading, setLoading] = useState(() => Boolean(getStoredToken()));
  const [authError, setAuthError] = useState(null);

  const loadMe = useCallback(async () => {
    const activeToken = getStoredToken();
    if (!activeToken) {
      setUser(null);
      setLoading(false);
      return;
    }
    try {
      const data = await apiFetch('/api/auth/me');
      setUser(data.user);
      setPendingInvitesCount(data.pendingInvitesCount || 0);
      setAuthError(null);
    } catch (err) {
      if (err.status === 401) {
        setStoredToken(null);
        setToken(null);
        setUser(null);
      } else {
        setAuthError(err.message);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMe();
  }, [loadMe]);

  const login = async (email, password) => {
    const data = await apiFetch('/api/auth/login', {
      method: 'POST',
      body: { email, password },
    });
    setStoredToken(data.token);
    setToken(data.token);
    setUser(data.user);
    return data;
  };

  const signup = async (name, email, password) => {
    const data = await apiFetch('/api/auth/signup', {
      method: 'POST',
      body: { name, email, password },
    });
    setStoredToken(data.token);
    setToken(data.token);
    setUser(data.user);
    return data;
  };

  const logout = async () => {
    try {
      if (getStoredToken()) {
        await apiFetch('/api/auth/logout', { method: 'POST' });
      }
    } catch {
      // Ignore network errors during logout
    } finally {
      setStoredToken(null);
      setToken(null);
      setUser(null);
    }
  };

  const requestPasswordReset = async (email) => {
    return apiFetch('/api/auth/forgot-password', {
      method: 'POST',
      body: { email },
    });
  };

  const verifyPasswordResetOtp = async (email, otp) => {
    return apiFetch('/api/auth/verify-otp', {
      method: 'POST',
      body: { email, otp },
    });
  };

  const resetPassword = async (email, resetToken, newPassword) => {
    return apiFetch('/api/auth/reset-password', {
      method: 'POST',
      body: { email, resetToken, newPassword },
    });
  };

  return (
    <AuthContext.Provider
      value={{
        token,
        user,
        loading,
        authError,
        pendingInvitesCount,
        refreshMe: loadMe,
        login,
        signup,
        logout,
        requestPasswordReset,
        verifyPasswordResetOtp,
        resetPassword,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
