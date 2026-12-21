import { serve } from "inngest/next";
import { inngest } from "@/inngest/client";
import { goodMorningBureau } from "@/inngest/functions/good-morning";
import { batchSender } from "@/inngest/functions/batch-sender";
import { quoteBureau } from "@/inngest/functions/quote-bureau";

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [goodMorningBureau, batchSender, quoteBureau], // Functions will be registered here later
});