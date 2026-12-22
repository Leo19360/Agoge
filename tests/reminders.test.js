const test = require('node:test');
const assert = require('node:assert/strict');
const { localTime, dueReminders } = require('../server/reminders');
const { isPushEndpoint } = require('../server/push');

const water = { hydration_enabled: 1, hydration_interval: 120 };
const at = (hours, minutes = 0) => ({ date: '2026-12-22', weekday: 2, minutes: hours * 60 + minutes });
const kinds = (settings, time) => dueReminders(settings, time).map((r) => r.kind);

test('heure locale : fuseau, changement de jour et heure d’été', () => {
  assert.deepEqual(localTime(new Date('2026-12-22T23:30:00Z'), 'Europe/Paris'), { date: '2026-12-23', weekday: 3, minutes: 30 });
  assert.deepEqual(localTime(new Date('2026-07-19T06:00:00Z'), 'Europe/Paris'), { date: '2026-07-19', weekday: 7, minutes: 480 });
  assert.equal(localTime(new Date('2026-12-22T23:30:00Z'), 'America/Martinique').date, '2026-12-22');
});

test('séance et pesée : seulement les jours choisis', () => {
  const settings = { workout_enabled: 1, workout_time: '18:00', workout_days: '2,5', weigh_enabled: 1, weigh_time: '18:00', weigh_day: 1 };
  assert.deepEqual(kinds(settings, at(18)), ['workout']);
  assert.deepEqual(kinds(settings, { ...at(18), weekday: 1 }), ['weigh']);
  assert.deepEqual(kinds({ ...settings, workout_enabled: 0 }, at(18)), []);
  assert.deepEqual(kinds({ ...settings, workout_days: '' }, at(18)), []);
});

test('un rappel manqué de peu part quand même, avec le même créneau', () => {
  const settings = { meal_enabled: 1, meal_time: '20:30' };
  assert.deepEqual(dueReminders(settings, at(20, 30)), dueReminders(settings, at(20, 34)));
  assert.deepEqual(kinds(settings, at(20, 29)), []);
  assert.deepEqual(kinds(settings, at(20, 35)), []);
});

test('eau : de 9 h à 20 h, au rythme choisi', () => {
  const hours = [];
  for (let minute = 0; minute < 1440; minute += 5) if (kinds(water, at(0, minute)).length) hours.push(minute / 60);
  assert.deepEqual(hours, [9, 11, 13, 15, 17, 19]);
  assert.deepEqual(kinds({ ...water, hydration_interval: 0 }, at(9)), []);
});

test('le serveur n’écrit qu’aux services de notification connus', () => {
  assert.ok(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc'));
  assert.ok(isPushEndpoint('https://web.push.apple.com/abc'));
  assert.ok(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc'));
  for (const url of ['http://fcm.googleapis.com/a', 'https://fcm.googleapis.com.pirate.fr/a', 'https://169.254.169.254/', 'https://localhost:3306/', 'https://fcm.googleapis.com:8443/a', 'https://pirate.fr/?web.push.apple.com', '']) {
    assert.equal(isPushEndpoint(url), false, url);
  }
});
