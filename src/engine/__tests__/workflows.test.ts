import { describe, expect, it } from 'vitest';
import { createInitialDatabaseState } from '../../data/seedData';
import {
  approveLeaveAndRevalidate,
  generateMonthlyRoster,
  resolveConflictWithReplacement,
} from '../index';
import { dbMappers } from '../../lib/supabase';
import type { RosterDatabaseState } from '../../types/roster';

describe('Phase 3 Integration & Persistence Verification', () => {
  it('16. Demonstrates multi-brand unavailability cascade when Neha Gupta (lv-006) is approved', () => {
    const initial = createInitialDatabaseState();
    const gen = generateMonthlyRoster({
      month: 12,
      year: 2026,
      scope: 'company',
      podId: null,
      state: initial,
    });

    const stateWithRoster: RosterDatabaseState = {
      ...initial,
      rosterPeriods: [gen.rosterPeriod],
      rosterAssignments: gen.assignments,
      conflicts: gen.conflicts,
    };

    const impact = approveLeaveAndRevalidate({
      leaveId: 'lv-006', // Neha Gupta Dec 29 (Saffron & Silk + SoleStride Footwear)
      approvedBy: 'Operations Manager',
      rosterPeriodId: gen.rosterPeriod.id,
      state: stateWithRoster,
    });

    expect(impact.impactedDates).toEqual(['2026-12-29']);
    const multiGap = impact.newConflicts.find(
      (c) => c.type === 'multi_brand_gap' && c.date === '2026-12-29',
    );
    expect(multiGap).toBeDefined();
    expect(multiGap?.description).toContain('Saffron & Silk');
    expect(multiGap?.description).toContain('SoleStride Footwear');

    // Both Saffron & Silk and SoleStride Footwear flag uncovered processes on Dec 29
    const saffronGap = impact.newConflicts.find(
      (c) => c.brandId === 'brand-08' && c.date === '2026-12-29',
    );
    const soleGap = impact.newConflicts.find(
      (c) => c.brandId === 'brand-09' && c.date === '2026-12-29',
    );
    expect(saffronGap).toBeDefined();
    expect(soleGap).toBeDefined();
  });

  it('17. Verifies JSON serialization roundtrip (localStorage persistence contract) and conflict resolution flow', () => {
    const initial = createInitialDatabaseState();
    const gen = generateMonthlyRoster({
      month: 12,
      year: 2026,
      scope: 'company',
      podId: null,
      state: initial,
    });
    const stateWithRoster: RosterDatabaseState = {
      ...initial,
      rosterPeriods: [gen.rosterPeriod],
      rosterAssignments: gen.assignments,
      conflicts: gen.conflicts,
    };

    const impact = approveLeaveAndRevalidate({
      leaveId: 'lv-005',
      approvedBy: 'Ops Manager',
      rosterPeriodId: gen.rosterPeriod.id,
      state: stateWithRoster,
    });

    const auraDec22 = impact.updatedState.conflicts.find(
      (c) => c.brandId === 'brand-01' && c.date === '2026-12-22' && c.status === 'open',
    )!;
    const resolved = resolveConflictWithReplacement({
      conflictId: auraDec22.id,
      replacementEmployeeId: auraDec22.recommendedEmployeeIds[0],
      coverAllProcessesForBrandOnDate: true,
      actor: 'Ops Manager',
      state: impact.updatedState,
    });

    const serialized = JSON.stringify(resolved);
    const rehydrated = JSON.parse(serialized) as RosterDatabaseState;

    expect(rehydrated.employees).toHaveLength(32);
    expect(rehydrated.leaves.find((l) => l.id === 'lv-005')?.status).toBe('approved');
    expect(
      rehydrated.conflicts.filter(
        (c) => c.brandId === 'brand-01' && c.date === '2026-12-22' && c.status === 'open',
      ),
    ).toHaveLength(0);
  });

  it('18. Verifies Supabase snake_case <-> camelCase mappers match PostgreSQL schema columns', () => {
    const initial = createInitialDatabaseState();
    const emp = initial.employees[0];
    const empRow = dbMappers.employeeToDb(emp);
    expect(empRow.employee_code).toBe(emp.employeeCode);
    expect(empRow.full_name).toBe(emp.fullName);
    expect(empRow.pod_id).toBe(emp.podId);
    const empBack = dbMappers.employeeFromDb({
      ...empRow,
      created_at: emp.createdAt,
      updated_at: emp.updatedAt,
    });
    expect(empBack).toEqual(emp);

    const rule = initial.brandProcessRules[0];
    const ruleRow = dbMappers.bprToDb(rule);
    expect(ruleRow.operating_calendar).toBe(rule.operatingCalendar);
    expect(ruleRow.min_daily_staffing).toBe(rule.minDailyStaffing);
    const ruleBack = dbMappers.bprFromDb({
      ...ruleRow,
      created_at: rule.createdAt,
      updated_at: rule.updatedAt,
    });
    expect(ruleBack).toEqual(rule);
  });
});
