#!/usr/bin/env node
/**
 * Weshbien2 migration preflight.
 * READ-ONLY: inventories Supabase and Appwrite; never creates, updates or deletes data.
 * Run from nextjs/: npm run migration:preflight
 */
const SOURCE_TABLES = [
  "account_login_history","account_suspensions","ai_assistant_settings","ai_moderation_logs",
  "ai_moderation_settings","api_rate_limit_events","badges","blocked_emails","blocks",
  "communities","community_invites","community_members","community_messages","couple_requests",
  "forum_categories","forum_poll_votes","forum_polls","forum_replies","forum_topic_views",
  "forum_topics","friend_requests","group_chat_members","group_chat_messages","group_chats",
  "guest_name_counter","individual_post_comments","individual_post_likes","individual_posts",
  "legacy_member_imports","member_statuses","message_reactions","messages","moderation_logs",
  "notification_preferences","notifications","perchance_age_verifications","photo_comments",
  "photo_moderation_bypass_users","photo_transfer_access","photo_views","post_comments",
  "post_likes","posts","profile_follows","profile_likes","profile_views","profiles",
  "push_subscriptions","question_answer_likes","question_answers","questions","reports",
  "site_visits","stories","user_badges","user_roles"
];
const SOURCE_BUCKETS = ["chat-attachments","community-photos","community-private"];

