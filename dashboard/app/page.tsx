import { requirePage } from "../lib/guard.ts";
import Status from "./status.tsx";

export const dynamic = "force-dynamic";

export default async function Home() {
  await requirePage();
  return (
    <main>
      <h1>Gateway dashboard</h1>
      <Status />
      <p>
        <a href="/stats">Statistics</a> · <a href="/config">Config</a> ·<a href="/password">Change password</a>
      </p>
      <form method="post" action="/api/logout">
        <button type="submit">Sign out</button>
      </form>
    </main>
  );
}
