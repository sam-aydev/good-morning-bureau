import { inngest } from "../client";

export const quoteBureau = inngest.createFunction(
  {
    id: "quote-bureau",
    retries: 5,
    triggers: { event: "bureau/quote.requested" },
  },
  async ({ event, step }) => {
    const quote = await step.run("generate-quote", async () => {
      const quotes = [
        "Today's you is already good enough",
        "Good morning is a attitude, not a greeting",
        "May your coffee be stronger than your meetings",
      ];
      return quotes[Math.floor(Math.random() * quotes.length)];
    });

    return { quote, generatedAt: new Date().toISOString() };
  },
);
