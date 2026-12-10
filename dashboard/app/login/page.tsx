const MESSAGES: Record<string, string> = {
  invalid: "Wrong password.",
  locked: "Too many attempts. Try again in 15 minutes.",
  uninitialised: "The dashboard has no password yet. Run the init command.",
};

export default async function Login({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const { error } = await searchParams;
  return (
    <main>
      <h1>Sign in</h1>
      {error && <p role="alert">{MESSAGES[error] ?? "Could not sign in."}</p>}
      <form method="post" action="/api/login">
        <p>
          <label>
            Username <input name="username" autoComplete="username" required autoFocus />
          </label>
        </p>
        <p>
          <label>
            Password <input type="password" name="password" autoComplete="current-password" required />
          </label>
        </p>
        <button type="submit">Sign in</button>
      </form>
    </main>
  );
}
