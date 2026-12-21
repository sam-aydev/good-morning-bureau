import { getClientSubscriptionToken } from "inngest/react";
import { inngest } from "@/inngest/client";
import { bureauChannel } from "@/inngest/channels";

export async function GET() {
  const token = await getClientSubscriptionToken(inngest, {
    channel: bureauChannel,
    topics: ["status"],
  });
  return Response.json(token);
}
