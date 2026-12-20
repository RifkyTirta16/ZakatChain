import assert from 'node:assert/strict';
import test from 'node:test';
import { PostgresDatabase, postgresStatement } from '../models/postgresAdapter.js';

test('PostgreSQL binds both SQLite argument forms without interpolating data', () => {
  const sql = "SELECT '?' AS literal, ? AS name, ? AS id /* ? */ -- ?";
  const values = ["Uji ' ? $1", 5];
  const expected = { text: "SELECT '?' AS literal, $1 AS name, $2 AS id /* ? */ -- ?", values };
  assert.deepEqual(postgresStatement(sql, values), expected);
  assert.deepEqual(postgresStatement(sql, [values]), expected);
  assert.equal(postgresStatement('SELECT $tag$?$tag$, "?", ?', [1]).text, 'SELECT $tag$?$tag$, "?", $1');
  assert.equal(postgresStatement('SELECT $1::int', [1]).text, 'SELECT $1::int');
  assert.throws(() => postgresStatement('SELECT ?, $1', [1]), /mix/);
  assert.throws(() => postgresStatement('SELECT ?, ?', [1]), /count/);
  assert.throws(() => postgresStatement('SELECT ?', [Number.MAX_SAFE_INTEGER + 1]), /safe/);
});

test('PostgreSQL only requests generated IDs on known inserts', () => {
  const insert = 'INSERT INTO transactions(amount) VALUES (?)';
  assert.equal(postgresStatement(insert + ';', [3], true).text, insert.replace('?', '$1') + '\nRETURNING id');
  assert.equal(postgresStatement(insert + ' RETURNING id', [3], true).text, insert.replace('?', '$1') + ' RETURNING id');
  assert.match(postgresStatement("INSERT INTO users(username) VALUES ('returning')", [], true).text, /RETURNING id$/);
  assert.doesNotMatch(postgresStatement('INSERT INTO local_profiles(user_id) VALUES (?)', [4], true).text, /RETURNING/);
});

test('PostgreSQL rejects missing credentials and cannot accept an SSL override', () => {
  const config = { host: 'db.invalid', port: 5432, database: 'test', user: 'test' };
  assert.throws(() => new PostgresDatabase(config), /hostname and password/);
  const unsafe = { ...config, ssl: false };
  assert.throws(() => new PostgresDatabase(unsafe), /Invalid PostgreSQL configuration/);
  assert.throws(() => new PostgresDatabase({ ...config, max: 0 }), /Invalid PostgreSQL configuration/);
});

test('PostgreSQL preserves API aliases and search behavior without changing literal text', () => {
  const sql = `SELECT ? AS pendingQueueCount, 'LIKE ? AS testName' AS label FROM users
    WHERE username LIKE ? AND role NOT LIKE 'ADMIN' /* AS testName */`;
  const result = postgresStatement(sql, [1, '%demo%']);
  assert.equal(result.text, `SELECT $1 AS "pendingQueueCount", 'LIKE ? AS testName' AS label FROM users
    WHERE username ILIKE $2 AND role NOT ILIKE 'ADMIN' /* AS testName */`);
  assert.deepEqual(result.values, [1, '%demo%']);
});
