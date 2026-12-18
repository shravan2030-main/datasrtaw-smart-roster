import { validateRosterPeriod } from '../../../src/engine';
import type { Queryable } from '../db/types';
import { rosterRepo } from '../repositories/roster.repo';

export interface MigrationVerificationReport {
  counts: {
    employees: number;
    brands: number;
    pods: number;
    processes: number;
    rules: number;
    rosterPeriods: number;
    rosterAssignments: number;
  };
  brandOwnership: {
    singleResource: number;
    multiResource: number;
  };
  orphanForeignKeys: number;
  duplicateAssignments: number;
  latestPeriodCoveragePercent: number | null;
  latestPeriodOpenCriticalHigh: number;
  passed: boolean;
}

export async function verifyDatabaseIntegrity(db: Queryable): Promise<MigrationVerificationReport> {
  const state = await rosterRepo.loadEngineState(db);

  const orphanRes = await db.query<{ cnt: string }>(`
    SELECT (
      (SELECT COUNT(*) FROM employee_brand_assignments eba
        LEFT JOIN employees e ON e.id = eba.employee_id
        LEFT JOIN brands b ON b.id = eba.brand_id
        WHERE e.id IS NULL OR b.id IS NULL)
      +
      (SELECT COUNT(*) FROM employee_process_assignments epa
        LEFT JOIN employees e ON e.id = epa.employee_id
        LEFT JOIN processes p ON p.id = epa.process_id
        WHERE e.id IS NULL OR p.id IS NULL)
    )::text AS cnt
  `);

  const dupRes = await db.query<{ cnt: string }>(`
    SELECT COUNT(*)::text AS cnt FROM (
      SELECT roster_period_id, employee_id, date
      FROM roster_assignments
      GROUP BY roster_period_id, employee_id, date
      HAVING COUNT(*) > 1
    ) d
  `);

  let singleResource = 0;
  let multiResource = 0;
  for (const b of state.brands) {
    const primaryCount = state.employeeBrandAssignments.filter(
      (ba) => ba.brandId === b.id && ba.roleType !== 'backup',
    ).length;
    if (primaryCount === 1) singleResource++;
    else multiResource++;
  }

  let latestPeriodCoveragePercent: number | null = null;
  let latestPeriodOpenCriticalHigh = 0;
  const latestPeriod = state.rosterPeriods[0];
  if (latestPeriod) {
    const assignments = state.rosterAssignments.filter(
      (a) => a.rosterPeriodId === latestPeriod.id,
    );
    const val = validateRosterPeriod({
      rosterPeriod: latestPeriod,
      assignments,
      state,
      previousConflicts: state.conflicts,
    });
    const op = val.coverageMatrix.filter((c) => c.isOperating);
    const cov = op.filter((c) => c.status === 'covered').length;
    latestPeriodCoveragePercent = op.length > 0 ? Math.round((cov / op.length) * 1000) / 10 : 100;
    latestPeriodOpenCriticalHigh = val.conflicts.filter(
      (c) => c.status === 'open' && (c.severity === 'critical' || c.severity === 'high'),
    ).length;
  }

  const orphanForeignKeys = Number(orphanRes.rows[0]?.cnt ?? 0);
  const duplicateAssignments = Number(dupRes.rows[0]?.cnt ?? 0);

  const passed =
    state.employees.length >= 30 &&
    state.brands.length >= 10 &&
    state.pods.length >= 4 &&
    state.processes.length >= 4 &&
    orphanForeignKeys === 0 &&
    duplicateAssignments === 0;

  return {
    counts: {
      employees: state.employees.length,
      brands: state.brands.length,
      pods: state.pods.length,
      processes: state.processes.length,
      rules: state.brandProcessRules.length,
      rosterPeriods: state.rosterPeriods.length,
      rosterAssignments: state.rosterAssignments.length,
    },
    brandOwnership: {
      singleResource,
      multiResource,
    },
    orphanForeignKeys,
    duplicateAssignments,
    latestPeriodCoveragePercent,
    latestPeriodOpenCriticalHigh,
    passed,
  };
}
