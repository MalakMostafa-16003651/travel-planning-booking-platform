/** Authenticate fixtures without changing any live-evaluation account's status or password. */
export async function authenticateEvaluationMode(ctx, mode) {
  if (mode === 'serve') return;
  const keys = mode === 'refresh' ? ['A1', 'U2'] : mode === 'verify' ? Object.keys(ctx.state.accounts) : [];
  ctx.state.authenticationChecks ??= {};
  for (const key of keys) {
    const account = ctx.state.accounts[key];
    if (!account?.id) {
      if (mode === 'refresh') throw new Error(`Refresh needs the seeded ${key} fixture owner.`);
      continue;
    }
    if (mode === 'verify') {
      const user = await ctx.connection.models.User.findById(account.id).select('+mustChangePassword +lockedUntil').lean().exec();
      const reason = !user ? 'missing' : user.status !== 'ACTIVE' ? user.status.toLowerCase()
        : user.mustChangePassword ? 'password-change-required' : user.lockedUntil && new Date(user.lockedUntil) > new Date() ? 'locked' : null;
      if (reason) {
        account.token = null;
        ctx.state.authenticationChecks[key] = { status: 'skipped', reason };
        continue;
      }
    }
    try {
      await ctx.login(account);
      ctx.state.authenticationChecks[key] = { status: 'authenticated' };
    } catch (error) {
      if (mode !== 'verify' || ![401, 403].includes(error.status)) throw error;
      // An evaluator may have reset or replaced a password. Record it; never restore credentials.
      account.token = null;
      ctx.state.authenticationChecks[key] = { status: 'skipped', reason: 'credentials-no-longer-eligible' };
    }
  }
}
