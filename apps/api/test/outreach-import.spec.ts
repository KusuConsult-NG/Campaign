import { prisma } from '@ace/database';
import { OutreachDispatcherService } from '../src/outreach/outreach-dispatcher.service';

/** Bulk import against a real database (createMany in parts; 26 Dec 2026). */
describe('outreach import at scale', () => {
  const service = new OutreachDispatcherService();
  let orgId = '';
  let campaignId = '';

  beforeAll(async () => {
    const org = await prisma.organization.create({ data: { slug: `outreach-import-${Date.now()}`, name: 'Import test' } });
    orgId = org.id;
    const campaign = await prisma.outreachCampaign.create({ data: { organizationId: orgId, name: 'Import test' } as any });
    campaignId = campaign.id;
    await prisma.doNotCallEntry.create({ data: { organizationId: orgId, phoneNumber: '+2348030000003', source: 'test', reason: 'test' } });
  });
  afterAll(async () => {
    await prisma.organization.delete({ where: { id: orgId } }).catch(() => undefined);
    await prisma.$disconnect();
  });

  it('imports 5,000 numbers in one part, skips do-not-call, repeats and numbers abroad', async () => {
    const items = Array.from({ length: 4998 }, (_, i) => ({ phoneNumber: `0803${String(i).padStart(7, '0')}` }));
    items.push({ phoneNumber: '+447700900123' }, { phoneNumber: '08030000001' }); // abroad; repeat in the file
    const first = await service.importRecipients(orgId, campaignId, items);
    expect(first).toEqual({ imported: 4997, skippedDnd: 1, duplicates: 1, skippedInvalid: 1 });

    // Importing the same file again adds nothing.
    const again = await service.importRecipients(orgId, campaignId, items.slice(0, 10));
    expect(again).toEqual({ imported: 0, skippedDnd: 0, duplicates: 10, skippedInvalid: 0 });

    expect(await prisma.outreachRecipient.count({ where: { campaignId, status: 'PENDING' } })).toBe(4997);
    expect(await prisma.outreachRecipient.count({ where: { campaignId, status: 'DND_SKIPPED' } })).toBe(1);
  });

  it('refuses a part larger than the page sends', async () => {
    const items = Array.from({ length: 5001 }, (_, i) => ({ phoneNumber: `0805${String(i).padStart(7, '0')}` }));
    await expect(service.importRecipients(orgId, campaignId, items)).rejects.toThrow('at most 5000');
  });
});
