/**
 * Sheets writer — pushes scraped events to the `Web_Events` tab of the
 * existing `Instagram_Events_Master` Google Sheet (the same sheet the
 * Python Instagram pipeline writes to).
 *
 * Auth: reads service-account JSON from the GOOGLE_SERVICE_ACCOUNT_JSON
 *       environment variable (Replit Secret). Falls back to a file path
 *       in GOOGLE_SERVICE_ACCOUNT_PATH if you'd rather mount a file.
 *
 * Tab behavior:
 *   • Created on first run with header row.
 *   • Each run APPENDS new events at the bottom (no overwrite).
 *   • Uses `link` as a dedup key so re-running the same scrape is idempotent.
 */

import { google } from "googleapis";
import type { NJEvent } from "./event-shared";

const SHEET_NAME = process.env.SHEET_NAME ?? "Instagram_Events_Master";
const TAB_NAME = "Web_Events";

const HEADER = [
  "source",
  "name",
  "venue",
  "city",
  "search_origin",
  "region",
  "date",
  "time",
  "event_type",
  "link",
  "newsletter_line",
  "scraped_at",
];

// ─────────────────────────────────────────────────────────────
// Auth — load from env var (Replit Secret) or fallback file path
// ─────────────────────────────────────────────────────────────

function loadCredentials(): {
  client_email: string;
  private_key: string;
  project_id?: string;
} {
  const envJson = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  if (envJson && envJson.trim().length > 0) {
    try {
      return JSON.parse(envJson);
    } catch (err) {
      throw new Error(
        "GOOGLE_SERVICE_ACCOUNT_JSON is set but isn't valid JSON: " +
          (err as Error).message,
      );
    }
  }
  const filePath = process.env.GOOGLE_SERVICE_ACCOUNT_PATH;
  if (filePath) {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const fs = require("fs");
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  }
  throw new Error(
    "No service account credentials found. Set GOOGLE_SERVICE_ACCOUNT_JSON " +
      "(Replit Secret with the JSON content) or GOOGLE_SERVICE_ACCOUNT_PATH " +
      "(path to a JSON file).",
  );
}

async function getSheetsClient() {
  const creds = loadCredentials();
  const jwt = new google.auth.JWT({
    email: creds.client_email,
    key: creds.private_key,
    scopes: ["https://www.googleapis.com/auth/spreadsheets"],
  });
  await jwt.authorize();
  return google.sheets({ version: "v4", auth: jwt });
}

// ─────────────────────────────────────────────────────────────
// Sheet helpers
// ─────────────────────────────────────────────────────────────

async function findSpreadsheetId(sheets: ReturnType<typeof google.sheets>, title: string): Promise<string> {
  // We assume SPREADSHEET_ID is set as an env var; fall back to a hardcoded one
  // (the same sheet the Python pipeline uses).
  const envId = process.env.SPREADSHEET_ID;
  if (envId) return envId;
  // Hardcoded fallback — the Instagram_Events_Master sheet ID
  return "1TllkAHA2fDXmYu5ckLMsH1BoOPkvBkcRBp-F_RnJaoA";
}

async function ensureWebEventsTab(
  sheets: ReturnType<typeof google.sheets>,
  spreadsheetId: string,
): Promise<{ existed: boolean }> {
  const meta = await sheets.spreadsheets.get({ spreadsheetId });
  const existing = meta.data.sheets?.find(
    (s) => s.properties?.title === TAB_NAME,
  );
  if (existing) return { existed: true };

  // Create tab
  await sheets.spreadsheets.batchUpdate({
    spreadsheetId,
    requestBody: {
      requests: [
        {
          addSheet: {
            properties: {
              title: TAB_NAME,
              gridProperties: { rowCount: 1000, columnCount: HEADER.length },
            },
          },
        },
      ],
    },
  });

  // Write header
  await sheets.spreadsheets.values.update({
    spreadsheetId,
    range: `${TAB_NAME}!A1`,
    valueInputOption: "USER_ENTERED",
    requestBody: { values: [HEADER] },
  });
  return { existed: false };
}

async function readExistingLinks(
  sheets: ReturnType<typeof google.sheets>,
  spreadsheetId: string,
): Promise<Set<string>> {
  // Link is column J (10th, 1-indexed)
  const resp = await sheets.spreadsheets.values.get({
    spreadsheetId,
    range: `${TAB_NAME}!J2:J`,
  });
  const links = (resp.data.values ?? []).flat().map(String);
  return new Set(links.filter((l) => l));
}

// ─────────────────────────────────────────────────────────────
// Public entry
// ─────────────────────────────────────────────────────────────

export async function writeToSheets(events: NJEvent[]): Promise<void> {
  if (!events || events.length === 0) {
    console.log("\n📤 Sheets: nothing to write (0 events)");
    return;
  }

  console.log(`\n📤 Sheets: writing ${events.length} events to '${TAB_NAME}'...`);

  let sheets;
  try {
    sheets = await getSheetsClient();
  } catch (err) {
    console.warn("⚠ Sheets auth failed: " + (err as Error).message);
    return;
  }

  const spreadsheetId = await findSpreadsheetId(sheets, SHEET_NAME);

  const { existed } = await ensureWebEventsTab(sheets, spreadsheetId);
  if (!existed) console.log(`   ✓ Created tab '${TAB_NAME}'`);

  // Dedup against existing rows by link
  const existingLinks = await readExistingLinks(sheets, spreadsheetId);
  const fresh = events.filter((e) => e.link && !existingLinks.has(e.link));
  const skipped = events.length - fresh.length;
  if (skipped > 0) {
    console.log(`   ↳ Skipping ${skipped} events already in sheet (dedup by link)`);
  }
  if (fresh.length === 0) {
    console.log("   ✓ All events already in sheet — nothing to append");
    return;
  }

  const now = new Date().toLocaleString("en-US", { timeZone: "America/New_York" });
  const rows = fresh.map((e) => [
    e.source,
    e.name,
    e.venue,
    e.city,
    e.search_origin ?? "",
    e.region,
    e.date,
    e.time,
    e.eventType,
    e.link,
    e.newsletterLine,
    now,
  ]);

  await sheets.spreadsheets.values.append({
    spreadsheetId,
    range: `${TAB_NAME}!A1`,
    valueInputOption: "USER_ENTERED",
    insertDataOption: "INSERT_ROWS",
    requestBody: { values: rows },
  });

  console.log(`   ✓ Appended ${fresh.length} new events to '${TAB_NAME}'`);
}
