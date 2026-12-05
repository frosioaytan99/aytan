const test = require('node:test');
const assert = require('node:assert/strict');
const {
  toAppwriteData,
  toSupabaseData,
  normalizeUsername,
} = require('./appwriteCompatibility.cjs');

test('converts JSON columns to canonical JSON text and back', () => {
  const source = { categories: { violence: 0.1 }, category_scores: '[1,2]', context: null };
  const appwrite = toAppwriteData('ai_moderation_logs', source);
  assert.equal(appwrite.categories, '{"violence":0.1}');
  assert.equal(appwrite.category_scores, '[1,2]');
  assert.equal(appwrite.context, null);
  assert.deepEqual(toSupabaseData('ai_moderation_logs', appwrite), {
    categories: { violence: 0.1 },
    category_scores: [1, 2],
    context: null,
  });
  assert.deepEqual(source, { categories: { violence: 0.1 }, category_scores: '[1,2]', context: null });
});

test('rejects malformed JSON rather than silently corrupting it', () => {
  assert.throws(() => toAppwriteData('push_subscriptions', { subscription: '{bad' }), /Invalid JSON/);
  assert.throws(() => toSupabaseData('ai_moderation_logs', { context: '{bad' }), /Invalid JSON/);
});

test('preserves date-only values as UTC midnight and round-trips the UTC day', () => {
  const source = { viewed_on: '2026-12-05' };
  const appwrite = toAppwriteData('profile_views', source);
  assert.equal(appwrite.viewed_on, '2026-12-05T00:00:00.000Z');
  assert.deepEqual(toSupabaseData('profile_views', appwrite), source);
});

test('normalizes usernames consistently with the sign-up rules', () => {
  assert.equal(normalizeUsername('  @@Aytan_42  '), 'aytan_42');
  assert.equal(normalizeUsername(null), '');
});

test('converts the profiles gallery_urls string array to JSON text and back', () => {
  const source = { gallery_urls: ['private-media:user/photo-1.png', 'https://cdn.example/image.png'] };
  const appwrite = toAppwriteData('profiles', source);
  assert.equal(appwrite.gallery_urls, JSON.stringify(source.gallery_urls));
  assert.deepEqual(toSupabaseData('profiles', appwrite), source);
  assert.deepEqual(source.gallery_urls, ['private-media:user/photo-1.png', 'https://cdn.example/image.png']);
});

test('rejects malformed profile gallery URL data', () => {
  assert.throws(() => toAppwriteData('profiles', { gallery_urls: 'not-an-array' }), /Invalid string array/);
  assert.throws(() => toSupabaseData('profiles', { gallery_urls: '123' }), /Invalid string array/);
});
