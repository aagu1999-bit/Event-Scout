/**
 * NJ Events Archive Viewer
 *
 * Browse and filter your historical NJ events database.
 *
 * HOW TO RUN:
 *   pnpm --filter @workspace/scripts run view-archive
 *
 * OPTIONAL FILTERS (set as environment variables):
 *   REGION=North NJ       - filter by region (North NJ / Central NJ / South NJ)
 *   SOURCE=Eventbrite     - filter by source (Eventbrite / Posh)
 *   SINCE=2025-01-01      - only show events fetched on or after this date
 *   TYPE=Music            - filter by event type
 *   LIMIT=50              - max rows to show (default: 100)
 *
 * EXAMPLES:
 *   REGION="North NJ" pnpm --filter @workspace/scripts run view-archive
 *   SOURCE=Posh SINCE=2025-06-01 pnpm --filter @workspace/scripts run view-archive
 */

import { db, eventArchiveTable } from "@workspace/db";
import { and, gte, eq, desc, count } from "drizzle-orm";

const REGION = process.env.REGION ?? null;
const SOURCE = process.env.SOURCE ?? null;
const SINCE = process.env.SINCE ?? null;
const TYPE = process.env.TYPE ?? null;
const LIMIT = parseInt(process.env.LIMIT ?? "100", 10);

async function main() {
  console.log("=".repeat(70));
  console.log("  NJ Events — Historical Archive");
  console.log("=".repeat(70) + "\n");

  const filters = [];

  if (REGION) {
    filters.push(eq(eventArchiveTable.region, REGION));
    console.log(`  Filter: Region = "${REGION}"`);
  }
  if (SOURCE) {
    filters.push(eq(eventArchiveTable.source, SOURCE));
    console.log(`  Filter: Source = "${SOURCE}"`);
  }
  if (TYPE) {
    filters.push(eq(eventArchiveTable.eventType, TYPE));
    console.log(`  Filter: Type = "${TYPE}"`);
  }
  if (SINCE) {
    filters.push(gte(eventArchiveTable.runDate, new Date(SINCE)));
    console.log(`  Filter: Fetched since = "${SINCE}"`);
  }

  if (filters.length > 0) console.log();

  // Get total count
  const [{ total }] = await db
    .select({ total: count() })
    .from(eventArchiveTable)
    .where(filters.length > 0 ? and(...filters) : undefined);

  console.log(`Total matching records: ${total}`);
  console.log(`Showing up to: ${LIMIT} rows\n`);

  // Fetch events
  const events = await db
    .select()
    .from(eventArchiveTable)
    .where(filters.length > 0 ? and(...filters) : undefined)
    .orderBy(desc(eventArchiveTable.runDate))
    .limit(LIMIT);

  if (events.length === 0) {
    console.log("No events found. Run 'pnpm --filter @workspace/scripts run nj-events' first.");
    return;
  }

  // Group by run date
  const byRunDate = new Map<string, typeof events>();
  for (const ev of events) {
    const key = ev.runDate.toLocaleDateString("en-US", {
      weekday: "short",
      year: "numeric",
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
    if (!byRunDate.has(key)) byRunDate.set(key, []);
    byRunDate.get(key)!.push(ev);
  }

  // Print grouped results
  for (const [runDate, runEvents] of byRunDate) {
    console.log("─".repeat(70));
    console.log(`  Fetched on: ${runDate}  (${runEvents.length} events)`);
    console.log("─".repeat(70));

    // Sub-group by NJ region
    const regions = ["North NJ", "Central NJ", "South NJ", "Unknown"] as const;
    for (const region of regions) {
      const regionEvents = runEvents.filter((e) => e.region === region);
      if (regionEvents.length === 0) continue;

      console.log(`\n  ▶ ${region} (${regionEvents.length})`);
      for (const ev of regionEvents) {
        console.log(`\n    ${ev.name}`);
        console.log(`    📍 ${ev.venue}, ${ev.city}`);
        console.log(`    🕐 ${ev.date} at ${ev.time}`);
        console.log(`    🎭 ${ev.eventType}  |  Source: ${ev.source}`);
        console.log(`    🔗 ${ev.link}`);
        console.log(`    ✏️  ${ev.newsletterLine}`);
      }
    }
    console.log();
  }

  // Summary stats
  console.log("=".repeat(70));
  console.log("  SUMMARY STATS");
  console.log("=".repeat(70));

  const regionCounts = new Map<string, number>();
  const sourceCounts = new Map<string, number>();
  const typeCounts = new Map<string, number>();

  for (const ev of events) {
    regionCounts.set(ev.region, (regionCounts.get(ev.region) ?? 0) + 1);
    sourceCounts.set(ev.source, (sourceCounts.get(ev.source) ?? 0) + 1);
    typeCounts.set(ev.eventType, (typeCounts.get(ev.eventType) ?? 0) + 1);
  }

  console.log("\n  By Region:");
  for (const [r, n] of [...regionCounts.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${r.padEnd(15)} ${n}`);
  }

  console.log("\n  By Source:");
  for (const [s, n] of [...sourceCounts.entries()].sort((a, b) => b[1] - a[1])) {
    console.log(`    ${s.padEnd(15)} ${n}`);
  }

  console.log("\n  Top Event Types:");
  const topTypes = [...typeCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  for (const [t, n] of topTypes) {
    console.log(`    ${t.padEnd(25)} ${n}`);
  }

  console.log();
}

main().catch((err) => {
  console.error("Error:", err);
  process.exit(1);
});