function required(name, value) {
  if (!value) throw new Error("Missing required environment variable: " + name);
  return value;
}
function makeUrl(base, path) {
  return base.replace(/\/+$/, "") + "/" + path.replace(/^\/+/, "");
}
async function requestJson(url, headers, options = {}) {
  const response = await fetch(url, { ...options, headers: { Accept: "application/json", ...headers, ...(options.headers || {}) }, signal: AbortSignal.timeout(20000), cache: "no-store" });
  const body = await response.text();
  let parsed = null;
  try { parsed = body ? JSON.parse(body) : null; } catch { /* handled below */ }
  if (!response.ok) {
    const message = parsed?.message || parsed?.error || ("HTTP " + response.status);
    throw new Error(message + " (" + response.status + ")");
  }
  return { response, data: parsed };
}
async function supabaseCount(base, key, table) {
  const url = new URL(makeUrl(base, "rest/v1/" + encodeURIComponent(table)));
  url.searchParams.set("select", "*");
  url.searchParams.set("limit", "1");
  const { response } = await requestJson(url.toString(), { apikey: key, Authorization: "Bearer " + key, Prefer: "count=exact", Range: "0-0" });
  const range = response.headers.get("content-range") || "";
  const match = range.match(/\/(\d+|\*)$/);
  if (!match || match[1] === "*") throw new Error("Exact count unavailable for Supabase table " + table);
  return Number(match[1]);
}
async function appwriteList(base, project, key, path) {
  return (await requestJson(makeUrl(base, path), { "X-Appwrite-Project": project, "X-Appwrite-Key": key })).data;
}
async function appwriteTableCount(base, project, key, database, table) {
  const url = new URL(makeUrl(base, "tablesdb/" + encodeURIComponent(database) + "/tables/" + encodeURIComponent(table) + "/rows"));
  url.searchParams.append("queries[]", JSON.stringify({ method: "limit", values: [1] }));
  const data = await appwriteList(base, project, key, url.pathname + url.search);
  return Number(data.total ?? 0);
}
async function countSupabaseStorage(base, key, bucket) {
  let total = 0;
  const pending = [""];
  while (pending.length) {
    const prefix = pending.pop();
    let offset = 0;
    while (true) {
      const url = makeUrl(base, "storage/v1/object/list/" + encodeURIComponent(bucket));
      const { data } = await requestJson(url, { apikey: key, Authorization: "Bearer " + key, "Content-Type": "application/json" }, {
        method: "POST",
        body: JSON.stringify({ prefix, limit: 1000, offset, sortBy: { column: "name", order: "asc" } })
      });
      if (!Array.isArray(data)) throw new Error("Unexpected Storage listing response for " + bucket);
      for (const item of data) {
        if (item.id) total += 1;
        else pending.push(prefix ? prefix + "/" + item.name : item.name);
      }
      if (data.length < 1000) break;
      offset += data.length;
    }
  }
  return total;
}
async function main() {
  const supabaseUrl = required("NEXT_PUBLIC_SUPABASE_URL or SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL);
  const supabaseKey = required("SUPABASE_SERVICE_ROLE_KEY", process.env.SUPABASE_SERVICE_ROLE_KEY);
  const appwriteEndpoint = (process.env.APPWRITE_ENDPOINT || "https://fra.cloud.appwrite.io/v1").replace(/\/+$/, "");
  const appwriteProject = required("APPWRITE_PROJECT_ID", process.env.APPWRITE_PROJECT_ID || "6b0c4a2f00140c4381aa");
  const appwriteKey = required("APPWRITE_API_KEY", process.env.APPWRITE_API_KEY);
  const database = process.env.APPWRITE_DATABASE_ID || "weshbien2_main";
  const report = { mode: "READ_ONLY_PREFLIGHT", generatedAt: new Date().toISOString(), writesPerformed: 0, source: { tables: {}, storage: {} }, target: { tables: {}, storage: {} }, differences: [] };

  for (const table of SOURCE_TABLES) {
    try { report.source.tables[table] = await supabaseCount(supabaseUrl, supabaseKey, table); }
    catch (error) { report.source.tables[table] = { error: error.message }; report.differences.push({ kind: "source_table_unavailable", table }); }
  }
  const targetTables = await appwriteList(appwriteEndpoint, appwriteProject, appwriteKey, "tablesdb/" + encodeURIComponent(database) + "/tables?queries[]=" + encodeURIComponent(JSON.stringify({ method: "limit", values: [100] })));
  const targetNames = new Set((targetTables.tables || []).map((item) => item.$id));
  for (const table of SOURCE_TABLES) {
    if (!targetNames.has(table)) {
      report.differences.push({ kind: "target_table_missing", table });
      continue;
    }
    try {
      report.target.tables[table] = await appwriteTableCount(appwriteEndpoint, appwriteProject, appwriteKey, database, table);
      const sourceCount = report.source.tables[table];
      if (typeof sourceCount === "number" && sourceCount !== report.target.tables[table]) {
        report.differences.push({ kind: "row_count_mismatch", table, source: sourceCount, target: report.target.tables[table] });
      }
    } catch (error) {
      report.target.tables[table] = { error: error.message };
      report.differences.push({ kind: "target_table_unavailable", table });
    }
  }
  report.target.tablesNotInSource = [...targetNames].filter((name) => !SOURCE_TABLES.includes(name)).sort();

  for (const bucket of SOURCE_BUCKETS) {
    try { report.source.storage[bucket] = await countSupabaseStorage(supabaseUrl, supabaseKey, bucket); }
    catch (error) { report.source.storage[bucket] = { error: error.message }; report.differences.push({ kind: "source_bucket_unavailable", bucket }); }
  }
  const targetBuckets = await appwriteList(appwriteEndpoint, appwriteProject, appwriteKey, "storage/buckets");
  const targetBucketNames = new Set((targetBuckets.buckets || []).map((item) => item.$id));
  for (const bucket of SOURCE_BUCKETS) {
    if (!targetBucketNames.has(bucket)) {
      report.differences.push({ kind: "target_bucket_missing", bucket });
      continue;
    }
    const files = await appwriteList(appwriteEndpoint, appwriteProject, appwriteKey, "storage/buckets/" + encodeURIComponent(bucket) + "/files?queries[]=" + encodeURIComponent(JSON.stringify({ method: "limit", values: [1] })));
    report.target.storage[bucket] = Number(files.total ?? 0);
    if (typeof report.source.storage[bucket] === "number" && report.source.storage[bucket] !== report.target.storage[bucket]) {
      report.differences.push({ kind: "file_count_mismatch", bucket, source: report.source.storage[bucket], target: report.target.storage[bucket] });
    }
  }
  report.target.bucketsNotInSource = [...targetBucketNames].filter((name) => !SOURCE_BUCKETS.includes(name)).sort();
  report.summary = { sourceTableCount: SOURCE_TABLES.length, targetTableCount: targetNames.size, differenceCount: report.differences.length, readyForTransfer: report.differences.length === 0 };
  process.stdout.write(JSON.stringify(report, null, 2) + "\n");
  if (report.differences.length) process.exitCode = 2;
}
main().catch((error) => {
  process.stderr.write("Migration preflight stopped safely: " + error.message + "\n");
  process.exitCode = 1;
});
