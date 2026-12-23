import React, { useMemo, useState } from 'react';
import { api } from '../../services/api';

function getLocalTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function toIsoInstantFromLocal(localValue) {
  if (!localValue) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(localValue);
  if (!match) return null;
  const [, year, month, day, hour, minute, second = '0'] = match;
  const date = new Date(
    Number(year),
    Number(month) - 1,
    Number(day),
    Number(hour),
    Number(minute),
    Number(second)
  );
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export default function CampaignPublishControls({ campaign, isOwner, navigate }) {
  const [cloning, setCloning] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [scheduledAt, setScheduledAt] = useState('');
  const [error, setError] = useState('');
  const timeZone = useMemo(() => getLocalTimeZone(), []);

  if (!isOwner || !campaign) return null;

  async function clone() {
    setCloning(true);
    setError('');
    try {
      const newCampaign = await api.cloneCampaign(campaign.id);
      navigate(`/campaigns/${newCampaign.id}`);
    } catch (err) {
      setError(err.message || 'Could not clone campaign');
      setCloning(false);
    }
  }

  async function publishNow() {
    setPublishing(true);
    setError('');
    try {
      await api.publishCampaign(campaign.id);
      window.location.reload();
    } catch (err) {
      setError(err.message || 'Could not publish campaign');
      setPublishing(false);
    }
  }

  async function schedulePublish(e) {
    e.preventDefault();
    setScheduling(true);
    setError('');
    try {
      let scheduledPublishAt = null;
      if (scheduledAt) {
        scheduledPublishAt = toIsoInstantFromLocal(scheduledAt);
        if (!scheduledPublishAt) {
          setError('Please choose a valid date and time.');
          setScheduling(false);
          return;
        }
      }
      await api.scheduleCampaignPublish(campaign.id, {
        scheduled_publish_at: scheduledPublishAt,
      });
      window.location.reload();
    } catch (err) {
      setError(err.message || 'Could not schedule publishing');
      setScheduling(false);
    }
  }

  async function clearSchedule() {
    setScheduling(true);
    setError('');
    try {
      await api.scheduleCampaignPublish(campaign.id, { scheduled_publish_at: null });
      window.location.reload();
    } catch (err) {
      setError(err.message || 'Could not clear scheduled publishing');
      setScheduling(false);
    }
  }

  return (
    <div data-no-print style={{ marginBottom: '1.25rem' }}>
      {campaign.status === 'draft' && (
        <div
          className="campaign-card"
          style={{
            minHeight: 'auto',
            padding: '0.85rem',
            marginBottom: '0.75rem',
            display: 'grid',
            gap: '0.6rem',
          }}
        >
          <strong style={{ fontSize: '0.9rem' }}>This campaign is a draft</strong>
          <p style={{ fontSize: '0.82rem', color: 'var(--color-text-hint)', margin: 0 }}>
            No wallet or on-chain contracts exist yet. Publish now, or schedule an automatic publish
            time.
          </p>
          {campaign.scheduled_publish_at && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.6rem',
                flexWrap: 'wrap',
              }}
            >
              <p style={{ fontSize: '0.82rem', margin: 0 }}>
                Scheduled to auto-publish at{' '}
                {new Date(campaign.scheduled_publish_at).toLocaleString()} ({timeZone})
              </p>
              <button
                type="button"
                className="btn-secondary"
                onClick={clearSchedule}
                disabled={scheduling}
                style={{ fontSize: '0.8rem', padding: '0.25rem 0.6rem' }}
              >
                {scheduling ? 'Clearing...' : 'Clear schedule'}
              </button>
            </div>
          )}
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-primary"
              onClick={publishNow}
              disabled={publishing}
            >
              {publishing ? 'Publishing...' : 'Publish now'}
            </button>
          </div>
          <form
            onSubmit={schedulePublish}
            style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', alignItems: 'center' }}
          >
            <input
              type="datetime-local"
              aria-label={`Schedule publish time (${timeZone})`}
              value={scheduledAt}
              onChange={(e) => setScheduledAt(e.target.value)}
              style={{ fontSize: '0.85rem' }}
            />
            <span
              style={{ fontSize: '0.8rem', color: 'var(--color-text-hint)' }}
              data-testid="publish-timezone"
            >
              {timeZone}
            </span>
            <button
              type="submit"
              className="btn-secondary"
              disabled={scheduling}
              style={{ fontSize: '0.85rem' }}
            >
              {scheduling ? 'Saving...' : 'Schedule publish'}
            </button>
          </form>
          {error && (
            <p className="alert alert--error" style={{ fontSize: '0.8rem', margin: 0 }}>
              {error}
            </p>
          )}
        </div>
      )}
      <button
        type="button"
        className="btn-secondary"
        style={{ fontSize: '0.85rem' }}
        onClick={clone}
        disabled={cloning}
      >
        {cloning ? 'Cloning...' : 'Clone campaign'}
      </button>
      {campaign.status !== 'draft' && error && (
        <p className="alert alert--error" style={{ fontSize: '0.8rem', marginTop: '0.5rem' }}>
          {error}
        </p>
      )}
    </div>
  );
}
