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
  resetRequests?: number;
}

export interface PinResetIssueResponse {
  resetCode: string;
  expiresAt: string;
  userId: string;
  email: string;
}

export interface DeleteRecordResponse {
  deleted: boolean;
  id: string;
  kind: 'request' | 'user' | 'workspace';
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
  workspaceName?: string | null;
  failedPinAttempts: number;
  lockedUntil: string | null;
  adminLocked?: boolean;
  createdAt: string;
  updatedAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
  lastLoginAt: string | null;
  hasPendingPinReset?: boolean;
  hasActiveResetCode?: boolean;
  pinResetExpiresAt?: string | null;
}

export interface AuthBootstrap {
  needsSetup: boolean;
  requireApproval: boolean;
}

export interface AuditLogFacets {
  all: number;
  auth: number;
  users: number;
  documents: number;
  workspaces: number;
  admin: number;
}

export interface AuditLogItem {
  id: string;
  actorId: string;
  actorName?: string | null;
  actorEmail?: string | null;
  role: string;
  organizationId: string;
  workspaceId: string | null;
  workspaceName?: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  targetName?: string | null;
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
}

export interface AdminSettingsPatch {
  requireApproval?: boolean;
}

export interface AccountWorkspaceInfo {
  name: string;
  documentCount: number;
  createdAt: string | null;
}

export interface AccountSessionMeta {
  signedInAt: string;
  expiresAt: string;
}

export interface AccountResponse {
  user: AuthUser;
  workspace?: AccountWorkspaceInfo | null;
  session?: AccountSessionMeta | null;
}

export interface AccountActivityItem {
  id: string;
  action: string;
  label: string;
  area: 'security' | 'workspace' | 'account';
  createdAt: string;
  clientIp: string | null;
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
      error?: { code?: string };
      detail?: { code?: string };
    };
    err.code = obj.error?.code || obj.detail?.code;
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

export async function requestPinReset(
  email: string,
  options?: { idempotencyKey?: string }
): Promise<{ accepted: boolean; message: string }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (options?.idempotencyKey) {
    headers['Idempotency-Key'] = options.idempotencyKey;
  }
  const res = await fetchWithTimeout(`${API_BASE}/auth/pin-reset-requests`, {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify({ email }),
  });
  if (!res.ok) throw await parseError(res, 'Could not submit reset request.');
  return res.json();
}

