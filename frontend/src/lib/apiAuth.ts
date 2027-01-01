import { API_BASE, apiFetch, extractApiErrorMessage } from './apiClient';

export const AUTH_REQUEST_TIMEOUT_MS = 15000;

export type UserRole = 'admin' | 'user';
// Three canonical user statuses: pending (Waiting), approved (Approved), rejected (Rejected).
// Legacy 'disabled' values from older records are normalized to 'rejected' by the backend.
export type UserStatus = 'pending' | 'approved' | 'rejected';

export function normalizeUserStatus(raw: string | null | undefined): UserStatus {
  const val = (raw || '').trim().toLowerCase();
  if (val === 'approved') return 'approved';
  if (val === 'rejected' || val === 'disabled') return 'rejected';
  return 'pending';
}

export function formatUserStatusLabel(raw: string | null | undefined): 'Waiting' | 'Approved' | 'Rejected' {
  const norm = normalizeUserStatus(raw);
  if (norm === 'approved') return 'Approved';
  if (norm === 'rejected') return 'Rejected';
  return 'Waiting';
}

export interface UserStatusCounts {
  waiting: number;
  approved: number;
  rejected: number;
  total: number;
}

export interface DeleteRecordResponse {
  deleted: boolean;
  id: string;
  kind: 'request' | 'user';
  previousStatus: string;
  workspaceAction: 'kept' | 'deleted' | 'none';
  workspaceId: string | null;
  documentCount: number;
  deletedDocuments: number;
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  status: UserStatus;
  workspaceId: string | null;
  failedPinAttempts: number;
  lockedUntil: string | null;
  createdAt: string;
  updatedAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
  lastLoginAt: string | null;
  notifiedAt: string | null;
}

export interface AuthBootstrap {
  needsSetup: boolean;
  requireApproval: boolean;
  passkeySupported: boolean;
  notifyAvailable: boolean;
}

export interface PasskeyItem {
  id: string;
  label: string;
  signCount: number;
  transports: string[];
  createdAt: string;
  lastUsedAt: string | null;
}

export interface AuditLogItem {
  id: string;
  actorId: string;
  role: string;
  organizationId: string;
  workspaceId: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface WorkspaceSummary {
  id: string;
  name: string;
  ownerUserId: string;
  ownerName: string;
  ownerEmail: string;
  ownerRole: UserRole;
  ownerStatus: UserStatus;
  documentCount: number;
  createdAt: string;
}

export interface AdminSettings {
  requireApproval: boolean;
  whatsappNotifyConfigured: boolean;
  whatsappNotifyMasked: string | null;
  whatsappNotifySource: 'db' | 'env' | 'disabled' | 'none';
}

export interface AdminSettingsPatch {
  requireApproval?: boolean;
  adminWhatsappNumber?: string;
  clearWhatsappNotifyNumber?: boolean;
}

export interface PaginationMeta {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface ApiAuthError extends Error {
  code?: string;
  status?: number;
  notifyUrl?: string;
  notifyAvailable?: boolean;
}

function createAuthError(message: string, code: string, status?: number): ApiAuthError {
  const err: ApiAuthError = new Error(message);
  err.code = code;
  if (typeof status === 'number') err.status = status;
  return err;
}

async function fetchWithTimeout(
  input: string,
  init: RequestInit,
  timeoutMs: number = AUTH_REQUEST_TIMEOUT_MS
): Promise<Response> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw createAuthError('You are offline. Reconnect to the internet and try again.', 'OFFLINE');
  }
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } catch (err: unknown) {
    if (err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError') {
      throw createAuthError('The request timed out. Check your connection and try again.', 'REQUEST_TIMEOUT');
    }
    throw createAuthError('Could not reach the server. Check your connection and try again.', 'NETWORK_ERROR');
  } finally {
    globalThis.clearTimeout(timer);
  }
}

