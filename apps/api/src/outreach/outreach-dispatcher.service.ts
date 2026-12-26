import { BadRequestException, Injectable, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { normalizePhoneNumber, prisma } from '@ace/database';
import { AceLogger } from '../config/logger';
import { maxAtOnce, outgoingCalls } from '../telephony/outgoing-calls';
import { outboundLineFor } from '../telephony/outbound-line';
import { checkHourlyRateLimit, checkQuietHours, DEFAULT_TIMEZONE } from './outreach-compliance';
import {
  buildOutreachOpening,
  buildOutreachSystemPrompt,
  OUTREACH_LANGUAGE_QUESTION,
  type OutreachScriptConfig,
} from './outreach-script';

const log = new AceLogger('OutreachDispatcherService');

export function outreachAutoDialEnabled(): boolean {
  return process.env.OUTREACH_AUTO_DIAL === '1';
}

/** How often the dispatcher tops up the call queue (default 5 s; it was once a minute: ~60 calls an hour at most). */
function pollMs(): number {
  const n = Number(process.env.OUTREACH_POLL_MS ?? 5000);
  return Number.isFinite(n) ? Math.max(2000, Math.min(60_000, n)) : 5000;
}

/** A citizen not answered or engaged is tried again only after this long (default 120 minutes). */
export function retryAfterMs(): number {
  const n = Number(process.env.OUTREACH_RETRY_AFTER_MINUTES ?? 120);
  return (Number.isFinite(n) ? Math.max(10, Math.min(7 * 24 * 60, n)) : 120) * 60_000;
}

/**
 * Campaign calls kept waiting for the bridge to collect. The bridge takes one every 2 s when a line
 * is free; a short queue keeps the lines busy without calls waiting long enough to expire.
 */
function queueDepth(): number {
  return Math.max(1, Math.min(10, Math.ceil(maxAtOnce() / 3)));
}

/** A DIALLING row this old with no answer recorded was lost (an API restart forgets calls in memory). */
const STALE_DIALLING_MS = 15 * 60_000;
/** Rows accepted per import request; the page sends a large file in parts. */
export const IMPORT_BATCH_LIMIT = 5000;

/**
 * A number from an imported list as the Nigerian number to ring (+234 and ten digits), or null.
 * Excel drops the leading 0 of a number column (8031234567): without the repair it became
 * +8031234567, a number abroad. Anything that is not a Nigerian number is refused, never rung.
 */
export function campaignNumber(raw: string): string | null {
  let value = raw.trim();
  const digits = value.replace(/[\s\-().]/g, '');
  if (/^[789][01][0-9]{8}$/.test(digits)) value = `0${digits}`;
  const normalized = normalizePhoneNumber(value);
  return /^\+234[0-9]{10}$/.test(normalized) ? normalized : null;
}

@Injectable()
export class OutreachDispatcherService implements OnModuleInit, OnModuleDestroy {
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private sweeping = false;

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.pollTimer = setInterval(() => {
      if (this.sweeping) return;
      this.sweeping = true;
      void this.sweep()
        .catch((err) => log.error('Outreach sweep failed', err))
        .finally(() => {
          this.sweeping = false;
        });
    }, pollMs());
    this.pollTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  /**
   * Periodic sweep: settle finished calls from CallLog, then—if OUTREACH_AUTO_DIAL=1—keep
   * the queue topped up with random eligible citizens from active campaigns, taking turns
   * between campaigns, so that up to OUTGOING_MAX_AT_ONCE lines stay busy.
   */
  async sweep(now: Date = new Date()): Promise<{ settled: number; dialled: number; skippedDnd: number; held: number }> {
    const settled = await this.settleFromCallLogs(now);
    if (!outreachAutoDialEnabled()) {
      return { settled, dialled: 0, skippedDnd: 0, held: 0 };
    }
    if (!outgoingCalls.enabled() || !outgoingCalls.ready()) {
      return { settled, dialled: 0, skippedDnd: 0, held: 0 };
    }

    const active = await prisma.outreachCampaign.findMany({
      where: { status: 'ACTIVE' },
      orderBy: { createdAt: 'asc' },
    });

    let dialled = 0;
    let skippedDnd = 0;
    let held = 0;
    const finished = new Set<string>();

    // Top up until the queue is full or no campaign can give another call.
    while (outgoingCalls.waitingOutreach() < queueDepth() && outgoingCalls.activeOutreach() + outgoingCalls.waitingOutreach() < maxAtOnce()) {
      let progressed = false;
      for (const campaign of active) {
        if (finished.has(campaign.id)) continue;
        if (outgoingCalls.waitingOutreach() >= queueDepth()) break;
        const res = await this.dialNext(campaign.organizationId, campaign.id, { now });
        if (res.status === 'dialled') {
          dialled++;
          progressed = true;
        } else {
          finished.add(campaign.id);
          if (res.status === 'dnd_skipped') skippedDnd++;
          else if (res.status === 'held') held++;
        }
      }
      if (!progressed) break;
    }

    return { settled, dialled, skippedDnd, held };
  }

  /**
   * Settle DIALLING recipients whose outgoing call has ended (COMPLETED / NO_ANSWER / BUSY / FAILED),
   * and release rows whose call was lost so they never block the queue.
   */
  async settleFromCallLogs(now: Date = new Date()): Promise<number> {
    const dialling = await prisma.outreachRecipient.findMany({
      where: { status: 'DIALLING', lastCallSid: { not: null } },
      orderBy: { lastCalledAt: 'asc' },
      take: 200,
    });
    let settled = 0;
    for (const rec of dialling) {
      if (!rec.lastCallSid || outgoingCalls.holds(rec.lastCallSid)) continue;
      const callLog = await prisma.callLog.findFirst({
        where: { callSid: rec.lastCallSid },
        select: { status: true, endedAt: true },
      });
      if (!callLog?.endedAt) {
        const lostFor = now.getTime() - (rec.lastCalledAt?.getTime() ?? 0);
        if (lostFor > STALE_DIALLING_MS) {
          await prisma.outreachRecipient.update({
            where: { id: rec.id },
            data: { status: 'FAILED', notes: 'Call lost (the app restarted during the call); not retried automatically.' },
          });
          settled++;
        }
        continue;
      }
      const nextStatus =
        callLog.status === 'BUSY'
          ? 'BUSY'
          : callLog.status === 'NO_ANSWER'
            ? 'NO_ANSWER'
            : callLog.status === 'COMPLETED'
              ? 'COMPLETED'
              : 'FAILED';
      await prisma.outreachRecipient.update({
        where: { id: rec.id },
        data: { status: nextStatus },
      });
      settled++;
    }
    return settled;
  }

  /**
   * Place the next single random eligible outreach call for a campaign through
   * the organization's Alphatech line (`outgoingCalls`).
   */
  async dialNext(
    organizationId: string,
    campaignId: string,
    opts?: { now?: Date; ignoreQuietHours?: boolean },
  ): Promise<{ status: 'dialled' | 'empty' | 'dnd_skipped' | 'held'; callId?: string; recipientId?: string; phoneNumber?: string; reason?: string }> {
    const now = opts?.now ?? new Date();
    const campaign = await prisma.outreachCampaign.findFirst({
      where: { id: campaignId, organizationId },
    });
    if (!campaign) throw new NotFoundException('Outreach campaign not found.');

    if (!opts?.ignoreQuietHours) {
      const quiet = checkQuietHours(now, {
        startHour: campaign.quietHoursStart,
        endHour: campaign.quietHoursEnd,
        allowedDays: campaign.allowedDays,
      });
      if (!quiet.allowed) {
        return { status: 'held', reason: quiet.reason };
      }
    }

    const recentCount = await prisma.outreachRecipient.count({
      where: {
        campaignId: campaign.id,
        lastCalledAt: { gte: new Date(now.getTime() - 60 * 60_000) },
      },
    });
    const rate = checkHourlyRateLimit(recentCount, campaign.maxCallsPerHour);
    if (!rate.allowed) {
      return { status: 'held', reason: `Hourly rate limit reached (${campaign.maxCallsPerHour} calls/hour).` };
    }

    // Pick next random PENDING recipient, or a retryable NO_ANSWER/BUSY one below maxAttempts
    // whose last try was long enough ago (never rung again a minute after not answering).
    const retryBefore = new Date(now.getTime() - retryAfterMs());
    const candidates = await prisma.outreachRecipient.findMany({
      where: {
        campaignId: campaign.id,
        organizationId,
        optedOut: false,
        attempts: { lt: campaign.maxAttempts },
        OR: [
          { status: 'PENDING' },
          { status: { in: ['NO_ANSWER', 'BUSY'] }, lastCalledAt: { lt: retryBefore } },
        ],
      },
      orderBy: campaign.shuffleOrder ? { randomSeed: 'asc' } : { createdAt: 'asc' },
      take: 10,
    });

    if (!candidates.length) {
      return { status: 'empty', reason: 'No eligible recipients remaining in this campaign.' };
    }

    for (const recipient of candidates) {
      const normalized = normalizePhoneNumber(recipient.phoneNumber);
      // Hard DNC / NCC DND check immediately before every dial.
      const blocked = await prisma.doNotCallEntry.findUnique({
        where: { organizationId_phoneNumber: { organizationId, phoneNumber: normalized } },
      });
      if (blocked) {
        await prisma.outreachRecipient.update({
          where: { id: recipient.id },
          data: { status: 'DND_SKIPPED', optedOut: true, notes: `Skipped: on DNC list (${blocked.source})` },
        });
        continue;
      }

      // Built before the claim: with no campaign named this throws, and nothing is claimed or dialled.
      const scriptConfig = (campaign.scriptConfig ?? {}) as OutreachScriptConfig;
      const { opening, firstMessage } = buildOutreachOpening(scriptConfig, now, DEFAULT_TIMEZONE);
      const systemPrompt = buildOutreachSystemPrompt(scriptConfig, now, DEFAULT_TIMEZONE);

      // No number of our own to show: nothing is claimed or dialled. It once fell back to another service's number.
      const line = await outboundLineFor(organizationId).catch(() => null);
      const fromNumber = line?.phoneNumber || process.env.ALPHATECH_CALLER_ID?.trim();
      if (!fromNumber) return { status: 'held', reason: 'No caller number is set for this organization, so no call can be placed.' };

      // Atomic claim so two sweeps never dial the same citizen concurrently.
      const claimed = await prisma.outreachRecipient.updateMany({
        where: { id: recipient.id, status: recipient.status },
        data: { status: 'DIALLING', attempts: { increment: 1 }, lastCalledAt: now },
      });
      if (claimed.count !== 1) continue;

      try {
        const { callId } = outgoingCalls.request({
          organizationId,
          to: normalized,
          from: fromNumber,
          outreach: {
            campaignId: campaign.id,
            recipientId: recipient.id,
            systemPrompt,
            opening,
            languageQuestion: OUTREACH_LANGUAGE_QUESTION,
            firstMessage,
          },
        });

        await prisma.outreachRecipient.update({
          where: { id: recipient.id },
          data: { lastCallSid: callId },
        });

        await prisma.callLog
          .create({
            data: {
              organizationId,
              callSid: callId,
              direction: 'OUTBOUND',
              fromNumber,
              toNumber: normalized,
              status: 'RINGING',
              startedAt: now,
            },
          })
          .catch(() => undefined);

        log.info('outreach_call_queued', { campaignId: campaign.id, recipientId: recipient.id, callId });
        return { status: 'dialled', callId, recipientId: recipient.id, phoneNumber: normalized };
      } catch (err: any) {
        // Release claim if bridge is down or number rejected.
        await prisma.outreachRecipient.update({
          where: { id: recipient.id },
          data: { status: 'PENDING', attempts: { decrement: 1 }, notes: String(err?.message ?? err).slice(0, 200) },
        });
        throw err;
      }
    }

    return { status: 'dnd_skipped', reason: 'All scanned candidates were on the Do-Not-Call (DNC) list.' };
  }

  /**
   * Bulk import citizen phone numbers into a campaign, normalizing Nigerian numbers,
   * assigning random seeds for shuffled dialing, and filtering out DNC entries.
   */
  async importRecipients(
    organizationId: string,
    campaignId: string,
    items: Array<{ phoneNumber: string; fullName?: string; state?: string; lga?: string; preferredLanguage?: string }>,
  ): Promise<{ imported: number; skippedInvalid: number; skippedDnd: number; duplicates: number }> {
    const campaign = await prisma.outreachCampaign.findFirst({
      where: { id: campaignId, organizationId },
    });
    if (!campaign) throw new NotFoundException('Outreach campaign not found.');
    if (!Array.isArray(items) || items.length === 0) {
      throw new BadRequestException('Provide at least one phone number to import.');
    }
    if (items.length > IMPORT_BATCH_LIMIT) {
      throw new BadRequestException(`Send at most ${IMPORT_BATCH_LIMIT} numbers per request; the Outreach page splits a large file for you.`);
    }

    let skippedInvalid = 0;
    let duplicates = 0;
    const seen = new Set<string>();
    const rows: Array<{
      phoneNumber: string;
      fullName: string | null;
      state: string | null;
      lga: string | null;
      preferredLanguage: string | null;
    }> = [];

    for (const item of items) {
      const normalized = campaignNumber(String(item?.phoneNumber ?? ''));
      if (!normalized) {
        skippedInvalid++;
        continue;
      }
      if (seen.has(normalized)) {
        duplicates++;
        continue;
      }
      seen.add(normalized);
      const text = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
      rows.push({
        phoneNumber: normalized,
        fullName: text(item.fullName, 120),
        state: text(item.state, 60),
        lga: text(item.lga, 80),
        preferredLanguage: text(item.preferredLanguage, 10),
      });
    }

    // Only this batch's numbers are looked up, not the whole Do-Not-Call table.
    const blocked = new Set(
      rows.length
        ? (
            await prisma.doNotCallEntry.findMany({
              where: { organizationId, phoneNumber: { in: rows.map((r) => r.phoneNumber) } },
              select: { phoneNumber: true },
            })
          ).map((r) => r.phoneNumber)
        : [],
    );

    let imported = 0;
    let skippedDnd = 0;
    for (let i = 0; i < rows.length; i += 1000) {
      const chunk = rows.slice(i, i + 1000);
      const result = await prisma.outreachRecipient.createMany({
        data: chunk.map((r) => {
          const isBlocked = blocked.has(r.phoneNumber);
          return {
            campaignId,
            organizationId,
            ...r,
            status: isBlocked ? ('DND_SKIPPED' as const) : ('PENDING' as const),
            optedOut: isBlocked,
            randomSeed: Math.random(),
            notes: isBlocked ? 'Skipped on import: already on DNC list' : null,
          };
        }),
        skipDuplicates: true,
      });
      const chunkBlocked = chunk.filter((r) => blocked.has(r.phoneNumber)).length;
      // Rows already in the campaign are skipped by the database; count them as duplicates.
      duplicates += chunk.length - result.count;
      const insertedBlocked = Math.min(chunkBlocked, result.count);
      skippedDnd += insertedBlocked;
      imported += result.count - insertedBlocked;
    }

    return { imported, skippedInvalid, skippedDnd, duplicates };
  }
}
