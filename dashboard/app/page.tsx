import { requirePage } from "../lib/guard.ts";

export const dynamic = "force-dynamic";

export default async function Home() {
  await requirePage();
  return (
    <main>
      <h1>Gateway dashboard</h1>
      <p>Status, config and statistics views come next.</p>
      <p>
        <a href="/password">Change password</a>
      </p>
      <form method="post" action="/api/logout">
        <button type="submit">Sign out</button>
      </form>
    </main>
  );
}
