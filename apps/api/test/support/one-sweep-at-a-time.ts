/**
 * The callback sweep covers every agency in the database, and Jest runs spec
 * files side by side on one database: two files sweeping at once ring each
 * other's bookings, and which test fails depends on timing. Files that sweep
 * call this at the top, and take turns.
 */
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { createHash } from 'crypto';

const LOCK = path.join(os.tmpdir(), `callback-sweep-${createHash('sha1').update(process.env.DATABASE_URL ?? '').digest('hex').slice(0, 12)}.lock`);

/** Held by a process that is gone (a test run that was stopped). */
function abandoned(): boolean {
  try {
    process.kill(Number(fs.readFileSync(LOCK, 'utf8')), 0);
    return false;
  } catch (err: any) {
    return err?.code === 'ESRCH';
  }
}

export function oneSweepAtATime(): void {
  let held = false;
  beforeAll(async () => {
    const until = Date.now() + 170_000;
    while (!held) {
      try {
        fs.writeFileSync(LOCK, String(process.pid), { flag: 'wx' });
        held = true;
      } catch (err: any) {
        if (err?.code !== 'EEXIST') throw err;
        if (abandoned()) fs.rmSync(LOCK, { force: true });
        else if (Date.now() > until) throw new Error('another spec file has held the callback sweep for almost three minutes');
        else await new Promise((r) => setTimeout(r, 100));
      }
    }
  }, 180_000);
  afterAll(() => {
    if (held) fs.rmSync(LOCK, { force: true });
  });
}
