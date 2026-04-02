import { Router } from "express";
import { spawn } from "child_process";
import { db } from "@workspace/db";
import { eventArchiveTable } from "@workspace/db";
import { desc, sql, eq } from "drizzle-orm";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(__dirname, "../../../../");

const router = Router();

router.get("/runs", async (_req, res) => {
  try {
    const runs = await db
      .select({
        runDate: eventArchiveTable.runDate,
        count: sql<number>`cast(count(*) as int)`,
      })
      .from(eventArchiveTable)
      .groupBy(eventArchiveTable.runDate)
      .orderBy(desc(eventArchiveTable.runDate))
      .limit(50);

    res.json(runs);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

router.get("/runs/:runDate/events", async (req, res) => {
  try {
    const { runDate } = req.params;
    const events = await db
      .select()
      .from(eventArchiveTable)
      .where(eq(eventArchiveTable.runDate, new Date(runDate)))
      .orderBy(eventArchiveTable.source, eventArchiveTable.name);

    res.json(events);
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

router.get("/run", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();

  const send = (type: string, data: string) => {
    res.write(`event: ${type}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  send("log", "Starting NJ Events scraper...\n");

  const child = spawn(
    "pnpm",
    ["--filter", "@workspace/scripts", "run", "nj-events"],
    {
      cwd: WORKSPACE_ROOT,
      env: { ...process.env },
    }
  );

  child.stdout.on("data", (chunk: Buffer) => {
    send("log", chunk.toString());
  });

  child.stderr.on("data", (chunk: Buffer) => {
    send("log", chunk.toString());
  });

  child.on("close", (code) => {
    send("done", code === 0 ? "success" : "error");
    res.end();
  });

  req.on("close", () => {
    child.kill();
  });
});

export default router;
