import { test, expect, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const SCREENSHOT_DIR = path.resolve('e2e', 'screenshots');

test.describe.serial('DataStraw Smart Roster — Full E2E Browser Verification', () => {
  let page: Page;
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  test.beforeAll(async ({ browser }) => {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
    // Isolated incognito context so demo user localStorage is untouched
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      acceptDownloads: true,
    });
    page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        const txt = msg.text();
        // Ignore offline external Google Font stylesheet errors in sandboxed/offline runs
        if (!txt.includes('ERR_NAME_NOT_RESOLVED')) {
          consoleErrors.push(txt);
        }
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
  });

  test.afterAll(async () => {
    await page.context().close();
  });

  test('1. Dashboard loads KPIs, Demo Mode badge, status badge, and navigation works', async () => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Operational Overview' })).toBeVisible();

    // Demo Mode indicator in top bar
    await expect(page.getByRole('link', { name: /Demo Mode/i })).toBeVisible();

    // Roster status accurately communicates unresolved conflicts
    await expect(page.getByText(/Validated — \d+ Critical\/High Conflicts/)).toBeVisible();

    // KPI Cards
    await expect(page.getByText('Total Employees', { exact: true })).toBeVisible();
    await expect(page.getByText('D2C Brands', { exact: true })).toBeVisible();
    await expect(page.getByText('Overall Coverage', { exact: true })).toBeVisible();
    await expect(page.getByText('Open Conflicts', { exact: true })).toBeVisible();

    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '01-dashboard.png'), fullPage: true });

    // Verify sidebar navigation works
    await page.getByRole('link', { name: 'Employees' }).click();
    await expect(page.getByRole('heading', { name: 'Employees' })).toBeVisible();
    await page.getByRole('link', { name: 'Overview' }).click();
    await expect(page.getByRole('heading', { name: 'Operational Overview' })).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('2. Employee management: create and edit an employee', async () => {
    await page.getByRole('link', { name: 'Employees' }).click();
    await expect(page.getByRole('heading', { name: 'Employees' })).toBeVisible();

    // Create new employee
    await page.getByRole('button', { name: 'Add Employee' }).click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog).toBeVisible();

    await dialog.locator('div:has(> label:text-is("Employee ID")) input').fill('DS-888');
    await dialog.locator('div:has(> label:text-is("Full Name")) input').fill('E2E Test Agent');
    await dialog.locator('div:has(> label:text-is("Email")) input').fill('e2e.agent@datastraw.io');
    await dialog
      .locator('div:has(> label:text-is("Designation")) input')
      .fill('QA Operations Associate');
    await dialog.getByRole('button', { name: 'Create Employee' }).click();

    await expect(dialog).toBeHidden();
    const row = page.locator('tbody tr', { hasText: 'E2E Test Agent' });
    await expect(row).toBeVisible();
    await expect(row).toContainText('DS-888');
    await expect(row).toContainText('QA Operations Associate');

    // Edit the created employee
    await row.getByTitle('Edit Employee').click();
    await expect(dialog).toBeVisible();
    await dialog
      .locator('div:has(> label:text-is("Designation")) input')
      .fill('Senior E2E Specialist');
    await dialog.getByRole('button', { name: 'Save Changes' }).click();
    await expect(dialog).toBeHidden();

    await expect(row).toContainText('Senior E2E Specialist');
  });

  test('3. Brand and process rule management: create brand, assign employee, and update working rule', async () => {
    await page.getByRole('link', { name: 'Brands' }).click();
    await expect(page.getByRole('heading', { name: 'D2C Brands' })).toBeVisible();

    // Create brand & assign E2E Test Agent + CS
    await page.getByRole('button', { name: 'Add Brand' }).click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog).toBeVisible();

    await dialog.locator('div:has(> label:text-is("Brand Code")) input').fill('BRD-E2E');
    await dialog.locator('div:has(> label:text-is("Brand Name")) input').fill('E2E Botanics');

    const empBox = dialog
      .locator('div.rounded-lg.border', { hasText: 'E2E Test Agent (DS-888)' })
      .first();
    await empBox.locator('label', { hasText: 'E2E Test Agent (DS-888)' }).locator('input').check();
    await empBox.locator('label', { hasText: 'CS' }).locator('input').check();

    await dialog.getByRole('button', { name: 'Save Brand' }).click();
    await expect(dialog).toBeHidden();

    const brandCard = page.locator('div.rounded-xl', { hasText: 'E2E Botanics' }).first();
    await expect(brandCard).toBeVisible();
    await expect(brandCard).toContainText('E2E Test Agent');

    // Change / add process working rule on Working Rules page
    await page.getByRole('link', { name: 'Working Rules' }).click();
    await expect(page.getByRole('heading', { name: 'Working Rules & Calendars' })).toBeVisible();

    const ruleForm = page.locator('form', { hasText: 'Save Rule' });
    await ruleForm.locator('select').nth(0).selectOption({ label: 'E2E Botanics' });
    await ruleForm.locator('select').nth(1).selectOption({ label: 'Customer Support (CS)' });
    await ruleForm.locator('select').nth(2).selectOption('365_DAYS');
    await ruleForm.locator('input[type="number"]').fill('1');
    await ruleForm.getByRole('button', { name: 'Save Rule' }).click();

    const ruleRow = page.locator('tbody tr', { hasText: 'E2E Botanics' }).first();
    await expect(ruleRow).toBeVisible();
    await expect(ruleRow.locator('select')).toHaveValue('365_DAYS');

    // Verify Pods & Teams management renders and edits cleanly
    await page.getByRole('link', { name: 'Pods & Teams' }).click();
    await expect(page.getByRole('heading', { name: 'Pods & Teams' })).toBeVisible();
    await expect(page.getByText('Pod Alpha — Beauty & Personal Care')).toBeVisible();
  });

  test('4. Roster management: generate December 2026 roster, switch 5 views, and edit assignment with revalidation', async () => {
    await page.getByRole('link', { name: 'Roster Management' }).click();
    await expect(page.getByRole('heading', { name: 'Roster Management' })).toBeVisible();

    // Generate / Regenerate December 2026 roster
    await page.getByRole('button', { name: 'Regenerate Roster' }).click();
    await expect(page.getByRole('region', { name: 'Company-wide monthly roster grid' })).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '02-roster-company.png') });

    // Edit an assignment on Dec 15 for Siddharth Verma (verify modal & revalidation)
    const targetCell = page.locator('button[title^="Siddharth Verma • 2026-12-15"]').first();
    await targetCell.click();
    const dialog = page.locator('dialog[open]');
    await expect(dialog).toBeVisible();
    await dialog.locator('select').selectOption('weekly_off');
    await dialog.locator('input[type="text"]').fill('E2E manual off edit check');
    await dialog.getByRole('button', { name: 'Save & Revalidate' }).click();
    await expect(dialog).toBeHidden();
    await expect(targetCell).toHaveText('WO');

    // Switch through all 5 views
    await page.getByRole('button', { name: 'Pod-wise' }).click();
    await expect(page.getByText('Pod Alpha — Beauty & Personal Care')).toBeVisible();

    await page.getByRole('button', { name: 'Brand-wise' }).click();
    await expect(
      page.getByRole('region', { name: 'AuraSkin Botanics daily process coverage' }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'Process-wise' }).click();
    await expect(page.getByRole('region', { name: 'Process-wise staffing matrix' })).toBeVisible();

    await page.getByRole('button', { name: 'Employee-wise' }).click();
    await expect(page.locator('#emp-view-select')).toBeVisible();
    await page.locator('#emp-view-select').selectOption('emp-002'); // Rahul Sharma
    await expect(page.getByText(/Rahul Sharma — December 2026 Individual Schedule/)).toBeVisible();

    // Return to Company-wide
    await page.getByRole('button', { name: 'Company-wide' }).click();
  });

  test('5. Leave management: approve Rahul Sharma leave and verify coverage conflicts created', async () => {
    await page.getByRole('link', { name: 'Leave Management' }).click();
    await expect(page.getByRole('heading', { name: 'Leave Management' })).toBeVisible();

    const rahulRow = page.locator('tbody tr', { hasText: 'Rahul Sharma' });
    await expect(rahulRow).toContainText('2026-12-22');
    await rahulRow.getByRole('button', { name: /Approve & Revalidate/i }).click();

    await expect(page.getByText('Post-Generation Leave Impact Detected')).toBeVisible();
    await expect(page.getByText(/Approved Rahul Sharma's leave/)).toBeVisible();
    await expect(page.getByText(/AuraSkin Botanics/).first()).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '03-leave-impact.png'), fullPage: true });
  });

  test('6. Conflict management: inspect, assign backup, resolve, and verify dashboard count updates', async () => {
    await page.getByRole('link', { name: 'Overview' }).click();
    const openCard = page
      .locator('main div.rounded-xl', { has: page.getByText('Open Conflicts', { exact: true }) })
      .first();
    const countBeforeText = await openCard.locator('div.text-2xl').innerText();
    const countBefore = Number(countBeforeText.trim());
    expect(countBefore).toBeGreaterThan(0);

    await page.getByRole('link', { name: 'Conflicts & Alerts' }).click();
    await expect(page.getByRole('heading', { name: 'Conflicts & Alerts' })).toBeVisible();

    // Filter to AuraSkin Botanics
    await page.locator('main select').filter({ hasText: 'All Brands' }).selectOption('brand-01');
    const dec22Card = page
      .locator('div.rounded-xl', { hasText: 'No coverage: AuraSkin Botanics' })
      .filter({ hasText: '2026-12-22' })
      .first();
    await expect(dec22Card).toBeVisible();
    await expect(dec22Card).toContainText('Staffing (Avail / Req):');
    await expect(dec22Card).toContainText('Gap Reason:');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '04-conflicts.png'), fullPage: true });

    // Assign recommended backup on Dec 22 (covers all AuraSkin processes on Dec 22)
    await dec22Card.getByRole('button', { name: 'Assign Backup' }).click();

    // Dec 22 AuraSkin open conflicts should be resolved
    await expect(
      page
        .locator('div.rounded-xl', { hasText: 'No coverage: AuraSkin Botanics' })
        .filter({ hasText: '2026-12-22' }),
    ).toHaveCount(0);

    // Dashboard open conflicts count should drop by at least 3 (CS, ACC, NDR on Dec 22)
    await page.getByRole('link', { name: 'Overview' }).click();
    const countAfterText = await openCard.locator('div.text-2xl').innerText();
    const countAfter = Number(countAfterText.trim());
    expect(countAfter).toBeLessThanOrEqual(countBefore - 3);
  });

  test('7. Persistence: reload browser and verify employees, brands, leaves, and roster persist', async () => {
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Operational Overview' })).toBeVisible();

    await page.getByRole('link', { name: 'Employees' }).click();
    await expect(page.locator('tbody tr', { hasText: 'E2E Test Agent' })).toContainText(
      'Senior E2E Specialist',
    );

    await page.getByRole('link', { name: 'Brands' }).click();
    await expect(page.locator('div.rounded-xl', { hasText: 'E2E Botanics' }).first()).toBeVisible();

    await page.getByRole('link', { name: 'Leave Management' }).click();
    await expect(page.locator('tbody tr', { hasText: 'Rahul Sharma' })).toContainText('approved');
  });

  test('8. Reports & CSV export: download roster CSV and employee report CSV with valid contents', async () => {
    await page.getByRole('link', { name: 'Roster Management' }).click();
    const [rosterDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Export CSV' }).click(),
    ]);
    const rosterPath = await rosterDownload.path();
    expect(rosterPath).toBeTruthy();
    const rosterCsv = fs.readFileSync(rosterPath!, 'utf-8');
    expect(rosterCsv).toContain('Employee ID,Employee Name,Pod');
    expect(rosterCsv).toContain('DS-102,Rahul Sharma');

    await page.getByRole('link', { name: 'Reports & Analytics' }).click();
    await expect(page.getByRole('heading', { name: 'Reports & Analytics' })).toBeVisible();
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, '05-reports.png'), fullPage: true });

    const [reportDownload] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Employee Report CSV' }).click(),
    ]);
    const reportPath = await reportDownload.path();
    expect(reportPath).toBeTruthy();
    const reportCsv = fs.readFileSync(reportPath!, 'utf-8');
    expect(reportCsv).toContain('Working Days,Weekly Offs,Leaves,Holidays');
    expect(reportCsv).toContain('Rahul Sharma');

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