async function parseError(res: Response, fallback: string): Promise<ApiAuthError> {
  const raw = await res.json().catch(() => null);
  const err: ApiAuthError = new Error(extractApiErrorMessage(raw, fallback));
  err.status = res.status;
  if (raw && typeof raw === 'object') {
    const obj = raw as {
      error?: { code?: string; details?: { notifyUrl?: string; notifyAvailable?: boolean } };
      detail?: { code?: string; notifyUrl?: string; notifyAvailable?: boolean };
    };
    err.code = obj.error?.code || obj.detail?.code;
    err.notifyUrl = obj.error?.details?.notifyUrl || obj.detail?.notifyUrl;
    err.notifyAvailable = Boolean(obj.error?.details?.notifyAvailable || obj.detail?.notifyAvailable);
  }
  if (!err.code) {
    if (res.status === 401) err.code = 'AUTH_EXPIRED';
    else if (res.status === 429) err.code = 'RATE_LIMITED';
    else if (res.status >= 500) err.code = 'SERVER_ERROR';
  }
  return err;
}

function setSessionStartedAt(): void {
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem('pdfpack_session_started_at', String(Date.now()));
    } catch {
      // Ignore storage restrictions
    }
  }
}

export function isPasskeySupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    typeof navigator.credentials !== 'undefined'
  );
}

function base64UrlToBytes(input: string): Uint8Array {
  let b64 = input.replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4) b64 += '=';
  const bin = window.atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function bytesToBase64Url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return window.btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export async function fetchAuthBootstrap(): Promise<AuthBootstrap> {
  const res = await fetchWithTimeout(`${API_BASE}/auth/bootstrap`, {
    method: 'GET',
    credentials: 'include',
    cache: 'no-store',
  });
  if (!res.ok) throw await parseError(res, 'Could not load sign-in status.');
  return res.json();
}

export async function setupInitialAdmin(input: {
  name: string;
  email: string;
  pin: string;
  rememberMe: boolean;
}): Promise<{ success: boolean; role: UserRole; user?: AuthUser; message: string }> {
  const res = await fetchWithTimeout(`${API_BASE}/auth/setup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(input),
  });
  if (!res.ok) throw await parseError(res, 'Could not create admin account.');
  setSessionStartedAt();
  return res.json();
}

export async function registerUser(
  input: {
    name: string;
    email: string;
    pin: string;
    rememberMe: boolean;
  },
  options?: { idempotencyKey?: string; timeoutMs?: number }
): Promise<{
  status: 'pending' | 'approved';
  user: AuthUser;
  autoApproved: boolean;
  notifyAvailable: boolean;
  notifyUrl: string | null;
  message: string;
}> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options?.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }
  const res = await fetchWithTimeout(
    `${API_BASE}/auth/register`,
    {
      method: 'POST',
      headers,
      credentials: 'include',
      body: JSON.stringify(input),
    },
    options?.timeoutMs
  );
  if (!res.ok) throw await parseError(res, 'Could not submit registration.');
  const data = await res.json();
  if (data.autoApproved) setSessionStartedAt();
  return data;
}

export async function loginWithPin(input: {
  email: string;
  pin: string;
  rememberMe: boolean;
}): Promise<{ success: boolean; role: UserRole; user?: AuthUser; message: string }> {
  const res = await fetchWithTimeout(`${API_BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(input),
  });
  if (!res.ok) throw await parseError(res, 'Could not sign in.');
  setSessionStartedAt();
  return res.json();
}

