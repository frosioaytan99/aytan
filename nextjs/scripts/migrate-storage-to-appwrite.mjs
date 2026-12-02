#!/usr/bin/env node
/**
 * One-time, resumable Supabase Storage -> Appwrite Storage migration.
 *
 * Dry run (default):
 *   node scripts/migrate-storage-to-appwrite.mjs
 *
 * Execute:
 *   node scripts/migrate-storage-to-appwrite.mjs --execute
 *
 * Optional: mirror the source community-photos bucket's public-read behavior:
 *   node scripts/migrate-storage-to-appwrite.mjs --execute --make-community-photos-public
 *
 * Required environment variables (never print or commit their values):
 *   NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY,
 *   APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, APPWRITE_API_KEY
 *
 * Originals are never deleted. The script is resumable and verifies each
 * uploaded object's byte count and SHA-256 by downloading it back from Appwrite.
 */

import { createHash } from 'node:crypto';
import path from 'node:path';

const EXPECTED_COUNTS = {
  'chat-attachments': 44,
  'community-photos': 5,
  'community-private': 75,
};
const MAX_FILE_SIZE = 26_214_400;
const ALLOWED_EXTENSIONS = [
  'jpg', 'jpeg', 'png', 'webp', 'gif', 'mp3', 'mp4',
  'aac', 'ogg', 'wav', 'webm', 'm4a', 'mov', '3gp',
];

const args = new Set(process.argv.slice(2));
const execute = args.has('--execute');
const makeCommunityPhotosPublic = args.has('--make-community-photos-public');

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error('Missing required environment variable: ' + name);
  return value;
}

const supabaseUrl = requiredEnv('NEXT_PUBLIC_SUPABASE_URL').replace(/\/+$/, '');
const supabaseKey = requiredEnv('SUPABASE_SERVICE_ROLE_KEY');
const appwriteEndpoint = requiredEnv('APPWRITE_ENDPOINT').replace(/\/+$/, '');
const appwriteProject = requiredEnv('APPWRITE_PROJECT_ID');
const appwriteKey = requiredEnv('APPWRITE_API_KEY');

