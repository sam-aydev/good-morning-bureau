import { realtime, staticSchema } from "inngest";

export const bureauChannel = realtime.channel({
  name: "bureau",
  topics: {
    status: { schema: staticSchema<{ message: string }>() },
  },
});
