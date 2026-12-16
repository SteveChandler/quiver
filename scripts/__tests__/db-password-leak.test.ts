/** @jest-environment node */
import { spawnSync } from 'child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';

// Fake values only. ".invalid" never resolves, and no real client is started.
const PASSWORD = 'fake-pw-9f3a';
const ENCODED = 'fake-pw%409f3a';
const REMOTE_URL = `postgres://tester:${PASSWORD}@db.example.invalid:5432/postgres?sslmode=require&supa=x`;
const ROOT = join(__dirname, '../..');

describe('scripts/db never exposes the database password', () => {
  let dir: string;
  let fakeClient: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'db-leak-'));
    // Fails like a DNS error, and reports exactly what it received.
    fakeClient = join(dir, 'psql');
    writeFileSync(
      fakeClient,
      '#!/bin/sh\necho "$*" >> "$TMPDIR/argv"\necho "argv: $*" >&2\n[ -n "$PGPASSWORD" ] && echo "env-password-received" >&2\necho "could not translate host name" >&2\nexit 1\n',
    );
    chmodSync(fakeClient, 0o755);
  });

  const argv = () => (existsSync(join(dir, 'argv')) ? readFileSync(join(dir, 'argv'), 'utf8') : '');

  beforeEach(() => rmSync(join(dir, 'argv'), { force: true }));

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  function run(command: string, args: string[], env: Record<string, string>): { status: number | null; output: string } {
    const result = spawnSync(command, args, {
      cwd: ROOT,
      encoding: 'utf8',
      env: { PATH: `${dir}:${process.env.PATH}`, HOME: process.env.HOME ?? '', TMPDIR: dir, ...env } as NodeJS.ProcessEnv,
    });
    return { status: result.status, output: `${result.stdout}${result.stderr}` };
  }

  const graphify = (env: Record<string, string>) =>
    run(process.execPath, ['--import', 'tsx', 'scripts/db/graphify-schema.ts'], env);

  it('graphify-schema passes the password to pg_dump by env and keeps it out of a failure', () => {
    const { status, output } = graphify({ POSTGRES_URL_NON_POOLING: REMOTE_URL, PG_DUMP: fakeClient });

    expect(status).not.toBe(0);
    expect(output).toContain('could not translate host name');
    expect(output).toContain('env-password-received');
    expect(output).not.toContain(PASSWORD);
    expect(output).not.toContain('tester@db.example.invalid');
    expect(argv()).toContain('tester@db.example.invalid');
    expect(argv()).not.toContain(PASSWORD);
  });

  it('graphify-schema keeps the password out when pg_dump cannot start', () => {
    const { status, output } = graphify({
      POSTGRES_URL_NON_POOLING: REMOTE_URL,
      PG_DUMP: join(dir, 'no-such-pg_dump'),
    });

    expect(status).not.toBe(0);
    expect(output).toContain('ENOENT');
    expect(output).not.toContain(PASSWORD);
    expect(output).not.toContain('db.example.invalid');
  });

  it.each([
    ['an unparsable URL', `postgres://tester:${PASSWORD}@db.example.invalid:notaport/postgres`],
    ['an unencoded slash in the password', `postgres://tester:12/${PASSWORD}@db.example.invalid/postgres`],
    ['a conninfo string', `host=db.example.invalid password=${PASSWORD}`],
  ])('graphify-schema refuses %s without printing it', (_name, url) => {
    const { status, output } = graphify({ POSTGRES_URL_NON_POOLING: url, PG_DUMP: fakeClient });

    expect(status).not.toBe(0);
    expect(output).not.toContain(PASSWORD);
    expect(argv()).toBe('');
  });

  it.each([
    ['userinfo', `postgres://tester:${ENCODED}@db.example.invalid/postgres`],
    ['a query parameter', `postgres://tester@db.example.invalid/postgres?password=${ENCODED}`],
  ])('rollback validation keeps a password from %s out of argv', (_name, url) => {
    const { status, output } = run(process.execPath, ['scripts/db/rollback-validate-advisor-cleanup.mjs'], {
      POSTGRES_URL_NON_POOLING: url,
      PSQL_BIN: fakeClient,
    });

    expect(status).not.toBe(0);
    expect(output).toContain('env-password-received');
    expect(argv()).not.toContain(ENCODED);
    expect(argv()).not.toContain('fake-pw@9f3a');
    expect(output).not.toContain(ENCODED);
  });

  it.each([[REMOTE_URL], [`--database-url=${REMOTE_URL}`]])(
    'rollback validation does not echo the stray argument %#',
    (arg) => {
      const { status, output } = run(process.execPath, ['scripts/db/rollback-validate-advisor-cleanup.mjs', arg], {});

      expect(status).not.toBe(0);
      expect(output).toContain('Unknown argument');
      expect(output).not.toContain(PASSWORD);
    },
  );

  it.each(['run-android-tester-roster-smoke.sh', 'run-community-legacy-policy-restoration-smoke.sh'])(
    '%s keeps the password out of psql argv',
    (script) => {
      const { status, output } = run('bash', [`scripts/db/${script}`, `postgresql://tester:${PASSWORD}@127.0.0.1:1/postgres`], {});

      expect(status).not.toBe(0);
      expect(output).toContain('env-password-received');
      expect(argv()).toContain('tester@127.0.0.1');
      expect(argv()).not.toContain(PASSWORD);
    },
  );

  it('the smoke scripts decode a percent-encoded local password', () => {
    const { output } = run(
      'bash',
      ['-c', 'source_url="$1"; source scripts/db/pg-password-env.sh; echo "$PGPASSWORD|$source_url"', 'bash', `postgresql://tester:${ENCODED}@127.0.0.1:1/postgres`],
      {},
    );

    expect(output).toBe('fake-pw@9f3a|postgresql://tester@127.0.0.1:1/postgres\n');
  });
});
