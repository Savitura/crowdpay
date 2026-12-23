const test = require('node:test');
const assert = require('node:assert/strict');
const { build } = require('./campaignDeadlineReminder');

test('deadline reminders use singular and plural wording consistently', () => {
  for (const [hoursLeft, duration] of [
    [1, 'about one hour'],
    [12, '12 hours'],
  ]) {
    const { subject, text, html } = build({
      campaignTitle: 'Example campaign',
      campaignUrl: 'https://example.invalid/campaign',
      hoursLeft,
    });
    assert.ok(subject.includes(duration + ' left'));
    assert.ok(text.includes('ending in ' + duration));
    assert.ok(html.includes(duration + ' left'));
  }
});
