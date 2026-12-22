import { NextResponse } from "next/server";

const INNGEST_API_BASE = "https://api.inngest.com/v1";

export async function POST(request: Request) {
  try {
    const { runId } = await request.json();

    if (!runId) {
      return NextResponse.json(
        { ok: false, error: "runId is required" },
        { status: 400 },
      );
    }

    const signingKey = process.env.INNGEST_SIGNING_KEY;
    if (!signingKey) {
      return NextResponse.json(
        { ok: false, error: "INNGEST_SIGNING_KEY not configured" },
        { status: 500 },
      );
    }

    const res = await fetch(`${INNGEST_API_BASE}/runs/${runId}`, {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${signingKey}`,
      },
    });

    if (!res.ok) {
      const text = await res.text();
      return NextResponse.json(
        { ok: false, error: `Inngest API returned ${res.status}: ${text}` },
        { status: res.status },
      );
    }

    return NextResponse.json({ ok: true, cancelled: runId });
  } catch (error) {
    return NextResponse.json(
      { ok: false, error: String(error) },
      { status: 500 },
    );
  }
}