function sha256(data) {
  return createHash('sha256').update(data).digest('hex');
}
function appwriteHeaders(extra = {}) {
  return {
    'X-Appwrite-Project': appwriteProject,
    'X-Appwrite-Key': appwriteKey,
    ...extra,
  };
}
async function checkedFetch(url, options = {}, label = 'request') {
  const response = await fetch(url, options);
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 1200);
    throw new Error(label + ' failed (' + response.status + '): ' + detail);
  }
  return response;
}
async function supabaseJson(url, options = {}) {
  const response = await checkedFetch(url, {
    ...options,
    headers: {
      apikey: supabaseKey,
      Authorization: 'Bearer ' + supabaseKey,
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  }, 'Supabase Storage');
  return response.json();
}
async function listSupabaseFolder(bucket, prefix = '') {
  const collected = [];
  let offset = 0;
  while (true) {
    const rows = await supabaseJson(
      supabaseUrl + '/storage/v1/object/list/' + encodeURIComponent(bucket),
      {
        method: 'POST',
        body: JSON.stringify({
          prefix,
          limit: 100,
          offset,
          sortBy: { column: 'name', order: 'asc' },
        }),
      },
    );
    if (!Array.isArray(rows)) throw new Error('Unexpected Supabase list response for ' + bucket);
    for (const row of rows) {
      if (!row?.name) continue;
      const relativePath = prefix ? prefix + '/' + row.name : row.name;
      if (row.id === null || (!row.metadata && !row.created_at && !row.updated_at)) {
        const nested = await listSupabaseFolder(bucket, relativePath);
        collected.push(...nested);
      } else {
        collected.push({
          bucket,
          path: relativePath,
          metadata: row.metadata || {},
          mimeType: row.metadata?.mimetype || row.metadata?.contentType || 'application/octet-stream',
          size: Number(row.metadata?.size ?? row.metadata?.contentLength ?? 0),
        });
      }
    }
    if (rows.length < 100) break;
    offset += rows.length;
  }
  return collected;
}
async function getAppwriteBuckets() {
  const response = await checkedFetch(appwriteEndpoint + '/storage/buckets?queries[]=' +
    encodeURIComponent(JSON.stringify({ method: 'limit', values: [100] })), {
    headers: appwriteHeaders(),
  }, 'Appwrite bucket listing');
  const data = await response.json();
  return new Map((data.buckets || []).map(bucket => [bucket.$id, bucket]));
}
async function ensureBucket(bucketId, existing) {
  if (existing.has(bucketId)) return;
  if (!execute) {
    console.log('[DRY RUN] Would create private Appwrite bucket: ' + bucketId);
    return;
  }
  const body = {
    bucketId,
    name: bucketId,
    permissions: [],
    fileSecurity: true,
    enabled: true,
    maximumFileSize: MAX_FILE_SIZE,
    allowedFileExtensions: ALLOWED_EXTENSIONS,
    encryption: true,
    antivirus: true,
  };
  const response = await checkedFetch(appwriteEndpoint + '/storage/buckets', {
    method: 'POST',
    headers: appwriteHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(body),
  }, 'Create Appwrite bucket ' + bucketId);
  const created = await response.json();
  existing.set(bucketId, created);
  console.log('[CREATED BUCKET] ' + bucketId + ' (private, file-level security enabled)');
}
function targetFileId(bucket, objectPath) {
  return sha256(bucket + '/' + objectPath).slice(0, 32);
}
async function getExistingFile(bucket, fileId) {
  const response = await fetch(
    appwriteEndpoint + '/storage/buckets/' + encodeURIComponent(bucket) +
      '/files/' + encodeURIComponent(fileId),
    { headers: appwriteHeaders() },
  );
  if (response.status === 404) return null;
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 1000);
    throw new Error('Appwrite file lookup failed (' + response.status + '): ' + detail);
  }
  return response.json();
}
async function downloadSupabaseObject(item) {
  const encodedPath = item.path.split('/').map(encodeURIComponent).join('/');
  const url = supabaseUrl + '/storage/v1/object/' +
    encodeURIComponent(item.bucket) + '/' + encodedPath;
  const response = await checkedFetch(url, {
    headers: { apikey: supabaseKey, Authorization: 'Bearer ' + supabaseKey },
  }, 'Download ' + item.bucket + '/' + item.path);
  return Buffer.from(await response.arrayBuffer());
}
async function uploadToAppwrite(item, bytes, fileId) {
  const form = new FormData();
  form.append('fileId', fileId);
  const permissions = item.bucket === 'community-photos' && makeCommunityPhotosPublic
    ? ['read("any")']
    : [];
  form.append('permissions', JSON.stringify(permissions));
  const filename = path.posix.basename(item.path) || 'unnamed-file';
  form.append('file', new Blob([bytes], { type: item.mimeType }), filename);
  return checkedFetch(
    appwriteEndpoint + '/storage/buckets/' + encodeURIComponent(item.bucket) + '/files',
    { method: 'POST', headers: appwriteHeaders(), body: form },
    'Upload ' + item.bucket + '/' + item.path,
  );
}
async function downloadAppwriteFile(bucket, fileId) {
  const response = await checkedFetch(
    appwriteEndpoint + '/storage/buckets/' + encodeURIComponent(bucket) +
      '/files/' + encodeURIComponent(fileId) + '/download',
    { headers: appwriteHeaders() },
    'Verify download ' + bucket + '/' + fileId,
  );
  return Buffer.from(await response.arrayBuffer());
}

