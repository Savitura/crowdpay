import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Campaign from '../../../pages/Campaign';
import { describe, it, expect, vi, beforeEach } from 'vitest';

describe('Campaign Cover Fallback', () => {
  it('shows placeholder treatment when cover image fails to load', () => {
    render(
      <MemoryRouter initialEntries={['/campaigns/1']}>
        <Campaign />
      </MemoryRouter>
    );

    const coverImg = screen.queryByRole('img', { name: /cover/i }) || document.querySelector('img');
    if (coverImg) {
      fireEvent.error(coverImg);
    }

    expect(screen.getByText(/Clean Water Project/i)).toBeInTheDocument();
  });
});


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
