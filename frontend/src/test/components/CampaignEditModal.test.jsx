import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '../renderWithProviders';
import CampaignEditModal from '../../components/campaign/CampaignEditModal';

vi.mock('../../services/api', () => ({
  api: {
    getCampaignTranslations: vi.fn(),
    saveCampaignTranslation: vi.fn(),
    deleteCampaignTranslation: vi.fn(),
    updateCampaign: vi.fn(),
  },
}));

import { api } from '../../services/api';

const CAMPAIGN = {
  id: 'camp-1',
  title: 'Original Title',
  description: 'Original Description',
  deadline: '2028-05-01T00:00:00.000Z',
  target_amount: 1000,
};

describe('CampaignEditModal (#1428)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows a retryable translation-only error on failed read, blocks blind overwrites, keeps basic fields usable, and recovers on retry', async () => {
    api.getCampaignTranslations
      .mockRejectedValueOnce(new Error('Translations service unavailable'))
      .mockResolvedValueOnce([
        {
          locale: 'fr',
          title: 'Titre existant',
          description: 'Description existante',
          milestone_titles: [],
        },
      ]);
    api.updateCampaign.mockResolvedValue({ ...CAMPAIGN, title: 'Updated Title' });

    const onSaved = vi.fn();
    const onClose = vi.fn();

    renderWithProviders(
      <CampaignEditModal
        isOpen
        campaign={CAMPAIGN}
        onClose={onClose}
        onSaved={onSaved}
        token="tok"
      />
    );

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Translations service unavailable');

    // Locale buttons must not pretend translations are empty or allow opening blank forms.
    expect(screen.queryByRole('button', { name: /\+ Add Translation/i })).not.toBeInTheDocument();
    const frButton = screen.getByRole('button', { name: 'French (Français)' });
    expect(frButton).toBeDisabled();

    // Basic campaign fields remain editable and saveable.
    const titleInput = screen.getByDisplayValue('Original Title');
    fireEvent.change(titleInput, { target: { value: 'Updated Title' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));

    await waitFor(() =>
      expect(api.updateCampaign).toHaveBeenCalledWith('camp-1', { title: 'Updated Title' }, 'tok')
    );

    // Retry translation fetch and verify recovery of existing French translation.
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));

    const editFrButton = await screen.findByRole('button', { name: /✓ Edit French \(Français\)/i });
    expect(editFrButton).not.toBeDisabled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();

    fireEvent.click(editFrButton);
    expect(screen.getByPlaceholderText('Title in selected language')).toHaveValue('Titre existant');
    expect(screen.getByPlaceholderText('Description in selected language')).toHaveValue(
      'Description existante'
    );
  });
});
