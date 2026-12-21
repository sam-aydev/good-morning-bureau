import { inngest } from "@/inngest/client";
import { NextResponse } from "next/server";

export async function POST() {
  await inngest.send({
    name: "bureau/good-morning.requested",
    data: {
      userId: "samuel",
      submittedHour: new Date().getHours(),
    },
  });
  return NextResponse.json({ ok: true });
}
