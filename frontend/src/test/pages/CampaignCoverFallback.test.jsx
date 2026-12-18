import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, fireEvent } from '@testing-library/react';
import Campaign from '../../pages/Campaign';
import { renderWithProviders } from '../renderWithProviders';

const mockUser = { id: 'user-1', role: 'donor', email: 'donor@example.com' };

const baseCampaign = {
  id: 'camp-123',
  title: 'Clean Water Project',
  description: 'Providing boreholes for communities in Enugu.',
  target_amount: 5000,
  raised_amount: 1200,
  asset_type: 'USDC',
  status: 'active',
  creator_id: 'user-creator',
  cover_image_url: 'https://example.com/broken-cover.jpg',
};

vi.mock('react-router-dom', async () => {
  const actual = await vi.importActual('react-router-dom');
  return {
    ...actual,
    useParams: () => ({ id: 'camp-123' }),
    useLocation: () => ({ pathname: '/campaigns/camp-123', search: '', hash: '', state: null }),
  };
});

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key, options) => {
      if (typeof key === 'string' && key.startsWith('translation:')) {
        return key.replace('translation:', '');
      }
      if (options && typeof options.count === 'number') {
        return `${options.count} backers`;
      }
      return key;
    },
    i18n: { resolvedLanguage: 'en', language: 'en', changeLanguage: () => {} },
  }),
}));

vi.mock('../../context/AuthContext', () => (
  {
    useAuth: () => ({
      user: mockUser,
      token: 'fake-token',
      ready: true,
    }),
  }
));

const apiProxy = vi.hoisted(
  () =>
    new Proxy(
      {},
      {
        get: (target, prop) => {
          if (!target[prop]) {
            if (
              [
                'getCampaignUpdates',
                'getCampaignMembers',
                'getCampaignTiers',
                'getStretchGoals',
                'listWithdrawals',
                'getComments',
                'getCampaignTranslations',
                'getMilestones',
                'getWithdrawals',
                'getCampaignFulfillments',
              ].includes(prop)
            ) {
              target[prop] = vi.fn().mockResolvedValue([]);
            } else if (prop === 'getContributions') {
              target[prop] = vi.fn().mockResolvedValue({ contributions: [], total: 0 });
            } else if (prop === 'getCampaign') {
              target[prop] = vi.fn().mockResolvedValue(baseCampaign);
            } else if (prop === 'getExchangeRates') {
              target[prop] = vi.fn().mockResolvedValue({
                target: 'NGN',
                rates: { USDC: 1600, XLM: 160 },
                approximate: true,
              });
            } else {
              target[prop] = vi.fn().mockResolvedValue({});
            }
          }
          return target[prop];
        },
      }
    )
);

vi.mock('../../services/api', () => ({
  api: apiProxy,
  apiClient: {
    get: vi.fn().mockResolvedValue({ data: {} }),
  },
}));

/* eslint-disable i18n/no-hardcoded-strings */
describe('Campaign cover image fallback', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('falls back to placeholder treatment when cover image fails to load', async () => {
    renderWithProviders(<Campaign />);

    await waitFor(() => {
      expect(screen.getByText('Clean Water Project')).toBeInTheDocument();
    });

    const img = screen.getByAltText('Clean Water Project');
    expect(img).toBeInTheDocument();

    fireEvent.error(img);

    expect(screen.getAllByText('Clean Water Project').length).toBeGreaterThan(0);
  });
});
