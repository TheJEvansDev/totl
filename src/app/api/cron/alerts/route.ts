import { NextResponse } from "next/server";
import { activeAlerts, checkAlerts } from "@/lib/alerts/store";
import { addUsage, dbConfigured, update } from "@/lib/db";
import { todayUK } from "@/lib/dates";
import { withUsage } from "@/lib/usage";

// The daily alert check, run by Vercel Cron (vercel.json). Only Vercel can
// call it: it sends "Authorization: Bearer <CRON_SECRET>", which we check.

export const maxDuration = 300;

/** What one daily run may spend: Firecrawl credits (easyJet) and SerpApi lookups (Google). Set in Vercel to change. */
const runBudget = () => ({
  credits: Number(process.env.ALERTS_DAILY_CREDITS) || 150,
  lookups: Number(process.env.ALERTS_DAILY_LOOKUPS) || 40,
});

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Not allowed." }, { status: 401 });
  }
  if (!dbConfigured()) return NextResponse.json({ error: "Database not configured." }, { status: 503 });
  // Alerts whose dates have passed stop being checked.
  await update("alerts", `status=eq.active&date_to=lt.${todayUK()}`, { status: "expired" });
  const rows = await activeAlerts();
  const { result, usage } = await withUsage(() => checkAlerts(rows, runBudget()));
  await addUsage(usage.serpapi, usage.firecrawl, 0).catch(() => {});
  console.log(JSON.stringify({ event: "alerts-run", alerts: rows.length, ...result, ...usage }));
  return NextResponse.json({ alerts: rows.length, ...result });
}
