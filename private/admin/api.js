/**
 * Protected Admin API Client (served ONLY from /admin/assets/api.js when authenticated)
 * Automatically attaches Same-Origin cookies & X-CSRF-Token on mutating requests.
 */
(function () {
  'use strict';

  async function request(method, url, body) {
    const headers = { Accept: 'application/json' };
    const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase());
    if (isMutating) {
      headers['X-CSRF-Token'] = window.SchoolAuth ? (window.SchoolAuth.getCsrfToken() || '') : '';
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }

    const res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });

    if (res.status === 401) {
      window.location.replace('/admin/login');
      throw new Error('Your session has expired. Redirecting to sign in...');
    }

    const isJson = (res.headers.get('content-type') || '').includes('application/json');
    const data = isJson ? await res.json().catch(() => ({})) : null;

    if (!res.ok) {
      const msg = (data && data.error) ? data.error : `Request failed (${res.status}).`;
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Could not read file.'));
      reader.readAsDataURL(file);
    });
  }

  window.AdminAPI = {
    bootstrap: () => request('GET', '/api/admin/bootstrap'),
    stats: () => request('GET', '/api/admin/stats'),
    list: (col) => request('GET', `/api/admin/${col}`),
    create: (col, payload) => request('POST', `/api/admin/${col}`, payload),
    update: (col, id, payload) => request('PUT', `/api/admin/${col}/${encodeURIComponent(id)}`, payload),
    remove: (col, id) => request('DELETE', `/api/admin/${col}/${encodeURIComponent(id)}`),
    toggleStatus: (col, id, status) => request('PATCH', `/api/admin/${col}/${encodeURIComponent(id)}/status`, { status }),
    markFeePaid: (id) => request('POST', `/api/admin/fee_records/${encodeURIComponent(id)}/pay`),
    saveContent: (payload) => request('PUT', '/api/admin/content', payload),
    resetContent: () => request('POST', '/api/admin/content/reset'),
    saveSettings: (payload) => request('PUT', '/api/admin/settings', payload),
    restoreBackup: (payload) => request('POST', '/api/admin/restore', payload),
    getAuditLogs: () => request('GET', '/api/admin/audit-logs'),
    async uploadImage(file) {
      if (!file) throw new Error('No file selected.');
      const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'image/gif', 'image/webp'];
      if (!allowed.includes(file.type)) {
        throw new Error('Only JPEG, PNG, GIF, and WebP images are allowed.');
      }
      if (file.size > 5 * 1024 * 1024) {
        throw new Error('Image must be 5 MB or smaller.');
      }
      const dataUrl = await readFileAsDataUrl(file);
      return request('POST', '/api/admin/upload', { dataUrl, name: file.name });
    },
  };
})();
