const test = require('node:test')
const assert = require('node:assert/strict')
const { ensureAppwriteAccount } = require('./appwriteAccountSync.cjs')

function response(status, body = {}) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => body,
  }
}

const options = {
  endpoint: 'https://fra.cloud.appwrite.io/v1',
  projectId: 'project-test',
  apiKey: 'key-test',
  userId: '123e4567-e89b-12d3-a456-426614174000',
  email: 'member@example.com',
  password: 'current-password',
  name: 'Member',
}

test('creates a missing Appwrite user with the existing Supabase ID and password', async () => {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    if (init.method === 'GET') return response(404)
    return response(201, { '$id': options.userId })
  }

  const result = await ensureAppwriteAccount({ ...options, fetchImpl })

  assert.deepEqual(result, { action: 'created' })
  assert.equal(calls.length, 2)
  assert.equal(calls[1].url, 'https://fra.cloud.appwrite.io/v1/users')
  assert.deepEqual(JSON.parse(calls[1].init.body), {
    userId: options.userId,
    email: options.email,
    password: options.password,
    name: options.name,
    emailVerification: true,
  })
  assert.equal(calls[1].init.headers['X-Appwrite-Key'], options.apiKey)
})

test('updates the Appwrite password when the same member logs in again', async () => {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    if (init.method === 'GET') {
      return response(200, { '$id': options.userId, email: options.email })
    }
    return response(200, { '$id': options.userId })
  }

  const result = await ensureAppwriteAccount({ ...options, fetchImpl })

  assert.deepEqual(result, { action: 'updated' })
  assert.equal(calls[1].url, `https://fra.cloud.appwrite.io/v1/users/${options.userId}/password`)
  assert.equal(calls[1].init.method, 'PUT')
  assert.deepEqual(JSON.parse(calls[1].init.body), { password: options.password })
})

test('does not overwrite an Appwrite account whose email does not match the Supabase identity', async () => {
  let writes = 0
  const fetchImpl = async (_url, init) => {
    if (init.method !== 'GET') writes += 1
    return response(200, { '$id': options.userId, email: 'someone-else@example.com' })
  }

  await assert.rejects(
    ensureAppwriteAccount({ ...options, fetchImpl }),
    /APPWRITE_IDENTITY_CONFLICT/,
  )
  assert.equal(writes, 0)
})
