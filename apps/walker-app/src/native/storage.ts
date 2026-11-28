import * as SecureStore from 'expo-secure-store'
import * as SQLite from 'expo-sqlite'
import { emptyQueue, type Queue } from '@opc/core'
import type { Tokens, TokenStore } from '@/lib/api'
import type { QueueStore } from '@/lib/queue'

/** Tokens live in the phone's keychain or keystore, never in plain storage. */
const TOKENS = 'opc.walker.tokens'

export const secureTokenStore: TokenStore = {
  async get() {
    const raw = await SecureStore.getItemAsync(TOKENS)
    if (!raw) return null
    try {
      return JSON.parse(raw) as Tokens
    } catch {
      return null
    }
  },
  async set(t) {
    await SecureStore.setItemAsync(TOKENS, JSON.stringify(t), { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY })
  },
  async clear() {
    await SecureStore.deleteItemAsync(TOKENS)
  },
}

/**
 * The offline queue in SQLite, so steps survive the app being closed or the phone restarting mid-walk.
 * One row holds the whole queue: it is small (a walk is a few dozen items) and written atomically.
 */
let db: SQLite.SQLiteDatabase | null = null
async function open() {
  if (!db) {
    db = await SQLite.openDatabaseAsync('walker-queue.db')
    await db.execAsync(`create table if not exists queue (id integer primary key check (id = 1), body text not null)`)
  }
  return db
}

export const sqliteQueueStore: QueueStore = {
  async load() {
    const d = await open()
    const row = await d.getFirstAsync<{ body: string }>(`select body from queue where id = 1`)
    if (!row) return emptyQueue
    try {
      return JSON.parse(row.body) as Queue
    } catch {
      return emptyQueue
    }
  },
  async save(q) {
    const d = await open()
    await d.runAsync(`insert into queue (id, body) values (1, ?) on conflict (id) do update set body = excluded.body`, JSON.stringify(q))
  },
}

/** Small per-phone settings (not secrets): the active walk, the demo flag. */
export async function getSetting(k: string): Promise<string | null> {
  const d = await open()
  await d.execAsync(`create table if not exists settings (k text primary key, v text not null)`)
  return (await d.getFirstAsync<{ v: string }>(`select v from settings where k = ?`, k))?.v ?? null
}

export async function setSetting(k: string, v: string | null) {
  const d = await open()
  await d.execAsync(`create table if not exists settings (k text primary key, v text not null)`)
  if (v == null) await d.runAsync(`delete from settings where k = ?`, k)
  else await d.runAsync(`insert into settings (k, v) values (?, ?) on conflict (k) do update set v = excluded.v`, k, v)
}
