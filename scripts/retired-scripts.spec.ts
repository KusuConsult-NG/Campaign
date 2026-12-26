describe('clear-agent-id', () => {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  const { clearAgentId } = require('./clear-agent-id.js');
  const db = () => ({
    organization: { findFirst: jest.fn(async () => ({ id: 'o1', name: 'Agency' })) },
    hostedAgentConfig: { count: jest.fn(async () => 1), updateMany: jest.fn(async () => ({ count: 1 })) },
  });

  it('only reports unless --apply is given', async () => {
    const p = db();
    const said: string[] = [];
    await clearAgentId(p, false, (l: string) => said.push(l));
    expect(p.hostedAgentConfig.updateMany).not.toHaveBeenCalled();
    expect(said.join('\n')).toMatch(/Report only[\s\S]*--apply/);
    await clearAgentId(p, true, () => undefined);
    expect(p.hostedAgentConfig.updateMany).toHaveBeenCalledWith({ where: { organizationId: 'o1' }, data: { agentId: null } });
  });
});
