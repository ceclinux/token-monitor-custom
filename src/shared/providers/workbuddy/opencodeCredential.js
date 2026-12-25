'use strict';

// OpenCode's WorkBuddy plugin keeps an unsealed OAuth login in opencode.db,
// while newer WorkBuddy desktop builds seal their own session file with a key
// Token Monitor does not hold. Read the OpenCode credential as a fallback so
// WorkBuddy credits stay visible when the desktop session is unreadable.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { resolveSqlite, openDb } = require('../../sqliteReadOnly');
const { cleanSecret } = require('../../limits/providerHelpers');

function resolveOpencodeDataDir(env = process.env) {
  if (env.XDG_DATA_HOME) return path.join(env.XDG_DATA_HOME, 'opencode');
  const home = env.HOME || env.USERPROFILE || os.homedir();
  return path.join(home, '.local', 'share', 'opencode');
}

function realmFor(domain, baseUrl) {
  const value = `${domain || ''} ${baseUrl || ''}`.toLowerCase();
  return value.includes('workbuddy.ai') || value.includes('codebuddy.ai') ? 'ai' : 'cn';
}

function readWorkbuddyOAuthFromOpencodeDb(env = process.env, deps = {}) {
  const override = String(env.OPENCODE_DB || '').trim();
  const sqliteMod = resolveSqlite(deps);
  if (!sqliteMod) return null;
  const dataDir = path.resolve(resolveOpencodeDataDir(env));
  const releasePath = path.join(dataDir, 'opencode.db');
  let db;
  try {
    let dbPath = override ? path.resolve(dataDir, override) : releasePath;
    if (!override && !fs.lstatSync(releasePath, { throwIfNoEntry: false })) {
      dbPath = path.join(dataDir, 'opencode-local.db');
    }
    if (!fs.existsSync(dbPath)) return null;
    db = openDb(dbPath, sqliteMod);
    const hasCredentialTable = Boolean(db.prepare(
      "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'credential'"
    ).get());
    if (!hasCredentialTable) return null;
    const row = db.prepare(
      "SELECT id, value FROM credential WHERE integration_id = 'workbuddy' AND active = 1 ORDER BY coalesce(time_updated, 0) DESC, id DESC LIMIT 1"
    ).get();
    if (typeof row?.value !== 'string') return null;
    let document;
    try { document = JSON.parse(row.value); } catch (_) { return null; }
    const accessToken = cleanSecret(document?.access ?? document?.accessToken ?? document?.access_token);
    if (!accessToken) return null;
    const expires = Number(document?.expires ?? document?.expiresAt) || 0;
    if (expires > 0 && expires <= Date.now()) return null;
    const metadata = document?.metadata && typeof document.metadata === 'object' ? document.metadata : {};
    const baseUrl = String(metadata.baseUrl || '').trim();
    let domain = '';
    try { domain = baseUrl ? new URL(baseUrl).hostname : ''; } catch (_) { domain = ''; }
    return {
      accessToken,
      userId: cleanSecret(metadata.userID || metadata.userId || metadata.uid),
      enterpriseId: cleanSecret(metadata.enterpriseId || metadata.tenantId),
      domain,
      realm: realmFor(domain, baseUrl),
      expiresAt: expires,
      credentialId: row.id
    };
  } catch (_) {
    return null;
  } finally {
    if (db) { try { db.close(); } catch (_) {} }
  }
}

module.exports = { readWorkbuddyOAuthFromOpencodeDb, resolveOpencodeDataDir };