async function main() {
  console.log(execute ? 'MODE: EXECUTE' : 'MODE: DRY RUN (no writes)');
  console.log('Source: Supabase Storage | Destination: Appwrite Storage');
  if (makeCommunityPhotosPublic) {
    console.log('NOTICE: community-photos files will receive public read permission.');
  } else {
    console.log('Privacy: all migrated files remain private in Appwrite.');
  }

  const inventory = [];
  for (const [bucket, expected] of Object.entries(EXPECTED_COUNTS)) {
    const objects = await listSupabaseFolder(bucket);
    console.log('[SOURCE] ' + bucket + ': ' + objects.length + ' files (expected ' + expected + ')');
    if (objects.length !== expected) {
      throw new Error('Count mismatch for ' + bucket + ': expected ' + expected +
        ', found ' + objects.length + '. No files have been uploaded. Check listing/pagination first.');
    }
    inventory.push(...objects);
  }
  if (inventory.length !== 124) {
    throw new Error('Safety check failed: expected 124 source objects, found ' + inventory.length);
  }
  for (const item of inventory) {
    if (item.size > MAX_FILE_SIZE) {
      throw new Error('File exceeds Appwrite bucket limit: ' + item.bucket + '/' + item.path +
        ' (' + item.size + ' bytes)');
    }
  }

  const buckets = await getAppwriteBuckets();
  for (const bucket of Object.keys(EXPECTED_COUNTS)) await ensureBucket(bucket, buckets);

  console.log('Inventory confirmed: 124 files. Starting ' + (execute ? 'transfer' : 'dry-run preview') + '.');
  let uploaded = 0;
  let skipped = 0;
  let verified = 0;
  const failures = [];

  for (const item of inventory) {
    const fileId = targetFileId(item.bucket, item.path);
    try {
      if (!execute) {
        console.log('[PLAN] ' + item.bucket + '/' + item.path + ' -> ' + fileId);
        continue;
      }

      const existing = await getExistingFile(item.bucket, fileId);
      let sourceBytes;
      let sourceHash;

      if (existing) {
        if (Number(existing.sizeOriginal) !== item.size) {
          throw new Error('Destination ID already exists but its size differs; refusing overwrite.');
        }
        sourceBytes = await downloadSupabaseObject(item);
        sourceHash = sha256(sourceBytes);
        const destinationBytes = await downloadAppwriteFile(item.bucket, fileId);
        if (sha256(destinationBytes) !== sourceHash) {
          throw new Error('Existing destination content hash differs; refusing overwrite.');
        }
        skipped++;
      } else {
        sourceBytes = await downloadSupabaseObject(item);
        if (item.size && sourceBytes.length !== item.size) {
          throw new Error('Downloaded size mismatch: expected ' + item.size + ', got ' + sourceBytes.length);
        }
        sourceHash = sha256(sourceBytes);
        await uploadToAppwrite(item, sourceBytes, fileId);
        uploaded++;
      }

      const metadata = await getExistingFile(item.bucket, fileId);
      if (!metadata || Number(metadata.sizeOriginal) !== sourceBytes.length) {
        throw new Error('Appwrite metadata verification failed.');
      }
      const destinationBytes = await downloadAppwriteFile(item.bucket, fileId);
      if (destinationBytes.length !== sourceBytes.length || sha256(destinationBytes) !== sourceHash) {
        throw new Error('SHA-256 verification failed after upload.');
      }
      verified++;
      console.log('[VERIFIED ' + verified + '/124] ' + item.bucket + '/' + item.path);
    } catch (error) {
      failures.push({ bucket: item.bucket, path: item.path, error: error.message });
      console.error('[FAILED] ' + item.bucket + '/' + item.path + ': ' + error.message);
    }
  }

  console.log('\\nRESULT');
  console.log(JSON.stringify({
    mode: execute ? 'execute' : 'dry-run',
    sourceFiles: inventory.length,
    uploaded,
    alreadyPresentAndVerified: skipped,
    verified,
    failed: failures.length,
    failures,
    originalsDeleted: 0,
    communityPhotosPublic: makeCommunityPhotosPublic,
  }, null, 2));

  if (!execute) {
    console.log('\\nNo files were changed. Re-run with --execute to perform the migration.');
  }
  if (failures.length) process.exitCode = 1;
  if (execute && verified === 124 && failures.length === 0) {
    console.log('\\nSUCCESS: all 124 files were downloaded back from Appwrite and SHA-256 verified.');
  }
}

main().catch(error => {
  console.error('\\nMIGRATION STOPPED: ' + error.message);
  process.exitCode = 1;
});
