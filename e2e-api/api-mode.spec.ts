import { test, expect, type Page } from '@playwright/test';

const API_URL = process.env.E2E_API_URL || 'http://127.0.0.1:3002/api/v1';

async function signInViaUi(page: Page, email: string, password: string) {
  await expect(page.getByLabel('Work Email')).toBeVisible();
  await page.getByLabel('Work Email').fill(email);
  await page.getByLabel('Password').fill(password);
  await page.getByRole('button', { name: 'Sign In' }).click();
}

test.describe.serial('DataStraw Smart Roster — API Mode + PostgreSQL Full E2E Suite', () => {
  test('1-3. Unauthenticated LoginView, invalid login error, valid login, and no localStorage writes', async ({
    page,
  }) => {
    await page.goto('/');

    // 1. Unauthenticated users see LoginView
    await expect(page.getByText('Sign in to Operations Portal (PostgreSQL API)')).toBeVisible();

    // 2. Invalid login displays useful error
    await signInViaUi(page, 'ops.lead@datastraw.io', 'WrongPassword123!');
    await expect(page.getByText('Invalid email or password')).toBeVisible();

    // 3. Valid login loads Dashboard with API Server indicator
    await signInViaUi(page, 'ops.lead@datastraw.io', 'DataStrawOps#2026');
    await expect(page.getByRole('heading', { name: 'Operational Overview' })).toBeVisible();
    await expect(page.getByRole('link', { name: /API Server/i })).toBeVisible();
    await expect(page.getByText('Total Employees', { exact: true })).toBeVisible();

    // 13. API Mode does not persist production records into localStorage
    const lsState = await page.evaluate(() =>
      window.localStorage.getItem('datastraw_roster_state_v1'),
    );
    expect(lsState).toBeNull();
  });

  test('4-5. Reload restores authentication via refresh cookie, and Logout revokes session', async ({
    page,
  }) => {
    await page.goto('/');
    await signInViaUi(page, 'ops.lead@datastraw.io', 'DataStrawOps#2026');
    await expect(page.getByRole('heading', { name: 'Operational Overview' })).toBeVisible();

    // 4. Reload restores auth seamlessly via HttpOnly ds_refresh_token cookie
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Operational Overview' })).toBeVisible();
    await expect(page.getByRole('link', { name: /API Server/i })).toBeVisible();

    // 5. Logout revokes session on server and reload stays on LoginView
    await page.getByRole('button', { name: 'Sign out' }).click();
    await expect(page.getByText('Sign in to Operations Portal (PostgreSQL API)')).toBeVisible();

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByText('Sign in to Operations Portal (PostgreSQL API)')).toBeVisible();
  });

  test('6-9. Employee/Brand CRUD, Roster generation, manual edit, Rahul leave & conflict resolution persist across reload', async ({
    page,
  }) => {
    await page.goto('/');
    await signInViaUi(page, 'ops.lead@datastraw.io', 'DataStrawOps#2026');
    await expect(page.getByRole('heading', { name: 'Operational Overview' })).toBeVisible();

    // 6a. Create employee and wait for dialog to close upon server confirmation
    await page.getByRole('link', { name: 'Employees' }).click();
    await page.getByRole('button', { name: 'Add Employee' }).click();
    const empDialog = page.locator('dialog[open]');
    await empDialog.locator('div:has(> label:text-is("Employee ID")) input').fill('DS-889');
    await empDialog.locator('div:has(> label:text-is("Full Name")) input').fill('API E2E Specialist');
    await empDialog.locator('div:has(> label:text-is("Email")) input').fill('api.e2e@datastraw.io');
    await empDialog.locator('div:has(> label:text-is("Designation")) input').fill('API CX Associate');
    await empDialog.getByRole('button', { name: 'Create Employee' }).click();
    await expect(empDialog).toBeHidden();
    await expect(page.locator('tbody tr', { hasText: 'API E2E Specialist' })).toBeVisible();

    // 6b. Create brand and assign employee
    await page.getByRole('link', { name: 'Brands' }).click();
    await page.getByRole('button', { name: 'Add Brand' }).click();
    const brandDialog = page.locator('dialog[open]');
    await brandDialog.locator('div:has(> label:text-is("Brand Code")) input').fill('BRD-APIE');
    await brandDialog.locator('div:has(> label:text-is("Brand Name")) input').fill('API Mode Botanics');
    const empBox = brandDialog
      .locator('div.rounded-lg.border', { hasText: 'API E2E Specialist (DS-889)' })
      .first();
    await empBox.locator('label', { hasText: 'API E2E Specialist (DS-889)' }).locator('input').check();
    await empBox.locator('label', { hasText: 'CS' }).locator('input').check();
    await brandDialog.getByRole('button', { name: 'Save Brand' }).click();
    await expect(brandDialog).toBeHidden();
    await expect(page.locator('div.rounded-xl', { hasText: 'API Mode Botanics' }).first()).toBeVisible();

    // 7 & 8. Regenerate roster and perform manual cell edit
    await page.getByRole('link', { name: 'Roster Management' }).click();
    const regenBtn = page.getByRole('button', { name: 'Regenerate Roster' });
    await regenBtn.click();
    await expect(regenBtn).toBeEnabled();
    await expect(page.getByRole('region', { name: 'Company-wide monthly roster grid' })).toBeVisible();

    const targetCell = page.locator('button[title^="Siddharth Verma • 2026-12-15"]').first();
    await targetCell.click();
    const cellDialog = page.locator('dialog[open]');
    await cellDialog.locator('select').selectOption('weekly_off');
    await cellDialog.locator('input[type="text"]').fill('API E2E manual cell edit');
    await cellDialog.getByRole('button', { name: 'Save & Revalidate' }).click();
    await expect(cellDialog).toBeHidden();
    await expect(targetCell).toHaveText('WO');

    // 9. Approve Rahul Sharma leave & resolve Dec 22 AuraSkin conflict
    await page.getByRole('link', { name: 'Leave Management' }).click();
    const rahulRow = page.locator('tbody tr', { hasText: 'Rahul Sharma' });
    await rahulRow.getByRole('button', { name: /Approve & Revalidate/i }).click();
    await expect(page.getByText('Post-Generation Leave Impact Detected')).toBeVisible();

    await page.getByRole('link', { name: 'Conflicts & Alerts' }).click();
    await page.locator('main select').filter({ hasText: 'All Brands' }).selectOption('brand-01');
    const dec22Card = page
      .locator('div.rounded-xl', { hasText: 'No coverage: AuraSkin Botanics' })
      .filter({ hasText: '2026-12-22' })
      .first();
    await expect(dec22Card).toBeVisible();
    await dec22Card.getByRole('button', { name: 'Assign Backup' }).click();
    await expect(
      page
        .locator('div.rounded-xl', { hasText: 'No coverage: AuraSkin Botanics' })
        .filter({ hasText: '2026-12-22' }),
    ).toHaveCount(0);

    // Reload browser -> verify PostgreSQL persistence of Employee, Brand, Manual Cell Edit, Approved Leave & Conflict Resolution
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('heading', { name: 'Conflicts & Alerts' })).toBeVisible();
    await page.locator('main select').filter({ hasText: 'All Brands' }).selectOption('brand-01');
    await expect(
      page
        .locator('div.rounded-xl', { hasText: 'No coverage: AuraSkin Botanics' })
        .filter({ hasText: '2026-12-22' }),
    ).toHaveCount(0);

    await page.getByRole('link', { name: 'Employees' }).click();
    await expect(page.locator('tbody tr', { hasText: 'API E2E Specialist' })).toBeVisible();

    await page.getByRole('link', { name: 'Brands' }).click();
    await expect(page.locator('div.rounded-xl', { hasText: 'API Mode Botanics' }).first()).toBeVisible();

    await page.getByRole('link', { name: 'Roster Management' }).click();
    await expect(page.locator('button[title^="Siddharth Verma • 2026-12-15"]').first()).toHaveText('WO');

    await page.getByRole('link', { name: 'Leave Management' }).click();
    await expect(page.locator('tbody tr', { hasText: 'Rahul Sharma' })).toContainText('approved');

    // Confirm zero localStorage record persistence
    const lsState = await page.evaluate(() =>
      window.localStorage.getItem('datastraw_roster_state_v1'),
    );
    expect(lsState).toBeNull();
  });

  test('10. Two independent browser contexts enforce optimistic concurrency (409 Conflict) cleanly', async ({
    browser,
  }) => {
    const ctxA = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const ctxB = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const pageA = await ctxA.newPage();
    const pageB = await ctxB.newPage();

    try {
      await Promise.all([pageA.goto('/'), pageB.goto('/')]);
      await Promise.all([
        signInViaUi(pageA, 'ops.lead@datastraw.io', 'DataStrawOps#2026'),
        signInViaUi(pageB, 'ops.lead@datastraw.io', 'DataStrawOps#2026'),
      ]);
      await Promise.all([
        expect(pageA.getByRole('heading', { name: 'Operational Overview' })).toBeVisible(),
        expect(pageB.getByRole('heading', { name: 'Operational Overview' })).toBeVisible(),
      ]);

      await Promise.all([
        pageA.getByRole('link', { name: 'Roster Management' }).click(),
        pageB.getByRole('link', { name: 'Roster Management' }).click(),
      ]);

      // Both contexts now hold the SAME rosterPeriod version V in React state.
      // Manager A modifies Siddharth Verma Dec 16 -> succeeds (200), advancing server version to V+1
      const cellA = pageA.locator('button[title^="Siddharth Verma • 2026-12-16"]').first();
      await cellA.click();
      const dlgA = pageA.locator('dialog[open]');
      await dlgA.locator('select').selectOption('weekly_off');
      await dlgA.locator('input[type="text"]').fill('Manager A winner edit');
      await dlgA.getByRole('button', { name: 'Save & Revalidate' }).click();
      await expect(dlgA).toBeHidden();
      await expect(cellA).toHaveText('WO');

      // Manager B submits stale version V on Dec 17 -> receives 409, dialog stays open with conflict message,
      // and background grid automatically refreshes with Manager A's Dec 16 WO edit intact!
      const cellB = pageB.locator('button[title^="Siddharth Verma • 2026-12-17"]').first();
      await cellB.click();
      const dlgB = pageB.locator('dialog[open]');
      await dlgB.locator('select').selectOption('weekly_off');
      await dlgB.locator('input[type="text"]').fill('Manager B stale edit');
      await dlgB.getByRole('button', { name: 'Save & Revalidate' }).click();

      await expect(dlgB).toBeVisible();
      await expect(dlgB).toContainText(/Stale roster version/i);
      await dlgB.getByRole('button', { name: 'Cancel' }).click();
      await expect(dlgB).toBeHidden();

      // Verify Manager A's Dec 16 change was loaded into Manager B without silent overwrite
      await expect(pageB.locator('button[title^="Siddharth Verma • 2026-12-16"]').first()).toHaveText(
        'WO',
      );
    } finally {
      await ctxA.close();
      await ctxB.close();
    }
  });

  test('11. Pod Lead cannot read or access another pod via UI or API', async ({ browser }) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();

    try {
      await page.goto('/');
      await signInViaUi(page, 'aarav.mehta@datastraw.io', 'PodLead#2026');
      await expect(page.getByRole('heading', { name: 'Operational Overview' })).toBeVisible();

      // Employees directory must show Pod Alpha only (Arjun Kapoor in Pod Beta must NOT be present)
      await page.getByRole('link', { name: 'Employees' }).click();
      await expect(page.locator('tbody tr', { hasText: 'Rahul Sharma' })).toBeVisible();
      await expect(page.locator('tbody tr', { hasText: 'Arjun Kapoor' })).toHaveCount(0);

      // Direct authenticated API check from Pod Alpha session verifying 403 on Pod Beta & company roster
      const loginRes = await page.request.post(`${API_URL}/auth/login`, {
        data: { email: 'aarav.mehta@datastraw.io', password: 'PodLead#2026' },
      });
      expect(loginRes.status()).toBe(200);
      const token = (await loginRes.json()).data.accessToken as string;

      const crossPodEmp = await page.request.get(`${API_URL}/employees/emp-010`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      expect(crossPodEmp.status()).toBe(403);

      const companyRoster = await page.request.get(
        `${API_URL}/rosters?month=12&year=2026&scope=company`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      expect(companyRoster.status()).toBe(403);
    } finally {
      await ctx.close();
    }
  });

  test('12. Failed or expired refresh returns application to LoginView', async ({ page }) => {
    await page.goto('/');
    await signInViaUi(page, 'ops.lead@datastraw.io', 'DataStrawOps#2026');
    await expect(page.getByRole('heading', { name: 'Operational Overview' })).toBeVisible();

    // Clear the HttpOnly refresh cookie and wait for the short 6s test JWT access token to expire
    await page.context().clearCookies();
    await page.waitForTimeout(6500);

    // Trigger an authenticated request -> server returns 401 -> /auth/refresh fails 401 -> returns to LoginView
    await page.getByRole('link', { name: 'Settings' }).click();
    await page.getByRole('button', { name: /Sync from API/i }).click();

    await expect(page.getByText('Sign in to Operations Portal (PostgreSQL API)')).toBeVisible();
  });
});
