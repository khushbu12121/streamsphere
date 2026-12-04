import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ContentCard } from '@/components/content-card';
import { PlanCard } from '@/components/plan-card';
import { EmptyState, ErrorState, StatusBadge } from '@/components/ui';
import { ApiError } from '@/lib/api';
import type { Content, Plan } from '@/lib/types';

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), push: vi.fn() }), useSearchParams: () => new URLSearchParams('next=/title/x'), usePathname: () => '/' }));
const loginMock = vi.fn();
vi.mock('@/lib/auth', () => ({ useAuth: () => ({ login: loginMock, register: vi.fn() }) }));

const base: Content = {
  id: 'c1', type: 'MOVIE', title: 'Neon Monsoon', slug: 'neon-monsoon', synopsis: '', releaseYear: 2025, maturityRating: 'A', tier: 'PREMIUM', status: 'PUBLISHED',
  durationSec: 100, posterUrl: '/p.svg', backdropUrl: null, featured: false, publishedAt: null, updatedAt: '', version: 1, parentId: null, seasonNumber: null, episodeNumber: null,
  cast: [], director: null, category: null, genres: [{ id: 'g', name: 'Thriller', slug: 'thriller' }], popularity: 0, episodeCount: 0, hasMedia: true,
};

describe('ContentCard', () => {
  it('links to the title page and shows premium badge, year and genre', () => {
    render(<ContentCard item={base} />);
    const link = screen.getByRole('link', { name: 'Neon Monsoon' });
    expect(link).toHaveAttribute('href', '/title/neon-monsoon');
    expect(screen.getByText('Premium')).toBeInTheDocument();
    expect(screen.getByText('2025 · Thriller')).toBeInTheDocument();
  });
  it('episodes link straight to the player and render a progress bar', () => {
    const { container } = render(<ContentCard item={{ ...base, type: 'EPISODE', tier: 'FREE', seriesTitle: 'Signal Lost', seasonNumber: 1, episodeNumber: 2 }} progress={{ positionSec: 50, durationSec: 100 }} />);
    expect(screen.getByRole('link')).toHaveAttribute('href', '/watch/c1');
    expect(screen.queryByText('Premium')).not.toBeInTheDocument();
    expect(container.querySelector('[style*="width: 50%"]')).not.toBeNull();
  });
});

describe('PlanCard', () => {
  const plan: Plan = { id: 'p', code: 'PREMIUM_MONTHLY', name: 'Premium', description: 'All of it', priceCents: 19900, currency: 'INR', intervalDays: 30, maxStreams: 2, includesPremium: true, maxQuality: '720p' };
  it('lets users choose a premium plan they do not have', async () => {
    const onChoose = vi.fn();
    render(<PlanCard plan={plan} current={false} onChoose={onChoose} />);
    expect(screen.getByText('2 screens at a time')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Choose Premium' }));
    expect(onChoose).toHaveBeenCalled();
  });
  it('disables the current plan and the free plan', () => {
    render(<><PlanCard plan={plan} current onChoose={vi.fn()} /><PlanCard plan={{ ...plan, code: 'FREE', name: 'Free', priceCents: 0, includesPremium: false }} current={false} onChoose={vi.fn()} /></>);
    expect(screen.getByRole('button', { name: 'Current plan' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Included' })).toBeDisabled();
  });
});

describe('UI states', () => {
  it('ErrorState shows the API message and retries', async () => {
    const retry = vi.fn();
    render(<ErrorState error={new ApiError(403, 'ENTITLEMENT_REQUIRED', 'Premium needed')} onRetry={retry} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Premium needed');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
  });
  it('EmptyState and StatusBadge render accessible text', () => {
    render(<><EmptyState title="Nothing here" message="Add something" /><StatusBadge status="CONCURRENT_LIMIT" /></>);
    expect(screen.getByText('Nothing here')).toBeInTheDocument();
    expect(screen.getByText('CONCURRENT LIMIT')).toBeInTheDocument();
  });
});

describe('LoginForm', () => {
  beforeEach(() => loginMock.mockReset());
  it('shows validation errors and does not submit invalid input', async () => {
    const { LoginForm } = await import('@/components/auth-forms');
    render(<LoginForm />);
    await userEvent.type(screen.getByLabelText('Email'), 'not-an-email');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter a valid email')).toBeInTheDocument();
    expect(screen.getByText('Password is required')).toBeInTheDocument();
    expect(loginMock).not.toHaveBeenCalled();
  });
  it('submits credentials and surfaces server errors', async () => {
    loginMock.mockRejectedValueOnce(new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password'));
    const { LoginForm } = await import('@/components/auth-forms');
    render(<LoginForm />);
    await userEvent.click(screen.getByRole('button', { name: 'Premium viewer' }));
    await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(loginMock).toHaveBeenCalledWith('viewer@streamsphere.dev', 'Viewer@123'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
  });
});
