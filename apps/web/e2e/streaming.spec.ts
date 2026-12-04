import { expect, test } from '@playwright/test';
import { login } from './helpers';

test.describe('Viewer streaming journeys', () => {
  test('premium subscriber browses, opens a title and the protected video actually plays', async ({ page }) => {
    await login(page, 'viewer@streamsphere.dev', 'Viewer@123');
    await expect(page.getByRole('heading', { name: 'Continue watching' })).toBeVisible();
    await page.goto('/browse?genre=sci-fi');
    await page.getByRole('link', { name: 'Orbit of Ashes' }).click();
    await expect(page.getByRole('heading', { name: 'Orbit of Ashes', level: 1 })).toBeVisible();
    await page.getByRole('link', { name: /Play|Resume/ }).first().click();
    await expect(page).toHaveURL(/\/watch\//);
    await expect.poll(() => page.evaluate(() => document.querySelector('video')?.currentTime ?? 0), { timeout: 15_000 }).toBeGreaterThan(1);
  });

  test('free viewer is gated from premium content, upgrades in the sandbox, then can watch', async ({ page }) => {
    await login(page, 'free@streamsphere.dev', 'Viewer@123');
    await page.goto('/title/neon-monsoon');
    await expect(page.getByRole('link', { name: 'Upgrade to Premium to watch' })).toBeVisible();
    await page.goto(`/title/neon-monsoon`);
    const id = await page.evaluate(async () => (await (await fetch('/api/v1/catalog/content/neon-monsoon')).json()).data.id);
    await page.goto(`/watch/${id}`);
    await expect(page.getByRole('heading', { name: 'Premium required' })).toBeVisible();

    await page.goto('/subscription');
    await page.getByTestId('choose-PREMIUM_MONTHLY').click();
    await page.getByRole('button', { name: /^Pay/ }).click();
    await expect(page.getByText(/Premium titles are unlocked/)).toBeVisible();
    await page.goto(`/watch/${id}`);
    await expect.poll(() => page.evaluate(() => document.querySelector('video')?.currentTime ?? 0), { timeout: 15_000 }).toBeGreaterThan(0.5);
  });

  test('expired subscriber cannot replay a previously issued playback URL', async ({ page, request }) => {
    await login(page, 'viewer@streamsphere.dev', 'Viewer@123');
    const id = await page.evaluate(async () => (await (await fetch('/api/v1/catalog/content/static-bloom')).json()).data.id);
    await page.goto(`/watch/${id}`);
    await expect.poll(() => page.evaluate(() => document.querySelector('video')?.currentSrc ?? ''), { timeout: 15_000 }).toContain('/api/v1/playback/stream/');
    const url = await page.evaluate(() => document.querySelector('video')!.currentSrc);
    expect((await request.get(url, { headers: { Range: 'bytes=0-99' } })).status()).toBe(206);

    // Support expires the subscription
    const s = await request.post('/api/v1/auth/login', { data: { email: 'support@streamsphere.dev', password: 'Support@123' } });
    const token = (await s.json()).data.accessToken;
    const subs = await (await request.get('/api/v1/admin/subscriptions?q=viewer@streamsphere.dev', { headers: { Authorization: `Bearer ${token}` } })).json();
    await request.post(`/api/v1/admin/subscriptions/${subs.data[0].id}/expire`, { headers: { Authorization: `Bearer ${token}` }, data: { reason: 'e2e' } });

    const replay = await request.get(url, { headers: { Range: 'bytes=0-99' } });
    expect(replay.status()).toBe(403);
  });
});

test.describe('Staff journeys', () => {
  test('content editor creates a draft title and sees it in the admin list', async ({ page }) => {
    await login(page, 'editor@streamsphere.dev', 'Editor@123');
    await expect(page).toHaveURL(/\/admin/);
    await page.getByRole('link', { name: 'Create a title' }).click();
    await page.getByRole('button', { name: 'Create draft' }).click();
    await expect(page.getByText('Title is required')).toBeVisible();
    const title = `E2E Title ${Date.now()}`;
    await page.getByLabel('Title').fill(title);
    await page.getByLabel('Synopsis').fill('Created by Playwright.');
    await page.getByText('Drama', { exact: true }).click();
    await page.getByRole('button', { name: 'Create draft' }).click();
    await expect(page.getByRole('heading', { name: title })).toBeVisible();
    await page.getByRole('button', { name: 'Publish' }).click();
    await expect(page.getByText(/Upload and process media before publishing/)).toBeVisible();
  });

  test('viewer cannot open the admin console', async ({ page }) => {
    await login(page, 'viewer@streamsphere.dev', 'Viewer@123');
    await page.goto('/admin/users');
    await expect(page.getByRole('heading', { name: 'Access restricted' })).toBeVisible();
  });
});
