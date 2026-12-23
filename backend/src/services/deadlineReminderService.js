const db = require('../config/database');
const logger = require('../config/logger');
const { sendCampaignDeadlineReminderEmail } = require('./emailService');

const HOUR_MS = 60 * 60 * 1000;

function frontendBaseUrl() {
  return (process.env.FRONTEND_URL || 'http://localhost:5173').replace(/\/$/, '');
}

function displayHoursLeft(deadline, now, reminderWindow) {
  const remaining = Math.floor((new Date(deadline).getTime() - now) / HOUR_MS);
  if (!Number.isFinite(remaining)) return reminderWindow;
  return Math.min(reminderWindow, Math.max(1, remaining));
}

async function processRemindersForHoursLeft(reminderWindow, now) {
  // Look for campaigns that expire within the next `reminderWindow` hours
  // Down to `reminderWindow - 12` hours, so we have a wide window to catch them if the worker was down.
  // Deduplication in emailService is keyed on the window, so we don't double-send.
  const maxTime = new Date(now + reminderWindow * HOUR_MS);
  const minTime = new Date(now + (reminderWindow - 12) * HOUR_MS);

  const { rows: campaigns } = await db.query(
    `SELECT id, title, target_amount, raised_amount, deadline
     FROM campaigns
     WHERE status = 'active'
       AND raised_amount < target_amount
       AND deadline IS NOT NULL
       AND deadline <= $1
       AND deadline > $2`,
    [maxTime, minTime]
  );

  for (const campaign of campaigns) {
    const { rows: backers } = await db.query(
      `SELECT DISTINCT ON (u.id) u.id, u.email, u.name
       FROM contributions c
       JOIN users u ON u.wallet_public_key = c.sender_public_key
       WHERE c.campaign_id = $1 AND u.email IS NOT NULL AND c.refunded = FALSE`,
      [campaign.id]
    );

    const campaignUrl = `${frontendBaseUrl()}/campaigns/${campaign.id}`;
    const hoursLeft = displayHoursLeft(campaign.deadline, now, reminderWindow);

    for (const backer of backers) {
      try {
        await sendCampaignDeadlineReminderEmail({
          to: backer.email,
          campaignId: campaign.id,
          reminderWindow,
          hoursLeft,
          contributorName: backer.name,
          campaignTitle: campaign.title,
          campaignUrl,
          targetAmount: campaign.target_amount,
          raisedAmount: campaign.raised_amount,
        });
      } catch (err) {
        logger.error('Failed to send deadline reminder', {
          email: backer.email,
          campaignId: campaign.id,
          error: err.message,
        });
      }
    }
  }
}

async function sendDeadlineReminders() {
  try {
    const now = Date.now();
    await processRemindersForHoursLeft(48, now);
    await processRemindersForHoursLeft(12, now);
  } catch (err) {
    logger.error('Error in sendDeadlineReminders', { error: err.message });
  }
}

module.exports = {
  sendDeadlineReminders,
};
