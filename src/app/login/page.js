export const metadata = {
  title: 'Sign in | Meta Ads Dashboard',
  robots: { index: false, follow: false },
};

export default async function LoginPage({ searchParams }) {
  const sp = (await searchParams) || {};
  const next = typeof sp.next === 'string' ? sp.next : '/';
  const error = sp.error === '1';

  return (
    <div className="flex items-center justify-center" style={{ minHeight: '60vh' }}>
      <form
        method="POST"
        action="/api/login"
        className="w-full max-w-sm rounded-xl p-6"
        style={{ background: 'var(--color-bg-card)', border: '1px solid var(--color-border)' }}
      >
        <h1 className="text-base font-semibold mb-1">Sign in</h1>
        <p className="text-xs mb-4" style={{ color: 'var(--color-text-muted)' }}>
          Enter the team password.
        </p>
        <input type="hidden" name="next" value={next} />
        <label htmlFor="password" className="block text-xs mb-1">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          autoFocus
          required
          className="w-full rounded-lg px-3 py-2 text-sm mb-3"
          style={{
            background: 'var(--color-bg)',
            border: '1px solid var(--color-border)',
            color: 'var(--color-text)',
          }}
        />
        {error && (
          <p role="alert" className="text-xs mb-3" style={{ color: 'var(--color-red)' }}>
            Wrong password
          </p>
        )}
        <button
          type="submit"
          className="w-full rounded-lg px-3 py-2 text-sm font-medium text-white"
          style={{ background: 'var(--color-accent)' }}
        >
          Sign in
        </button>
      </form>
    </div>
  );
}
