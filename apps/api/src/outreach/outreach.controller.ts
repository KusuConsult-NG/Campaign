import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import { normalizePhoneNumber, prisma } from '@ace/database';
import type { AuthUser } from '@ace/shared-types';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { maxAtOnce, outgoingCalls, reserveLines } from '../telephony/outgoing-calls';
import {
  checkQuietHours,
  DEFAULT_ALLOWED_DAYS,
  DEFAULT_QUIET_HOURS_END,
  DEFAULT_QUIET_HOURS_START,
  MAX_CALLS_PER_HOUR,
} from './outreach-compliance';
import { IMPORT_BATCH_LIMIT, outreachAutoDialEnabled, retryAfterMs, OutreachDispatcherService } from './outreach-dispatcher.service';
import { DEFAULT_OUTREACH_TALKING_POINTS, OUTREACH_LANGUAGE_QUESTION, sanitizeScriptConfig } from './outreach-script';

@Controller('api/outreach')
@UseGuards(JwtAuthGuard, RolesGuard)
export class OutreachController {
  constructor(private readonly dispatcher: OutreachDispatcherService) {}

  @Get('defaults')
  getDefaults() {
    const quiet = checkQuietHours();
    return {
      talkingPoints: DEFAULT_OUTREACH_TALKING_POINTS,
      languageQuestion: OUTREACH_LANGUAGE_QUESTION,
      languages: [
        { code: 'en', label: 'English' },
        { code: 'ha', label: 'Hausa' },
        { code: 'yo', label: 'Yoruba' },
        { code: 'ig', label: 'Igbo' },
        { code: 'pcm', label: 'Nigerian Pidgin' },
      ],
      compliance: {
        quietHoursStart: DEFAULT_QUIET_HOURS_START,
        quietHoursEnd: DEFAULT_QUIET_HOURS_END,
        allowedDays: DEFAULT_ALLOWED_DAYS,
        timezone: 'Africa/Lagos',
        currentlyWithinQuietHours: quiet.allowed,
        quietHoursReason: quiet.reason ?? null,
      },
      bridge: {
        pipelineEnabled: outgoingCalls.enabled(),
        bridgeReady: outgoingCalls.ready(),
        autoDialEnabled: outreachAutoDialEnabled(),
        maxAtOnce: maxAtOnce(),
        reserveLines: reserveLines(),
        activeCalls: outgoingCalls.activeOutreach(),
        waitingCalls: outgoingCalls.waitingOutreach(),
        importBatchLimit: IMPORT_BATCH_LIMIT,
        maxCallsPerHour: MAX_CALLS_PER_HOUR,
        retryAfterMinutes: Math.round(retryAfterMs() / 60_000),
      },
    };
  }

  @Get('campaigns')
  async listCampaigns(@Req() req: { user: AuthUser }) {
    const campaigns = await prisma.outreachCampaign.findMany({
      where: { organizationId: req.user.organizationId },
      orderBy: { createdAt: 'desc' },
      include: {
        _count: { select: { recipients: true } },
      },
    });

    const stats = await prisma.outreachRecipient.groupBy({
      by: ['campaignId', 'status'],
      where: { organizationId: req.user.organizationId },
      _count: { _all: true },
    });

    const byCampaign = new Map<string, Record<string, number>>();
    for (const row of stats) {
      const map = byCampaign.get(row.campaignId) ?? {};
      map[row.status] = row._count._all;
      byCampaign.set(row.campaignId, map);
    }

    return campaigns.map((c) => ({
      ...c,
      counts: byCampaign.get(c.id) ?? {},
    }));
  }

