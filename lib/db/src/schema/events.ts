import { pgTable, serial, text, timestamp } from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export const eventArchiveTable = pgTable("event_archive", {
  id: serial("id").primaryKey(),
  runDate: timestamp("run_date").notNull().defaultNow(),
  source: text("source").notNull(),
  name: text("name").notNull(),
  city: text("city").notNull(),
  venue: text("venue").notNull(),
  region: text("region").notNull(),
  date: text("date").notNull(),
  time: text("time").notNull(),
  eventType: text("event_type").notNull(),
  link: text("link").notNull(),
  newsletterLine: text("newsletter_line").notNull(),
});

export const insertEventArchiveSchema = createInsertSchema(eventArchiveTable).omit({ id: true });
export type InsertEventArchive = z.infer<typeof insertEventArchiveSchema>;
export type EventArchive = typeof eventArchiveTable.$inferSelect;
