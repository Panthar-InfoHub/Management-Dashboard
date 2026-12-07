// Daily deadline digest, run by Vercel Cron (see vercel.json). Vercel calls
// this with "Authorization: Bearer $CRON_SECRET"; anything else is refused.
import { timingSafeEqual } from "node:crypto";
import { sendDeadlineDigest } from "@/lib/email/deadlines";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const wanted = Buffer.from(`Bearer ${secret}`);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

export async function GET(request: Request) {
  if (!authorized(request)) return new Response("Unauthorized", { status: 401 });
  try {
    return Response.json(await sendDeadlineDigest());
  } catch (err) {
    console.error("[cron] deadline digest failed", err);
    return new Response("Digest failed", { status: 500 });
  }
}
