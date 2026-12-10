import { requirePage } from "../../lib/guard.ts";
import Stats from "../stats.tsx";

export const dynamic = "force-dynamic";

export default async function StatsPage() {
  await requirePage();
  return (
    <main>
      <h1>Gateway statistics</h1>
      <p>
        <a href="/">← Status</a>
      </p>
      <Stats />
    </main>
  );
}