export async function loginWithPasskey(
  email?: string,
  rememberMe = true
): Promise<{ success: boolean; role: UserRole; user?: AuthUser; message: string }> {
  if (!isPasskeySupported()) {
    throw new Error('Passkeys are not supported in this browser. Sign in with your PIN instead.');
  }

  const optRes = await fetch(`${API_BASE}/auth/passkey/login/options`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(email && email.trim() ? { email: email.trim() } : {}),
  });
  if (!optRes.ok) throw await parseError(optRes, 'Could not start passkey sign-in.');
  const { challengeId, options } = await optRes.json();

  const publicKey: PublicKeyCredentialRequestOptions = {
    ...options,
    challenge: base64UrlToBytes(options.challenge) as BufferSource,
    allowCredentials: Array.isArray(options.allowCredentials)
      ? options.allowCredentials.map((c: { id: string; type: PublicKeyCredentialType; transports?: AuthenticatorTransport[] }) => ({
          ...c,
          id: base64UrlToBytes(c.id) as BufferSource,
        }))
      : undefined,
  };

  const assertion = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential | null;
  if (!assertion) {
    throw new Error('Passkey sign-in was cancelled.');
  }
  const resp = assertion.response as AuthenticatorAssertionResponse;
  const credential = {
    id: assertion.id,
    rawId: bytesToBase64Url(assertion.rawId),
    type: assertion.type,
    response: {
      authenticatorData: bytesToBase64Url(resp.authenticatorData),
      clientDataJSON: bytesToBase64Url(resp.clientDataJSON),
      signature: bytesToBase64Url(resp.signature),
      userHandle: resp.userHandle ? bytesToBase64Url(resp.userHandle) : null,
    },
    clientExtensionResults: assertion.getClientExtensionResults(),
  };

  const verifyRes = await fetch(`${API_BASE}/auth/passkey/login/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify({ challengeId, credential, rememberMe }),
  });
  if (!verifyRes.ok) throw await parseError(verifyRes, 'Passkey verification failed.');
  setSessionStartedAt();
  return verifyRes.json();
}

export async function fetchAccount(): Promise<{ user: AuthUser; passkeys: PasskeyItem[] }> {
  const res = await apiFetch(`${API_BASE}/auth/account`, { method: 'GET' });
  if (!res.ok) throw await parseError(res, 'Could not load account details.');
  return res.json();
}

export async function changePin(input: { currentPin: string; newPin: string }): Promise<void> {
  const res = await apiFetch(`${API_BASE}/auth/account/pin`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw await parseError(res, 'Could not update PIN.');
}

export async function registerPasskey(label: string): Promise<PasskeyItem> {
  if (!isPasskeySupported()) {
    throw new Error('Passkeys are not supported in this browser.');
  }
  const optRes = await apiFetch(`${API_BASE}/auth/passkey/register/options`, {
    method: 'POST',
  });
  if (!optRes.ok) throw await parseError(optRes, 'Could not start passkey setup.');
  const { challengeId, options } = await optRes.json();

  const publicKey: PublicKeyCredentialCreationOptions = {
    ...options,
    challenge: base64UrlToBytes(options.challenge) as BufferSource,
    user: {
      ...options.user,
      id: base64UrlToBytes(options.user.id) as BufferSource,
    },
    excludeCredentials: Array.isArray(options.excludeCredentials)
      ? options.excludeCredentials.map((c: { id: string; type: PublicKeyCredentialType; transports?: AuthenticatorTransport[] }) => ({
          ...c,
          id: base64UrlToBytes(c.id) as BufferSource,
        }))
      : [],
  };

  const created = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null;
  if (!created) {
    throw new Error('Passkey setup was cancelled.');
  }
  const resp = created.response as AuthenticatorAttestationResponse;
  const transports = typeof resp.getTransports === 'function' ? resp.getTransports() : [];
  const credential = {
    id: created.id,
    rawId: bytesToBase64Url(created.rawId),
    type: created.type,
    response: {
      attestationObject: bytesToBase64Url(resp.attestationObject),
      clientDataJSON: bytesToBase64Url(resp.clientDataJSON),
      transports,
    },
    clientExtensionResults: created.getClientExtensionResults(),
  };

  const verifyRes = await apiFetch(`${API_BASE}/auth/passkey/register/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challengeId, label: label.trim() || 'Passkey', credential }),
  });
  if (!verifyRes.ok) throw await parseError(verifyRes, 'Could not save passkey.');
  const data = await verifyRes.json();
  return data.passkey;
}

