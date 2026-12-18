import type {
  AppSettings,
  Brand,
  BrandProcessAllocation,
  BrandProcessRule,
  DayAssignmentStatus,
  Employee,
  EmployeeAvailabilityOverride,
  LeaveRequest,
  Pod,
  Process,
  PublicHoliday,
  RosterDatabaseState,
  SchedulingConflict,
} from '../types/roster';

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export const isApiModeEnabled = Boolean(apiBaseUrl);

export interface AuthUserDto {
  id: string;
  employeeId: string | null;
  email: string;
  fullName: string;
  role: 'ops_manager' | 'pod_lead' | 'viewer';
  podId: string | null;
}

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

class ApiClient {
  private accessToken: string | null = null;
  private onUnauthorized: (() => void) | null = null;
  private refreshInFlight: Promise<{ user: AuthUserDto; accessToken: string } | null> | null =
    null;

  setAccessToken(token: string | null) {
    this.accessToken = token;
  }

  setOnUnauthorized(handler: (() => void) | null) {
    this.onUnauthorized = handler;
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
    retryOn401 = true,
  ): Promise<T> {
    const headers = new Headers(init.headers);
    if (!headers.has('Content-Type') && init.body) {
      headers.set('Content-Type', 'application/json');
    }
    if (this.accessToken) {
      headers.set('Authorization', `Bearer ${this.accessToken}`);
    }

    const res = await fetch(`${apiBaseUrl}${path}`, {
      ...init,
      headers,
      credentials: 'include',
    });

    if (res.status === 401 && retryOn401 && !path.startsWith('/auth/')) {
      const refreshed = await this.tryRefresh();
      if (refreshed) {
        return this.request<T>(path, init, false);
      }
      this.onUnauthorized?.();
    } else if (res.status === 401 && !path.startsWith('/auth/')) {
      this.onUnauthorized?.();
    }

    if (res.status === 204) {
      return undefined as T;
    }

    const json = (await res.json()) as { data?: T; error?: { code?: string; message?: string } };
    if (!res.ok) {
      throw new ApiError(res.status, json.error?.message ?? `API error (${res.status})`, json.error?.code);
    }
    return json.data as T;
  }

  async login(email: string, password: string): Promise<{ user: AuthUserDto; accessToken: string }> {
    const data = await this.request<{ user: AuthUserDto; accessToken: string }>(
      '/auth/login',
      { method: 'POST', body: JSON.stringify({ email, password }) },
      false,
    );
    this.accessToken = data.accessToken;
    return data;
  }

  async tryRefresh(): Promise<{ user: AuthUserDto; accessToken: string } | null> {
    if (this.refreshInFlight) {
      return this.refreshInFlight;
    }
    this.refreshInFlight = (async () => {
      try {
        const data = await this.request<{ user: AuthUserDto; accessToken: string }>(
          '/auth/refresh',
          {
            method: 'POST',
            headers: { 'X-Requested-With': 'DataStraw-SPA' },
          },
          false,
        );
        this.accessToken = data.accessToken;
        return data;
      } catch {
        this.accessToken = null;
        return null;
      } finally {
        this.refreshInFlight = null;
      }
    })();
    return this.refreshInFlight;
  }

  async logout(): Promise<void> {
    try {
      await this.request<void>(
        '/auth/logout',
        {
          method: 'POST',
          headers: { 'X-Requested-With': 'DataStraw-SPA' },
        },
        false,
      );
    } finally {
      this.accessToken = null;
    }
  }

  getBootstrap(): Promise<RosterDatabaseState> {
    return this.request<RosterDatabaseState>('/bootstrap');
  }

  generateRoster(params: { month: number; year: number; scope: 'company' | 'pod'; podId: string | null }) {
    return this.request<{ period: RosterDatabaseState['rosterPeriods'][number] }>('/rosters/generate', {
      method: 'POST',
      body: JSON.stringify(params),
    });
  }

  publishRoster(periodId: string, expectedVersion?: number) {
    return this.request(`/rosters/${periodId}/publish`, {
      method: 'POST',
      body: JSON.stringify({ expectedVersion, allowOpenConflicts: true }),
    });
  }

