import { inngest } from "../client";

export const batchSender = inngest.createFunction(
  {
    id: "batch-sender",
    triggers: { event: "bureau/good-morning.approved" },
    batchEvents: {
      maxSize: 3,
      timeout: "10s",
      key: "event.data.userId",
    },
  },
  async ({ events, step }) => {
    const summary = await step.run("send-batch-summary", async () => {
      return {
        count: events.length,
        userIds: events.map((e) => e.data.userId),
        sentAt: new Date().toISOString(),
      };
    });
    return summary;
  },
);