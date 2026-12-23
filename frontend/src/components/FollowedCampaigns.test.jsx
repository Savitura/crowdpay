import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import React from 'react';
import FollowedCampaigns from './FollowedCampaigns';
import { api } from '../services/api';

vi.mock('../services/api', () => ({
  api: {
    getFollowedCampaigns: vi.fn(),
    updateCampaignFollow: vi.fn(),
    unfollowCampaign: vi.fn(),
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key) => key,
    i18n: { changeLanguage: () => Promise.resolve() },
  }),
}));

describe('FollowedCampaigns Component', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders loading state initially', () => {
    api.getFollowedCampaigns.mockImplementation(() => new Promise(() => {}));
    render(
      <MemoryRouter>
        <FollowedCampaigns />
      </MemoryRouter>
    );
    expect(screen.getByText(/Loading followed campaigns/i)).toBeInTheDocument();
  });

  it('renders empty state when user follows no campaigns', async () => {
    api.getFollowedCampaigns.mockResolvedValue([]);
    render(
      <MemoryRouter>
        <FollowedCampaigns />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText(/You are not following any campaigns yet/i)).toBeInTheDocument();
    });
    expect(screen.getByText(/Browse campaigns/i)).toBeInTheDocument();
  });

  it('renders API error message when loading followed campaigns fails', async () => {
    api.getFollowedCampaigns.mockRejectedValue(new Error('Failed to load campaigns'));
    render(
      <MemoryRouter>
        <FollowedCampaigns />
      </MemoryRouter>
    );

    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load campaigns');
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(screen.queryByText(/You are not following any campaigns yet/i)).not.toBeInTheDocument();
  });

  it('retries a failed load and recovers the list', async () => {
    api.getFollowedCampaigns
      .mockRejectedValueOnce(new Error('Failed to load campaigns'))
      .mockResolvedValueOnce([
        {
          id: 'c1',
          title: 'Clean water',
          status: 'active',
          raised_amount: '50',
          target_amount: '100',
          asset_type: 'USDC',
        },
      ]);
    render(
      <MemoryRouter>
        <FollowedCampaigns />
      </MemoryRouter>
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Retry' }));

    expect(await screen.findByRole('link', { name: 'Clean water' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(api.getFollowedCampaigns).toHaveBeenCalledTimes(2);
  });

  it('renders followed campaigns list', async () => {
    const mockCampaigns = [
      {
        id: 'c1',
        title: 'Solar Power for Schools',
        status: 'active',
        raised_amount: 1000,
        target_amount: 5000,
        asset_type: 'USDC',
        notify_updates: true,
        notify_milestones: false,
        notify_funding: true,
      },
    ];
    api.getFollowedCampaigns.mockResolvedValue(mockCampaigns);

    render(
      <MemoryRouter>
        <FollowedCampaigns />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Solar Power for Schools')).toBeInTheDocument();
    });
  });

  it('handles unfollow action successfully', async () => {
    const mockCampaigns = [
      {
        id: 'c1',
        title: 'Solar Power for Schools',
        status: 'active',
        raised_amount: 1000,
        target_amount: 5000,
        asset_type: 'USDC',
      },
    ];
    api.getFollowedCampaigns.mockResolvedValue(mockCampaigns);
    api.unfollowCampaign.mockResolvedValue({ success: true });

    render(
      <MemoryRouter>
        <FollowedCampaigns />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Solar Power for Schools')).toBeInTheDocument();
    });

    const unfollowButton = screen.getByRole('button', { name: /unfollow/i });
    fireEvent.click(unfollowButton);

    expect(api.unfollowCampaign).toHaveBeenCalledWith('c1');

    await waitFor(() => {
      expect(screen.queryByText('Solar Power for Schools')).not.toBeInTheDocument();
    });
    expect(screen.getByText(/You are not following any campaigns yet/i)).toBeInTheDocument();
  });

  it('handles unfollow API error and restores campaign item', async () => {
    const mockCampaigns = [
      {
        id: 'c1',
        title: 'Solar Power for Schools',
        status: 'active',
        raised_amount: 1000,
        target_amount: 5000,
        asset_type: 'USDC',
      },
    ];
    api.getFollowedCampaigns.mockResolvedValue(mockCampaigns);
    api.unfollowCampaign.mockRejectedValue(new Error('Network error on unfollow'));

    render(
      <MemoryRouter>
        <FollowedCampaigns />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Solar Power for Schools')).toBeInTheDocument();
    });

    const unfollowButton = screen.getByRole('button', { name: /unfollow/i });
    fireEvent.click(unfollowButton);

    await waitFor(() => {
      expect(screen.getByText('Network error on unfollow')).toBeInTheDocument();
    });
    expect(screen.getByText('Solar Power for Schools')).toBeInTheDocument();
  });

  it('restores only the failed unfollow row and keeps a concurrent successful removal', async () => {
    const mockCampaigns = [
      {
        id: 'c1',
        title: 'Solar Power for Schools',
        status: 'active',
        raised_amount: 1000,
        target_amount: 5000,
        asset_type: 'USDC',
        notify_updates: true,
      },
      {
        id: 'c2',
        title: 'Clean Water Wells',
        status: 'active',
        raised_amount: 2000,
        target_amount: 4000,
        asset_type: 'USDC',
        notify_updates: false,
      },
      {
        id: 'c3',
        title: 'Library Rebuild',
        status: 'active',
        raised_amount: 500,
        target_amount: 1500,
        asset_type: 'USDC',
        notify_updates: true,
      },
    ];
    api.getFollowedCampaigns.mockResolvedValue(mockCampaigns);

    let rejectFirst;
    api.unfollowCampaign.mockImplementation((id) => {
      if (id === 'c1') {
        return new Promise((_, reject) => {
          rejectFirst = reject;
        });
      }
      return Promise.resolve({ success: true });
    });
    api.updateCampaignFollow.mockResolvedValue({ success: true });

    render(
      <MemoryRouter>
        <FollowedCampaigns />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Solar Power for Schools')).toBeInTheDocument();
    });

    const unfollowButtons = screen.getAllByRole('button', { name: /unfollow/i });
    fireEvent.click(unfollowButtons[0]);
    fireEvent.click(screen.getAllByRole('button', { name: /unfollow/i })[0]);

    await waitFor(() => {
      expect(screen.queryByText('Clean Water Wells')).not.toBeInTheDocument();
    });

    const remainingCard = screen.getByText('Library Rebuild').closest('article');
    fireEvent.click(remainingCard.querySelector('input[type="checkbox"]'));

    rejectFirst(new Error('Network error on unfollow'));

    await waitFor(() => {
      expect(screen.getByText('Network error on unfollow')).toBeInTheDocument();
    });
    expect(screen.getByText('Solar Power for Schools')).toBeInTheDocument();
    expect(screen.queryByText('Clean Water Wells')).not.toBeInTheDocument();
    expect(screen.getByText('Library Rebuild')).toBeInTheDocument();

    const titles = screen.getAllByRole('link').map((link) => link.textContent);
    expect(titles.indexOf('Solar Power for Schools')).toBeLessThan(
      titles.indexOf('Library Rebuild')
    );
  });

  it('handles preference toggle action and error', async () => {
    const mockCampaigns = [
      {
        id: 'c1',
        title: 'Solar Power for Schools',
        status: 'active',
        raised_amount: 1000,
        target_amount: 5000,
        asset_type: 'USDC',
        notify_updates: true,
      },
    ];
    api.getFollowedCampaigns.mockResolvedValue(mockCampaigns);
    api.updateCampaignFollow.mockRejectedValue(new Error('Could not save preference'));

    render(
      <MemoryRouter>
        <FollowedCampaigns />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Solar Power for Schools')).toBeInTheDocument();
    });

    const checkbox = screen.getAllByRole('checkbox')[0];
    fireEvent.click(checkbox);

    await waitFor(() => {
      expect(screen.getByText('Could not save preference')).toBeInTheDocument();
    });
  });

  it('ignores an earlier rejected write after a newer preference choice on the same row and field', async () => {
    const deferred = () => {
      let resolve;
      let reject;
      const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };

    const requests = [deferred(), deferred(), deferred()];
    let callIndex = 0;

    api.getFollowedCampaigns.mockResolvedValue([
      {
        id: 'c1',
        title: 'Solar Power for Schools',
        status: 'active',
        raised_amount: 1000,
        target_amount: 5000,
        asset_type: 'USDC',
        notify_updates: true,
        notify_milestones: false,
        notify_funding: true,
      },
    ]);
    api.updateCampaignFollow.mockImplementation(() => requests[callIndex++].promise);

    render(
      <MemoryRouter>
        <FollowedCampaigns />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Solar Power for Schools')).toBeInTheDocument();
    });

    const updatesCheckbox = screen.getByLabelText('Campaign updates');
    expect(updatesCheckbox).toBeChecked();

    // 1. Toggle off (stays pending)
    fireEvent.click(updatesCheckbox);
    expect(updatesCheckbox).not.toBeChecked();

    // 2. Toggle back on and succeed
    fireEvent.click(updatesCheckbox);
    expect(updatesCheckbox).toBeChecked();
    requests[1].resolve({ success: true });
    await waitFor(() => {
      expect(updatesCheckbox).toBeChecked();
    });

    // 3. Toggle off again and succeed
    fireEvent.click(updatesCheckbox);
    expect(updatesCheckbox).not.toBeChecked();
    requests[2].resolve({ success: true });
    await waitFor(() => {
      expect(updatesCheckbox).not.toBeChecked();
    });

    // 4. Earlier request #1 rejects late; must not flip checkbox back to true
    requests[0].reject(new Error('Stale preference error'));
    await Promise.resolve();
    await waitFor(() => {
      expect(updatesCheckbox).not.toBeChecked();
    });
    expect(screen.queryByText('Stale preference error')).not.toBeInTheDocument();
  });

  it('tracks independent fields and rows separately without serializing them together', async () => {
    const deferred = () => {
      let resolve;
      let reject;
      const promise = new Promise((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    };

    const byKey = new Map();
    api.getFollowedCampaigns.mockResolvedValue([
      {
        id: 'c1',
        title: 'Solar Power for Schools',
        status: 'active',
        raised_amount: 1000,
        target_amount: 5000,
        asset_type: 'USDC',
        notify_updates: true,
        notify_milestones: false,
        notify_funding: false,
      },
      {
        id: 'c2',
        title: 'Clean Water Wells',
        status: 'active',
        raised_amount: 2000,
        target_amount: 4000,
        asset_type: 'USDC',
        notify_updates: true,
        notify_milestones: false,
        notify_funding: false,
      },
    ]);
    api.updateCampaignFollow.mockImplementation((campaignId, payload) => {
      const field = Object.keys(payload)[0];
      const req = deferred();
      byKey.set(`${campaignId}:${field}`, req);
      return req.promise;
    });

    render(
      <MemoryRouter>
        <FollowedCampaigns />
      </MemoryRouter>
    );

    await waitFor(() => {
      expect(screen.getByText('Solar Power for Schools')).toBeInTheDocument();
    });

    const row1 = screen.getByText('Solar Power for Schools').closest('article');
    const row2 = screen.getByText('Clean Water Wells').closest('article');

    const row1Updates = row1.querySelectorAll('input[type="checkbox"]')[0];
    const row1Milestones = row1.querySelectorAll('input[type="checkbox"]')[1];
    const row2Updates = row2.querySelectorAll('input[type="checkbox"]')[0];

    // Fire three writes concurrently across two fields and two rows
    fireEvent.click(row1Updates); // c1 notify_updates -> false
    fireEvent.click(row1Milestones); // c1 notify_milestones -> true
    fireEvent.click(row2Updates); // c2 notify_updates -> false

    expect(api.updateCampaignFollow).toHaveBeenCalledTimes(3);
    expect(byKey.size).toBe(3);

    // Reject only c1:notify_updates; the other field and row stay unchanged
    byKey.get('c1:notify_updates').reject(new Error('Row 1 updates failed'));

    await waitFor(() => {
      expect(screen.getByText('Row 1 updates failed')).toBeInTheDocument();
    });
    expect(row1Updates).toBeChecked();
    expect(row1Milestones).toBeChecked();
    expect(row2Updates).not.toBeChecked();

    // Resolve the remaining independent requests
    byKey.get('c1:notify_milestones').resolve({ success: true });
    byKey.get('c2:notify_updates').resolve({ success: true });

    await waitFor(() => {
      expect(row1Milestones).toBeChecked();
      expect(row2Updates).not.toBeChecked();
    });
  });
});
