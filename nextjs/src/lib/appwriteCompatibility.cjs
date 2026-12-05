const JSON_COLUMNS = Object.freeze({
  ai_moderation_logs: ['categories', 'category_scores', 'context'],
  push_subscriptions: ['subscription'],
});

const ARRAY_COLUMNS = Object.freeze({
  profiles: ['gallery_urls'],
});

const DATE_COLUMNS = Object.freeze({
  profile_views: ['viewed_on'],
  photo_views: ['viewed_on'],
  site_visits: ['visit_day'],
});

function parseJsonValue(value, table, column) {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'string') return value;
  try {
    return JSON.parse(value);
  } catch {
    throw new TypeError(`Invalid JSON in ${table}.${column}`);
  }
}

function toJsonText(value, table, column) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    // Validate strings instead of silently double-encoding or storing broken JSON.
    try {
      return JSON.stringify(JSON.parse(value));
    } catch {
      throw new TypeError(`Invalid JSON in ${table}.${column}`);
    }
  }
  return JSON.stringify(value);
}

function toAppwriteDateTime(value, table, column) {
  if (value === null || value === undefined) return value;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) throw new TypeError(`Invalid date in ${table}.${column}`);
    return value.toISOString();
  }
  if (typeof value !== 'string') throw new TypeError(`Invalid date in ${table}.${column}`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value}T00:00:00.000Z`;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new TypeError(`Invalid date in ${table}.${column}`);
  return parsed.toISOString();
}

function toSupabaseDate(value, table, column) {
  if (value === null || value === undefined) return value;
  if (typeof value !== 'string' || Number.isNaN(new Date(value).getTime())) {
    throw new TypeError(`Invalid Appwrite datetime in ${table}.${column}`);
  }
  // These columns are DATE (not TIMESTAMPTZ) in Supabase. Preserve the UTC day
  // used when writing them to Appwrite; never convert through local time.
  return value.slice(0, 10);
}

function convertRecord(table, record, direction) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new TypeError('Expected a row object');
  }

  const result = { ...record };
  for (const column of JSON_COLUMNS[table] || []) {
    if (!Object.prototype.hasOwnProperty.call(result, column)) continue;
    result[column] = direction === 'toAppwrite'
      ? toJsonText(result[column], table, column)
      : parseJsonValue(result[column], table, column);
  }
  for (const column of ARRAY_COLUMNS[table] || []) {
    if (!Object.prototype.hasOwnProperty.call(result, column)) continue;
    if (direction === 'toAppwrite') {
      if (!Array.isArray(result[column]) || result[column].some(item => typeof item !== 'string')) {
        throw new TypeError(`Invalid string array in ${table}.${column}`);
      }
      result[column] = JSON.stringify(result[column]);
    } else {
      const parsed = parseJsonValue(result[column], table, column);
      if (!Array.isArray(parsed) || parsed.some(item => typeof item !== 'string')) {
        throw new TypeError(`Invalid string array in ${table}.${column}`);
      }
      result[column] = parsed;
    }
  }
  for (const column of DATE_COLUMNS[table] || []) {
    if (!Object.prototype.hasOwnProperty.call(result, column)) continue;
    result[column] = direction === 'toAppwrite'
      ? toAppwriteDateTime(result[column], table, column)
      : toSupabaseDate(result[column], table, column);
  }
  return result;
}

function toAppwriteData(table, record) {
  return convertRecord(table, record, 'toAppwrite');
}

function toSupabaseData(table, record) {
  return convertRecord(table, record, 'toSupabase');
}

function normalizeUsername(value) {
  return String(value || '').trim().replace(/^@+/, '').toLowerCase();
}

module.exports = {
  toAppwriteData,
  toSupabaseData,
  normalizeUsername,
};