  updateRosterCell(
    periodId: string,
    payload: {
      employeeId: string;
      date: string;
      status: DayAssignmentStatus;
      allocations: BrandProcessAllocation[];
      overrideReason: string;
      expectedPeriodVersion?: number;
    },
  ) {
    return this.request(`/rosters/${periodId}/cells`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  }

  submitLeave(payload: Omit<LeaveRequest, 'id' | 'status' | 'approvedBy' | 'createdAt' | 'updatedAt'>) {
    return this.request('/leaves', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }

  approveLeave(leaveId: string, rosterPeriodId: string | null, expectedVersion?: number) {
    return this.request<{
      impactedDates: string[];
      droppedAllocations: Array<{ date: string; allocations: BrandProcessAllocation[] }>;
      newConflicts: SchedulingConflict[];
      conflicts: SchedulingConflict[];
      summary: string;
    }>(`/leaves/${leaveId}/approve`, {
      method: 'POST',
      body: JSON.stringify({ rosterPeriodId, expectedVersion }),
    });
  }

  rejectLeave(leaveId: string, expectedVersion?: number) {
    return this.request(`/leaves/${leaveId}/reject`, {
      method: 'POST',
      body: JSON.stringify({ expectedVersion }),
    });
  }

  resolveConflict(
    conflictId: string,
    replacementEmployeeId: string,
    coverAllBrandProcesses: boolean,
    expectedPeriodVersion?: number,
  ) {
    return this.request(`/conflicts/${conflictId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ replacementEmployeeId, coverAllBrandProcesses, expectedPeriodVersion }),
    });
  }

  acknowledgeConflict(conflictId: string, note: string) {
    return this.request(`/conflicts/${conflictId}/acknowledge`, {
      method: 'POST',
      body: JSON.stringify({ note }),
    });
  }

  upsertEmployee(
    emp: Omit<Employee, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
    brandAssignments: Array<{ brandId: string; roleType: 'dedicated' | 'shared' | 'backup' }>,
    processAssignments: Array<{ processId: string; brandId: string | null }>,
  ) {
    const path = emp.id ? `/employees/${emp.id}` : '/employees';
    const method = emp.id ? 'PATCH' : 'POST';
    return this.request(path, {
      method,
      body: JSON.stringify({ ...emp, brandAssignments, processAssignments }),
    });
  }

  patchEmployeeStatus(employeeId: string, employmentStatus: Employee['employmentStatus']) {
    return this.request(`/employees/${employeeId}/status`, {
      method: 'PATCH',
      body: JSON.stringify({ employmentStatus }),
    });
  }

  upsertBrand(
    brand: Omit<Brand, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
    employeeAssignments?: Array<{ employeeId: string; roleType: 'dedicated' | 'shared' | 'backup' }>,
    processAssignments?: Array<{ employeeId: string; processId: string }>,
  ) {
    const path = brand.id ? `/brands/${brand.id}` : '/brands';
    const method = brand.id ? 'PUT' : 'POST';
    return this.request(path, {
      method,
      body: JSON.stringify({ ...brand, employeeAssignments, processAssignments }),
    });
  }

  patchBrandActive(brandId: string, isActive: boolean) {
    return this.request(`/brands/${brandId}/active`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive }),
    });
  }

  upsertProcess(proc: Omit<Process, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }) {
    const path = proc.id ? `/processes/${proc.id}` : '/processes';
    const method = proc.id ? 'PUT' : 'POST';
    return this.request(path, { method, body: JSON.stringify(proc) });
  }

  upsertPod(
    pod: Omit<Pod, 'id' | 'createdAt' | 'updatedAt'> & { id?: string },
    memberEmployeeIds?: string[],
  ) {
    const path = pod.id ? `/pods/${pod.id}` : '/pods';
    const method = pod.id ? 'PUT' : 'POST';
    return this.request(path, {
      method,
      body: JSON.stringify({ ...pod, memberEmployeeIds }),
    });
  }

  upsertWorkingRule(rule: Omit<BrandProcessRule, 'id' | 'createdAt' | 'updatedAt'> & { id?: string }) {
    return this.request('/working-rules', {
      method: 'PUT',
      body: JSON.stringify(rule),
    });
  }

  deleteWorkingRule(ruleId: string) {
    return this.request(`/working-rules/${ruleId}`, { method: 'DELETE' });
  }

  createHoliday(h: Omit<PublicHoliday, 'id' | 'createdAt'>) {
    return this.request('/holidays', { method: 'POST', body: JSON.stringify(h) });
  }

  deleteHoliday(id: string) {
    return this.request(`/holidays/${id}`, { method: 'DELETE' });
  }

  upsertAvailability(ov: Omit<EmployeeAvailabilityOverride, 'id' | 'createdAt'>) {
    return this.request('/availability', { method: 'PUT', body: JSON.stringify(ov) });
  }

  deleteAvailability(id: string) {
    return this.request(`/availability/${id}`, { method: 'DELETE' });
  }

  updateSettings(patch: Partial<AppSettings>) {
    return this.request('/settings', { method: 'PATCH', body: JSON.stringify(patch) });
  }
}

export const apiClient = new ApiClient();
