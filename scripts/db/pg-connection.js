'use strict';

const INVALID_URL =
  'The database URL is not a valid postgres:// URL (value not shown). Percent-encode special characters in the password.';

/**
 * Takes the password out of a postgres URL. The password goes to libpq by
 * PGPASSWORD, never by argv, because Node and libpq errors repeat argv.
 *
 * @param {string} raw
 * @returns {{ url: string, env: { PGPASSWORD?: string } }}
 */
function splitPostgresUrl(raw) {
  let url;
  let password;
  try {
    url = new URL(raw);
    password = url.searchParams.get('password') ?? decodeURIComponent(url.password);
  } catch {
    // No cause: Node's URL errors carry the full input.
    throw new Error(INVALID_URL);
  }

  url.password = '';
  // `supa` is a Supabase pooler hint that libpq rejects.
  for (const key of ['password', 'supa']) {
    if (url.searchParams.has(key)) url.searchParams.delete(key);
  }

  // An unencoded / ? or # moves part of the password past the host.
  const afterHost = `${url.pathname}${url.search}${url.hash}`;
  if (!/^postgres(ql)?:$/.test(url.protocol) || afterHost.includes('@')) throw new Error(INVALID_URL);

  return { url: url.toString(), env: password ? { PGPASSWORD: password } : {} };
}

module.exports = { splitPostgresUrl };
