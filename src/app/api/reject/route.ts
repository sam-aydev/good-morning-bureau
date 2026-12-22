import { inngest } from "@/inngest/client";
import { NextResponse } from "next/server";

export async function POST() {
  try {
    const result = await inngest.send({
      name: "bureau/boss.rejected",
      data: { userId: "samuel" },
    });
    console.log("[reject] event sent:", JSON.stringify(result));
    return NextResponse.json({ ok: true, eventId: result.ids?.[0] });
  } catch (error) {
    console.error("[reject] failed to send event:", error);
    return NextResponse.json(
      { ok: false, error: String(error) },
      { status: 500 },
    );
  }
}