  @Post('campaigns')
  @Roles('OWNER', 'ADMIN', 'AGENT')
  async createCampaign(
    @Req() req: { user: AuthUser },
    @Body()
    body: {
      name: string;
      maxCallsPerHour?: number;
      maxAttempts?: number;
      quietHoursStart?: number;
      quietHoursEnd?: number;
      allowedDays?: number[];
      shuffleOrder?: boolean;
      scriptConfig?: Record<string, unknown>;
    },
  ) {
    const name = String(body?.name ?? '').trim();
    if (!name) throw new BadRequestException('Campaign name is required.');

    const quietHoursStart = Math.max(7, Math.min(20, Number(body.quietHoursStart ?? DEFAULT_QUIET_HOURS_START)));
    const quietHoursEnd = Math.max(quietHoursStart + 1, Math.min(21, Number(body.quietHoursEnd ?? DEFAULT_QUIET_HOURS_END)));

    return prisma.outreachCampaign.create({
      data: {
        organizationId: req.user.organizationId,
        name,
        status: 'DRAFT',
        maxCallsPerHour: Math.max(1, Math.min(MAX_CALLS_PER_HOUR, Number(body.maxCallsPerHour ?? 30))),
        maxAttempts: Math.max(1, Math.min(3, Number(body.maxAttempts ?? 2))),
        quietHoursStart,
        quietHoursEnd,
        allowedDays: Array.isArray(body.allowedDays) && body.allowedDays.length ? body.allowedDays : DEFAULT_ALLOWED_DAYS,
        shuffleOrder: body.shuffleOrder !== false,
        scriptConfig: sanitizeScriptConfig(
          body.scriptConfig ?? { agentName: 'Amina', talkingPoints: DEFAULT_OUTREACH_TALKING_POINTS },
        ) as any,
      },
    });
  }

  @Get('campaigns/:id')
  async getCampaign(@Req() req: { user: AuthUser }, @Param('id') id: string) {
    const campaign = await prisma.outreachCampaign.findFirst({
      where: { id, organizationId: req.user.organizationId },
    });
    if (!campaign) throw new NotFoundException('Outreach campaign not found.');
    return campaign;
  }

  @Patch('campaigns/:id')
  @Roles('OWNER', 'ADMIN', 'AGENT')
  async updateCampaign(
    @Req() req: { user: AuthUser },
    @Param('id') id: string,
    @Body()
    body: {
      name?: string;
      status?: 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED';
      maxCallsPerHour?: number;
      maxAttempts?: number;
      quietHoursStart?: number;
      quietHoursEnd?: number;
      allowedDays?: number[];
      shuffleOrder?: boolean;
      scriptConfig?: Record<string, unknown>;
    },
  ) {
    const existing = await prisma.outreachCampaign.findFirst({
      where: { id, organizationId: req.user.organizationId },
    });
    if (!existing) throw new NotFoundException('Outreach campaign not found.');

    const data: Record<string, unknown> = {};
    if (body.name !== undefined) data.name = String(body.name).trim();
    if (body.status !== undefined) data.status = body.status;
    if (body.maxCallsPerHour !== undefined) data.maxCallsPerHour = Math.max(1, Math.min(MAX_CALLS_PER_HOUR, Number(body.maxCallsPerHour)));
    if (body.maxAttempts !== undefined) data.maxAttempts = Math.max(1, Math.min(3, Number(body.maxAttempts)));
    if (body.quietHoursStart !== undefined) data.quietHoursStart = Math.max(7, Math.min(20, Number(body.quietHoursStart)));
    if (body.quietHoursEnd !== undefined) data.quietHoursEnd = Math.max(8, Math.min(21, Number(body.quietHoursEnd)));
    if (Array.isArray(body.allowedDays) && body.allowedDays.length) data.allowedDays = body.allowedDays;
    if (body.shuffleOrder !== undefined) data.shuffleOrder = Boolean(body.shuffleOrder);
    if (body.scriptConfig !== undefined) data.scriptConfig = sanitizeScriptConfig(body.scriptConfig);

    return prisma.outreachCampaign.update({
      where: { id: existing.id },
      data: data as any,
    });
  }