export async function completePinReset(input: {
  email: string;
  resetCode: string;
  newPin: string;
}): Promise<{ success: boolean; message: string }> {
  const res = await fetchWithTimeout(`${API_BASE}/auth/pin-reset/complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'include',
    body: JSON.stringify(input),
  });
  if (!res.ok) throw await parseError(res, 'Could not reset PIN.');
  return res.json();
}

export async function fetchAccount(): Promise<AccountResponse> {
  const res = await apiFetch(`${API_BASE}/auth/account`, { method: 'GET' });
  if (!res.ok) throw await parseError(res, 'Could not load account details.');
  return res.json();
}

export async function updateAccountProfile(input: {
  name?: string;
  workspaceName?: string;
}): Promise<AccountResponse> {
  const res = await apiFetch(`${API_BASE}/auth/account/profile`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw await parseError(res, 'Could not save account changes.');
  return res.json();
}

export async function changePin(input: {
  currentPin: string;
  newPin: string;
  signOutOtherDevices?: boolean;
}): Promise<{ success: boolean; message: string; signedOutOtherDevices?: boolean }> {
  const res = await apiFetch(`${API_BASE}/auth/account/pin`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!res.ok) throw await parseError(res, 'Could not update PIN.');
  return res.json();
}

export async function fetchAccountActivity(params?: {
  page?: number;
  pageSize?: number;
}): Promise<{ data: AccountActivityItem[]; pagination: PaginationMeta }> {
  const qs = new URLSearchParams();
  qs.set('page', String(params?.page ?? 1));
  qs.set('pageSize', String(params?.pageSize ?? 10));
  const res = await apiFetch(`${API_BASE}/auth/account/activity?${qs.toString()}`, {
    method: 'GET',
  });
  if (!res.ok) throw await parseError(res, 'Could not load account activity.');
  return res.json();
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

export async function deleteOwnAccount(currentPin: string): Promise<{
  deleted: boolean;
  deletedDocuments: number;
  message: string;
}> {
  const res = await apiFetch(`${API_BASE}/auth/account`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ currentPin, confirm: true }),
  });
  if (!res.ok) throw await parseError(res, 'Could not delete your account.');
  const data = await res.json();
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem('pdfpack_session_started_at');
      window.sessionStorage.setItem('pdfpack_curtain_close', '1');
    } catch {
      // Ignore storage restrictions
    }
    window.location.href = '/login';
  }
  return data;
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

export async function adminIssuePinReset(userId: string): Promise<PinResetIssueResponse> {
  const res = await apiFetch(`${API_BASE}/admin/users/${encodeURIComponent(userId)}/reset-pin`, {
    method: 'POST',
  });
  if (!res.ok) throw await parseError(res, 'Could not generate reset code.');
  return res.json();
}

export async function adminCancelPinReset(
  userId: string
): Promise<{ cancelled: boolean; userId: string }> {
  const res = await apiFetch(`${API_BASE}/admin/users/${encodeURIComponent(userId)}/reset-pin`, {
    method: 'DELETE',
  });
  if (!res.ok) throw await parseError(res, 'Could not cancel reset request.');
  return res.json();
}

export async function adminLockUser(
  userId: string
): Promise<{ user: AuthUser; idempotent: boolean }> {
  const res = await apiFetch(`${API_BASE}/admin/users/${encodeURIComponent(userId)}/lock`, {
    method: 'POST',
  });
  if (!res.ok) throw await parseError(res, 'Could not lock account.');
  return res.json();
}

export async function adminUnlockUser(
  userId: string
): Promise<{ user: AuthUser; unlocked: boolean }> {
  const res = await apiFetch(`${API_BASE}/admin/users/${encodeURIComponent(userId)}/unlock`, {
    method: 'POST',
  });
  if (!res.ok) throw await parseError(res, 'Could not unlock account.');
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

export async function adminDeleteWorkspace(
  workspaceId: string,
  confirm = true
): Promise<DeleteRecordResponse> {
  const qs = new URLSearchParams({ confirm: confirm ? 'true' : 'false' });
  const res = await apiFetch(`${API_BASE}/admin/workspaces/${encodeURIComponent(workspaceId)}?${qs.toString()}`, {
    method: 'DELETE',
  });
  if (!res.ok) throw await parseError(res, 'Could not delete workspace.');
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

export async function fetchAdminAuditLogs(params: {
  action?: string;
  area?: string;
  search?: string;
  tzOffsetMinutes?: number;
  page?: number;
  pageSize?: number;
}): Promise<{
  data: AuditLogItem[];
  pagination: PaginationMeta;
  facets?: AuditLogFacets;
  dayCounts?: Record<string, number>;
}> {
  const qs = new URLSearchParams();
  if (params.area?.trim()) qs.set('area', params.area.trim());
  else if (params.action?.trim()) qs.set('action', params.action.trim());
  if (params.search?.trim()) qs.set('search', params.search.trim());
  if (typeof params.tzOffsetMinutes === 'number' && Number.isFinite(params.tzOffsetMinutes)) {
    qs.set('tzOffsetMinutes', String(Math.round(params.tzOffsetMinutes)));
  }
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

export async function fetchAdminNotificationSummary(): Promise<{
  waiting: number;
  resetRequests: number;
  totalPending: number;
}> {
  const res = await apiFetch(`${API_BASE}/admin/notifications/summary`, { method: 'GET' });
  if (!res.ok) throw await parseError(res, 'Could not load notification counts.');
  return res.json();
}
