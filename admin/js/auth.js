/**
 * The Ambassadors of Knowledge — Client Authentication Helper
 * ZERO hardcoded credentials. ZERO localStorage sessions or passwords.
 * All authentication is enforced server-side with HttpOnly, SameSite=Strict cookies and CSRF tokens.
 */
(function () {
  'use strict';

  let csrfToken = null;
  let currentUser = null;

  function setCsrfToken(token) {
    csrfToken = token || null;
  }

  function getCsrfToken() {
    return csrfToken;
  }

  async function fetchLoginCsrf() {
    const res = await fetch('/api/auth/csrf', {
      method: 'GET',
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error('Unable to initialize security token.');
    const data = await res.json();
    csrfToken = data.csrfToken || null;
    return csrfToken;
  }

  async function checkSession() {
    try {
      const res = await fetch('/api/auth/me', {
        method: 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) {
        currentUser = null;
        return null;
      }
      const data = await res.json();
      currentUser = data.user || null;
      if (data.csrfToken) csrfToken = data.csrfToken;
      return currentUser;
    } catch {
      currentUser = null;
      return null;
    }
  }

  async function login(username, password, rememberMe) {
    if (!csrfToken) await fetchLoginCsrf();
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-CSRF-Token': csrfToken || '',
      },
      body: JSON.stringify({ username, password, rememberMe: Boolean(rememberMe) }),
    });

    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) {
      currentUser = data.user;
      csrfToken = data.csrfToken || null;
      return { success: true, user: data.user };
    }
    // Refresh pre-login CSRF token on failure if needed
    if (res.status === 403) {
      await fetchLoginCsrf().catch(() => {});
    }
    return {
      success: false,
      status: res.status,
      message: data.error || 'Sign in failed. Please check your credentials.',
      retryAfterSeconds: data.retryAfterSeconds || 0,
    };
  }

  async function logout() {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'same-origin',
        headers: {
          Accept: 'application/json',
          'X-CSRF-Token': csrfToken || '',
        },
      });
    } finally {
      currentUser = null;
      csrfToken = null;
      window.location.replace('/admin/login');
    }
  }

  async function changePassword(currentPassword, newPassword, confirmPassword) {
    const res = await fetch('/api/auth/change-password', {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'X-CSRF-Token': csrfToken || '',
      },
      body: JSON.stringify({ currentPassword, newPassword, confirmPassword }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.ok && data.success) {
      if (data.csrfToken) csrfToken = data.csrfToken;
      return { success: true };
    }
    return { success: false, message: data.error || 'Could not update password.' };
  }

  window.SchoolAuth = {
    getCsrfToken,
    setCsrfToken,
    fetchLoginCsrf,
    checkSession,
    getCurrentUser: () => currentUser,
    login,
    logout,
    changePassword,
  };
})();
