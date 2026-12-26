import { BadRequestException, Injectable, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { normalizePhoneNumber, prisma } from '@ace/database';
import { AceLogger } from '../config/logger';
import { outgoingCalls } from '../telephony/outgoing-calls';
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

@Injectable()
export class OutreachDispatcherService implements OnModuleInit, OnModuleDestroy {
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private static readonly POLL_MS = 60_000;

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test') return;
    this.pollTimer = setInterval(() => {
      void this.sweep().catch((err) => log.error('Outreach sweep failed', err));
    }, OutreachDispatcherService.POLL_MS);
    this.pollTimer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.pollTimer) clearInterval(this.pollTimer);
    this.pollTimer = null;
  }

  /**
   * Periodic sweep: settle unanswered/failed calls from CallLog, then—if
   * OUTREACH_AUTO_DIAL=1—dial the next random eligible citizen for active campaigns.
   */
  async sweep(now: Date = new Date()): Promise<{ settled: number; dialled: number; skippedDnd: number; held: number }> {
    const settled = await this.settleFromCallLogs();
    if (!outreachAutoDialEnabled()) {
      return { settled, dialled: 0, skippedDnd: 0, held: 0 };
    }
    if (!outgoingCalls.enabled() || !outgoingCalls.ready() || outgoingCalls.busy()) {
      return { settled, dialled: 0, skippedDnd: 0, held: 0 };
    }

    const active = await prisma.outreachCampaign.findMany({
      where: { status: 'ACTIVE' },
      orderBy: { createdAt: 'asc' },
    });

    let dialled = 0;
    let skippedDnd = 0;
    let held = 0;

    for (const campaign of active) {
      if (outgoingCalls.busy()) break;

      const quiet = checkQuietHours(now, {
        startHour: campaign.quietHoursStart,
        endHour: campaign.quietHoursEnd,
        allowedDays: campaign.allowedDays,
      });
      if (!quiet.allowed) {
        held++;
        continue;
      }

      const recentCount = await prisma.outreachRecipient.count({
        where: {
          campaignId: campaign.id,
          lastCalledAt: { gte: new Date(now.getTime() - 60 * 60_000) },
        },
      });
      const rate = checkHourlyRateLimit(recentCount, campaign.maxCallsPerHour);
      if (!rate.allowed) {
        held++;
        continue;
      }

      const res = await this.dialNext(campaign.organizationId, campaign.id, { now });
      if (res.status === 'dialled') dialled++;
      else if (res.status === 'dnd_skipped') skippedDnd++;
      else if (res.status === 'held') held++;
    }

    return { settled, dialled, skippedDnd, held };
  }

  /**
   * Settle DIALLING recipients whose outgoing call ended without answering (NO_ANSWER / BUSY / FAILED).
   */
  async settleFromCallLogs(): Promise<number> {
    const dialling = await prisma.outreachRecipient.findMany({
      where: { status: 'DIALLING', lastCallSid: { not: null } },
      take: 100,
    });
    let settled = 0;
    for (const rec of dialling) {
      if (!rec.lastCallSid || outgoingCalls.holds(rec.lastCallSid)) continue;
      const callLog = await prisma.callLog.findFirst({
        where: { callSid: rec.lastCallSid },
        select: { status: true, endedAt: true },
      });
      if (!callLog?.endedAt) continue;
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

    // Pick next random PENDING recipient (or retryable NO_ANSWER/BUSY below maxAttempts).
    const candidates = await prisma.outreachRecipient.findMany({
      where: {
        campaignId: campaign.id,
        organizationId,
        optedOut: false,
        status: { in: ['PENDING', 'NO_ANSWER', 'BUSY'] },
        attempts: { lt: campaign.maxAttempts },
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

    const dncRows = await prisma.doNotCallEntry.findMany({
      where: { organizationId },
      select: { phoneNumber: true },
    });
    const dncSet = new Set(dncRows.map((r) => r.phoneNumber));

    let imported = 0;
    let skippedInvalid = 0;
    let skippedDnd = 0;
    let duplicates = 0;
    const seen = new Set<string>();

    for (const item of items) {
      const normalized = normalizePhoneNumber(String(item.phoneNumber ?? '').trim());
      if (!/^\+[0-9]{10,15}$/.test(normalized)) {
        skippedInvalid++;
        continue;
      }
      if (seen.has(normalized)) {
        duplicates++;
        continue;
      }
      seen.add(normalized);

      const isBlocked = dncSet.has(normalized);
      try {
        await prisma.outreachRecipient.create({
          data: {
            campaignId,
            organizationId,
            phoneNumber: normalized,
            fullName: item.fullName?.trim() || null,
            state: item.state?.trim() || null,
            lga: item.lga?.trim() || null,
            preferredLanguage: item.preferredLanguage?.trim() || null,
            status: isBlocked ? 'DND_SKIPPED' : 'PENDING',
            optedOut: isBlocked,
            randomSeed: Math.random(),
            notes: isBlocked ? 'Skipped on import: already on DNC list' : null,
          },
        });
        if (isBlocked) skippedDnd++;
        else imported++;
      } catch (err: any) {
        if (err?.code === 'P2002') duplicates++;
        else throw err;
      }
    }

    return { imported, skippedInvalid, skippedDnd, duplicates };
  }
}
