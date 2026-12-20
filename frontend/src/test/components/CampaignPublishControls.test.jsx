import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '../renderWithProviders';
import CampaignPublishControls from '../../components/campaign/CampaignPublishControls';

vi.mock('../../services/api', () => ({
  api: {
    cloneCampaign: vi.fn(),
    publishCampaign: vi.fn(),
    scheduleCampaignPublish: vi.fn(),
  },
}));

import { api } from '../../services/api';

describe('CampaignPublishControls (#1433)', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: { ...originalLocation, reload: vi.fn() },
    });
  });

  afterEach(() => {
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: originalLocation,
    });
  });

  it('displays the timezone beside the input and sends an unambiguous ISO instant', async () => {
    api.scheduleCampaignPublish.mockResolvedValue({});
    const campaign = {
      id: 'camp-draft-1',
      status: 'draft',
      scheduled_publish_at: null,
    };

    renderWithProviders(<CampaignPublishControls campaign={campaign} isOwner navigate={vi.fn()} />);

    const expectedTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    expect(screen.getByTestId('publish-timezone')).toHaveTextContent(expectedTz);

    const localValue = '2027-08-15T14:30';
    const expectedInstant = new Date(2027, 7, 15, 14, 30, 0).toISOString();

    const input = screen.getByLabelText(`Schedule publish time (${expectedTz})`);
    fireEvent.change(input, { target: { value: localValue } });
    fireEvent.click(screen.getByRole('button', { name: 'Schedule publish' }));

    await waitFor(() =>
      expect(api.scheduleCampaignPublish).toHaveBeenCalledWith('camp-draft-1', {
        scheduled_publish_at: expectedInstant,
      })
    );
    expect(expectedInstant).toMatch(/Z$/);
  });

  it('converts a chosen local time to the exact UTC instant when timezone differs from UTC', async () => {
    api.scheduleCampaignPublish.mockResolvedValue({});
    // Simulate a timezone offset of +02:00 (getTimezoneOffset returns -120 minutes)
    const offsetSpy = vi.spyOn(Date.prototype, 'getTimezoneOffset').mockReturnValue(-120);
    const dtfSpy = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => ({
      resolvedOptions: () => ({ timeZone: 'Europe/Berlin' }),
    }));

    try {
      const campaign = {
        id: 'camp-draft-2',
        status: 'draft',
        scheduled_publish_at: null,
      };
      renderWithProviders(
        <CampaignPublishControls campaign={campaign} isOwner navigate={vi.fn()} />
      );

      expect(screen.getByTestId('publish-timezone')).toHaveTextContent('Europe/Berlin');

      const input = screen.getByLabelText('Schedule publish time (Europe/Berlin)');
      fireEvent.change(input, { target: { value: '2027-08-15T14:30' } });
      fireEvent.click(screen.getByRole('button', { name: 'Schedule publish' }));

      const expectedInstant = new Date(2027, 7, 15, 14, 30, 0).toISOString();
      await waitFor(() =>
        expect(api.scheduleCampaignPublish).toHaveBeenCalledWith('camp-draft-2', {
          scheduled_publish_at: expectedInstant,
        })
      );
      expect(expectedInstant).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    } finally {
      offsetSpy.mockRestore();
      dtfSpy.mockRestore();
    }
  });

  it('preserves the explicit unschedule path', async () => {
    api.scheduleCampaignPublish.mockResolvedValue({});
    const campaign = {
      id: 'camp-draft-3',
      status: 'draft',
      scheduled_publish_at: '2027-08-15T12:30:00.000Z',
    };

    renderWithProviders(<CampaignPublishControls campaign={campaign} isOwner navigate={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: 'Clear schedule' }));

    await waitFor(() =>
      expect(api.scheduleCampaignPublish).toHaveBeenCalledWith('camp-draft-3', {
        scheduled_publish_at: null,
      })
    );
  });
});