export async function deletePasskey(credentialId: string): Promise<void> {
  const res = await apiFetch(`${API_BASE}/auth/passkey/${encodeURIComponent(credentialId)}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw await parseError(res, 'Could not remove passkey.');
}

export async function logoutAllSessions(): Promise<void> {
  const res = await apiFetch(`${API_BASE}/auth/account/logout-all`, {
    method: 'POST',
  });
  if (!res.ok) throw await parseError(res, 'Could not sign out from all devices.');
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem('pdfpack_session_started_at');
      window.sessionStorage.setItem('pdfpack_curtain_close', '1');
    } catch {
      // Ignore storage restrictions
    }
    window.location.href = '/login';
  }
}

// ---- Admin API ----

export async function fetchAdminUsers(params: {
  status?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}): Promise<{ data: AuthUser[]; pagination: PaginationMeta; counts?: UserStatusCounts }> {
  const qs = new URLSearchParams();
  if (params.status) qs.set('status', params.status);
  if (params.search?.trim()) qs.set('search', params.search.trim());
  qs.set('page', String(params.page ?? 1));
  qs.set('pageSize', String(params.pageSize ?? 25));
  const res = await apiFetch(`${API_BASE}/admin/users?${qs.toString()}`, { method: 'GET' });
  if (!res.ok) throw await parseError(res, 'Could not load users.');
  return res.json();
}

export async function adminUserAction(
  userId: string,
  action: 'approve' | 'reject'
): Promise<{ user: AuthUser; idempotent: boolean }> {
  const res = await apiFetch(`${API_BASE}/admin/users/${encodeURIComponent(userId)}/${action}`, {
    method: 'POST',
  });
  if (!res.ok) throw await parseError(res, `Could not ${action} user.`);
  return res.json();
}

export async function adminDeleteRequest(
  requestId: string,
  confirm = true
): Promise<DeleteRecordResponse> {
  const qs = new URLSearchParams({ confirm: confirm ? 'true' : 'false' });
  const res = await apiFetch(`${API_BASE}/admin/requests/${encodeURIComponent(requestId)}?${qs.toString()}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw await parseError(res, 'Could not delete request.');
  return res.json();
}

export async function adminDeleteUser(
  userId: string,
  options: { confirm: boolean; workspaceAction: 'keep' | 'delete' }
): Promise<DeleteRecordResponse> {
  const qs = new URLSearchParams({
    confirm: options.confirm ? 'true' : 'false',
    workspaceAction: options.workspaceAction,
  });
  const res = await apiFetch(`${API_BASE}/admin/users/${encodeURIComponent(userId)}?${qs.toString()}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw await parseError(res, 'Could not delete user.');
  return res.json();
}

export async function adminSetUserRole(
  userId: string,
  role: UserRole
): Promise<{ user: AuthUser; idempotent: boolean }> {
  const res = await apiFetch(`${API_BASE}/admin/users/${encodeURIComponent(userId)}/role`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ role }),
  });
  if (!res.ok) throw await parseError(res, 'Could not update user role.');
  return res.json();
}

export async function fetchAdminSettings(): Promise<AdminSettings> {
  const res = await apiFetch(`${API_BASE}/admin/settings`, { method: 'GET' });
  if (!res.ok) throw await parseError(res, 'Could not load settings.');
  return res.json();
}

export async function updateAdminSettings(
  patch: boolean | AdminSettingsPatch
): Promise<AdminSettings> {
  const payload: AdminSettingsPatch = typeof patch === 'boolean' ? { requireApproval: patch } : patch;
  const res = await apiFetch(`${API_BASE}/admin/settings`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw await parseError(res, 'Could not save setting.');
  return res.json();
}

export async function adminTestNotify(): Promise<{ ok: boolean; redirectUrl: string; message: string }> {
  const res = await apiFetch(`${API_BASE}/admin/settings/test-notify`, {
    method: 'POST',
  });
  if (!res.ok) throw await parseError(res, 'Could not prepare test notification.');
  return res.json();
}

export async function fetchAdminAuditLogs(params: {
  action?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}): Promise<{ data: AuditLogItem[]; pagination: PaginationMeta }> {
  const qs = new URLSearchParams();
  if (params.action?.trim()) qs.set('action', params.action.trim());
  if (params.search?.trim()) qs.set('search', params.search.trim());
  qs.set('page', String(params.page ?? 1));
  qs.set('pageSize', String(params.pageSize ?? 50));
  const res = await apiFetch(`${API_BASE}/admin/audit-logs?${qs.toString()}`, { method: 'GET' });
  if (!res.ok) throw await parseError(res, 'Could not load audit log.');
  return res.json();
}

export async function fetchAdminWorkspaces(): Promise<{ data: WorkspaceSummary[] }> {
  const res = await apiFetch(`${API_BASE}/admin/workspaces`, { method: 'GET' });
  if (!res.ok) throw await parseError(res, 'Could not load workspaces.');
  return res.json();
}
