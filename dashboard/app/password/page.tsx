import { mustChangePassword, requirePage } from "../../lib/guard.ts";
import { MIN_LENGTH } from "../../lib/password.ts";

export const dynamic = "force-dynamic";

const MESSAGES: Record<string, string> = {
  invalid: "The current password is wrong.",
  weak: `The new password must be at least ${MIN_LENGTH} characters.`,
  mismatch: "The two new passwords differ.",
  locked: "Too many attempts. Try again in 15 minutes.",
};

export default async function Password({ searchParams }: { searchParams: Promise<{ error?: string; ok?: string }> }) {
  await requirePage(true);
  const mustChange = await mustChangePassword();
  const { error, ok } = await searchParams;
  return (
    <main>
      <h1>Change password</h1>
      {mustChange && <p role="status">You are using the default password. Choose a new one to continue.</p>}
      {ok && <p role="status">Password changed. Every other session was signed out.</p>}
      {error && <p role="alert">{MESSAGES[error] ?? "Could not change the password."}</p>}
      <form method="post" action="/api/password">
        <p>
          <label>
            Current password <input type="password" name="current" autoComplete="current-password" required />
          </label>
        </p>
        <p>
          <label>
            New password <input type="password" name="next" autoComplete="new-password" minLength={MIN_LENGTH} required />
          </label>
        </p>
        <p>
          <label>
            New password again <input type="password" name="again" autoComplete="new-password" required />
          </label>
        </p>
        <button type="submit">Change password</button>
      </form>
      {!mustChange && (
        <p>
          <a href="/">Back</a>
        </p>
      )}
    </main>
  );
}
