import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, apiClient } from '../../lib/apiClient';

describe('ApiClient 401 session-expiry recovery and 409 conflict propagation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    apiClient.setAccessToken(null);
    apiClient.setOnUnauthorized(null);
  });

  it('invokes onUnauthorized handler and clears token when refresh fails after 401', async () => {
    apiClient.setAccessToken('expired-jwt');
    const onUnauthorized = vi.fn();
    apiClient.setOnUnauthorized(onUnauthorized);

    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Expired access token' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Session revoked' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    await expect(apiClient.getBootstrap()).rejects.toMatchObject({ status: 401 });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]?.[0]).toBe('/auth/refresh');
    const refreshHeaders = new Headers(fetchMock.mock.calls[1]?.[1]?.headers);
    expect(refreshHeaders.get('X-Requested-With')).toBe('DataStraw-SPA');
  });

  it('throws structured ApiError(409) and forwards expectedPeriodVersion on cell/conflict mutations', async () => {
    apiClient.setAccessToken('valid-jwt');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ error: { code: 'CONFLICT', message: 'Stale roster version (2 != 3)' } }),
        { status: 409, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    try {
      await apiClient.updateRosterCell('rp-2026-12-company', {
        employeeId: 'emp-008',
        date: '2026-12-15',
        status: 'weekly_off',
        allocations: [],
        overrideReason: 'Concurrent test',
        expectedPeriodVersion: 2,
      });
      expect.unreachable('Expected ApiError 409');
    } catch (err) {
      expect(err).toBeInstanceOf(ApiError);
      expect((err as ApiError).status).toBe(409);
      expect((err as ApiError).message).toContain('Stale roster version');
    }

    const body = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body));
    expect(body.expectedPeriodVersion).toBe(2);
  });
});