  @Get('campaigns/:id/recipients')
  async listRecipients(
    @Req() req: { user: AuthUser },
    @Param('id') id: string,
    @Query('status') status?: string,
    @Query('limit') limitRaw?: string,
  ) {
    const limit = Math.max(1, Math.min(500, Number(limitRaw ?? 100)));
    return prisma.outreachRecipient.findMany({
      where: {
        campaignId: id,
        organizationId: req.user.organizationId,
        ...(status ? { status: status as any } : {}),
      },
      orderBy: [{ lastCalledAt: 'desc' }, { randomSeed: 'asc' }],
      take: limit,
    });
  }

  @Post('campaigns/:id/recipients')
  @Roles('OWNER', 'ADMIN', 'AGENT')
  async importRecipients(
    @Req() req: { user: AuthUser },
    @Param('id') id: string,
    @Body()
    body: {
      recipients?: Array<{ phoneNumber: string; fullName?: string; state?: string; lga?: string; preferredLanguage?: string }>;
      rawText?: string;
    },
  ) {
    let items = Array.isArray(body?.recipients) ? body.recipients : [];
    if (!items.length && typeof body?.rawText === 'string') {
      items = body.rawText
        .split(/[\r\n,]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .map((phoneNumber) => ({ phoneNumber }));
    }
    return this.dispatcher.importRecipients(req.user.organizationId, id, items);
  }

  @Post('campaigns/:id/dial-next')
  @Roles('OWNER', 'ADMIN', 'AGENT')
  async dialNext(
    @Req() req: { user: AuthUser },
    @Param('id') id: string,
    @Body() body?: { ignoreQuietHours?: boolean },
  ) {
    return this.dispatcher.dialNext(req.user.organizationId, id, {
      ignoreQuietHours: body?.ignoreQuietHours === true,
    });
  }

  @Get('dnc')
  async listDnc(@Req() req: { user: AuthUser }) {
    return prisma.doNotCallEntry.findMany({
      where: { organizationId: req.user.organizationId },
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
  }

  @Post('dnc')
  @Roles('OWNER', 'ADMIN', 'AGENT')
  async addDnc(
    @Req() req: { user: AuthUser },
    @Body() body: { phoneNumber: string; source?: string; reason?: string },
  ) {
    const phone = normalizePhoneNumber(String(body?.phoneNumber ?? '').trim());
    if (!/^\+[0-9]{10,15}$/.test(phone)) {
      throw new BadRequestException('Provide a valid phone number (e.g. 08031234567 or +2348031234567).');
    }
    const entry = await prisma.doNotCallEntry.upsert({
      where: { organizationId_phoneNumber: { organizationId: req.user.organizationId, phoneNumber: phone } },
      create: {
        organizationId: req.user.organizationId,
        phoneNumber: phone,
        source: body.source?.trim() || 'manual',
        reason: body.reason?.trim() || 'Added by operator',
      },
      update: {
        source: body.source?.trim() || 'manual',
        reason: body.reason?.trim() || 'Added by operator',
      },
    });
    // Also mark any pending campaign rows for this number as DND_SKIPPED.
    await prisma.outreachRecipient.updateMany({
      where: { organizationId: req.user.organizationId, phoneNumber: phone, status: { in: ['PENDING', 'NO_ANSWER', 'BUSY'] } },
      data: { status: 'DND_SKIPPED', optedOut: true },
    });
    return entry;
  }

  @Delete('dnc/:id')
  @Roles('OWNER', 'ADMIN')
  async removeDnc(@Req() req: { user: AuthUser }, @Param('id') id: string) {
    const existing = await prisma.doNotCallEntry.findFirst({
      where: { id, organizationId: req.user.organizationId },
    });
    if (!existing) throw new NotFoundException('DNC entry not found.');
    await prisma.doNotCallEntry.delete({ where: { id: existing.id } });
    return { ok: true };
  }
}
