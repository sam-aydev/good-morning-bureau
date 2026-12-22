import { inngest } from "@/inngest/client";
import { NextResponse } from "next/server";

const INNGEST_API_BASE = "https://api.inngest.com/v1";

export async function POST() {
  try {
    await inngest.send({
      name: "bureau/good-morning.requested",
      data: {
        userId: "samuel",
        submittedHour: new Date().getHours(),
      },
    });

    // Query the latest run for this function
    const signingKey = process.env.INNGEST_SIGNING_KEY;
    if (!signingKey) {
      return NextResponse.json({ ok: true, runId: null });
    }

    // Small delay to let the run be queued
    await new Promise((r) => setTimeout(r, 500));

    const runsRes = await fetch(
      `${INNGEST_API_BASE}/runs?limit=1&status=running`,
      {
        headers: { Authorization: `Bearer ${signingKey}` },
      },
    );

    if (runsRes.ok) {
      const data = await runsRes.json();
      const latestRun = data.data?.[0];
      if (latestRun?.function?.name === "good-morning-bureau") {
        return NextResponse.json({ ok: true, runId: latestRun.id });
      }
    }

    return NextResponse.json({ ok: true, runId: null });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: String(error) },
      { status: 500 },
    );
  }
}
