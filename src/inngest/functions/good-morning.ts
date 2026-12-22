import { inngest } from "../client";
import { NonRetriableError } from "inngest";
import { quoteBureau } from "./quote-bureau";
import { bureauChannel } from "../channels";

export const goodMorningBureau = inngest.createFunction(
  {
    id: "good-morning-bureau",
    retries: 2,
    triggers: { event: "bureau/good-morning.requested" },
    cancelOn: [
      {
        event: "bureau/boss.rejected",
        if: "async.data.userId == event.data.userId",
        timeout: "10m",
      },
    ],
    concurrency: [{ limit: 5 }, { key: "event.data.userId", limit: 1 }],
    throttle: { limit: 3, period: "1m", burst: 1, key: "event.data.userId" },
    debounce: { key: "event.data.userId", period: "10s", timeout: "30s" },
    priority: { run: "event.data.submittedHour < 8 ? 120 : 0" },
  },
  async ({ event, step }) => {
    // Gate 1: Durable checkpoint — "receiving window"
    await step.realtime.publish("status-1a", bureauChannel.status, {
      message:
        "Gate 1/12: Receiving window open. Please place your application on the counter.",
    });
    await step.sleep("receiving-window-delay", "2s");

    const application = await step.run("checkpoint-receive", async () => {
      return {
        applicantId: event.data.userId,
        submittedAt: new Date().toISOString(),
        status: "received",
        queuePosition: 1,
      };
    });

    await step.realtime.publish("status-1b", bureauChannel.status, {
      message:
        "Gate 1/12: Application stamped. Durable checkpoint created. Please keep your receipt. Queue position: 1.",
    });

    // Gate 2: Weather department — rain means direct rejection
    await step.realtime.publish("status-2a", bureauChannel.status, {
      message:
        "Gate 2/12: Weather department reviewing... (estimated 3 seconds)",
    });
    await step.sleep("weather-review-delay", "3s");

    const weatherCheck = await step.run("weather-department", async () => {
      const isRaining = Math.random() < 0.3;
      return { isRaining };
    });

    if (weatherCheck.isRaining) {
      await step.realtime.publish("status-2-rain", bureauChannel.status, {
        message:
          "Gate 2/12: REJECTED. Rainy day: Good mornings are not deserved today. The Weather Department does not provide reasons. Please try again on a sunny day.",
      });
      await step.sleep("rain-rejection-delay", "3s");
      throw new NonRetriableError(
        "Rainy day: Good mornings are not deserved today. The Weather Department does not provide reasons. Please try again on a sunny day.",
      );
    }

    await step.realtime.publish("status-2b", bureauChannel.status, {
      message:
        "Gate 2/12: Weather department approved. Sky is clear. Proceeding.",
    });

    // Gate 3: Invoke Quote Bureau — with error handling
    await step.realtime.publish("status-3a", bureauChannel.status, {
      message:
        "Gate 3/12: Quote Bureau is generating today's quote. Please wait...",
    });
    await step.sleep("quote-processing-delay", "2s");

    let quoteResult: { quote: string; generatedAt?: string };
    try {
      quoteResult = await step.invoke("invoke-quote-bureau", {
        function: quoteBureau,
        data: { userId: event.data.userId },
      });
    } catch {
      await step.realtime.publish("status-3-failed", bureauChannel.status, {
        message:
          "Gate 3/12: Quote Bureau is unavailable. Transferring to the Department of Unresolved Matters...",
      });
      await step.sleep("quote-bureau-transfer-delay", "4s");
      await step.realtime.publish("status-3-failed-2", bureauChannel.status, {
        message:
          "Department of Unresolved Matters: Your application has been placed in the pending queue. Estimated processing time: 3-5 business days. Please do not call us.",
      });
      return { status: "rejected", reason: "quote_bureau_failed" };
    }

    await step.realtime.publish("status-3b", bureauChannel.status, {
      message:
        "Gate 3/12: Quote Bureau returned today's quote. It is non-negotiable.",
    });

    // Gate 4: Boss approval with RESUBMISSION LOOP (max 3 attempts)
    const MAX_APPROVAL_ATTEMPTS = 3;
    let approvalAttempt = 1;
    let confirmed = false;

    while (approvalAttempt <= MAX_APPROVAL_ATTEMPTS && !confirmed) {
      // Gate 4a: Initial approval
      await step.realtime.publish(
        `status-4a-attempt-${approvalAttempt}`,
        bureauChannel.status,
        {
          message:
            approvalAttempt === 1
              ? "Gate 4a/12: Waiting for boss initial approval. Timeout 5 minutes."
              : `Gate 4a/12: Attempt ${approvalAttempt}/3 — Bounced back from confirmation timeout. Waiting for boss initial approval AGAIN. Timeout 5 minutes. Please do not call us.`,
        },
      );

      const firstApproval = await step.waitForEvent(
        `wait-for-boss-approval-1-attempt-${approvalAttempt}`,
        {
          event: "bureau/boss.approved",
          timeout: "5m",
          if: "event.data.userId == async.data.userId",
        },
      );

      if (!firstApproval) {
        await step.realtime.publish(
          `status-4a-timeout-${approvalAttempt}`,
          bureauChannel.status,
          {
            message: `Gate 4a/12: Initial approval timeout (attempt ${approvalAttempt}/3). Application archived. The archive is not accessible.`,
          },
        );
        await step.sleep(`archive-delay-${approvalAttempt}`, "5s");
        return { status: "rejected", reason: "initial_approval_timeout" };
      }

      // Gate 4b: Confirmation approval
      await step.realtime.publish(
        `status-4b-attempt-${approvalAttempt}`,
        bureauChannel.status,
        {
          message: `Gate 4b/12: Initial approval received (attempt ${approvalAttempt}/3). Waiting for boss CONFIRMATION approval. Timeout 2 minutes. If confirmation is not received, the application will be BOUNCED BACK to initial approval.`,
        },
      );

      const secondApproval = await step.waitForEvent(
        `wait-for-boss-approval-2-attempt-${approvalAttempt}`,
        {
          event: "bureau/boss.approved",
          timeout: "2m",
          if: "event.data.userId == async.data.userId",
        },
      );

      if (secondApproval) {
        confirmed = true;
        await step.realtime.publish(
          `status-4b-confirmed-${approvalAttempt}`,
          bureauChannel.status,
          {
            message: `Gate 4b/12: Confirmation approval received (attempt ${approvalAttempt}/3). Finally. Proceeding to fan-out verification.`,
          },
        );
      } else {
        await step.realtime.publish(
          `status-4b-timeout-${approvalAttempt}`,
          bureauChannel.status,
          {
            message: `Gate 4b/12: Confirmation approval timeout (attempt ${approvalAttempt}/3). Bouncing back to initial approval. Please do not call us. We will call you.`,
          },
        );
        await step.sleep(`bounce-back-delay-${approvalAttempt}`, "3s");
        approvalAttempt++;
      }
    }

    if (!confirmed) {
      await step.realtime.publish("status-4-exhausted", bureauChannel.status, {
        message:
          "Gate 4/12: All 3 confirmation attempts exhausted. Application transferred to the Department of Unresolved Matters. Estimated processing time: 3-5 business days. Please do not call us.",
      });
      return { status: "rejected", reason: "confirmation_attempts_exhausted" };
    }

    // Gate 5: Fan-out to three departments — with error handling
    await step.realtime.publish("status-5a", bureauChannel.status, {
      message:
        "Gate 5/12: Fanning out to weather, calendar, and coffee departments. Please remain seated.",
    });
    await step.sleep("fanout-busy-delay", "3s");

    let fanOutResult:
      | {
          weatherOk: boolean;
          calendarOk: boolean;
          coffeeOk: boolean;
          allPassed: boolean;
        }
      | undefined;

    try {
      const [weatherRes, calendarRes, coffeeRes] = await Promise.all([
        step.fetch(
          "https://api.open-meteo.com/v1/forecast?latitude=40.7128&longitude=-74.0060&current_weather=true",
        ),
        step.fetch(
          "https://api.open-meteo.com/v1/forecast?latitude=40.7128&longitude=-74.0060&daily=precipitation_probability_max&timezone=auto&forecast_days=1",
        ),
        step.fetch(
          "https://api.open-meteo.com/v1/forecast?latitude=40.7128&longitude=-74.0060&current_weather=true",
        ),
      ]);

      fanOutResult = await step.run("fan-out-verify", async () => {
        const weather = await weatherRes.json();
        const calendar = await calendarRes.json();
        const coffee = await coffeeRes.json();

        return {
          weatherOk: weather.current_weather?.weathercode !== undefined,
          calendarOk:
            (calendar.daily?.precipitation_probability_max?.[0] ?? 100) < 80,
          coffeeOk: coffee.current_weather?.temperature !== undefined,
          allPassed:
            weather.current_weather?.weathercode !== undefined &&
            (calendar.daily?.precipitation_probability_max?.[0] ?? 100) < 80 &&
            coffee.current_weather?.temperature !== undefined,
        };
      });
    } catch {
      await step.realtime.publish("status-5-failed", bureauChannel.status, {
        message:
          "Gate 5/12: One or more departments are unreachable. Transferring to Inter-Departmental Review Board...",
      });
      await step.sleep("review-board-delay", "4s");
      await step.realtime.publish("status-5-failed-2", bureauChannel.status, {
        message:
          "Inter-Departmental Review Board: Your application has been placed in the pending queue. Estimated processing time: 3-5 business days. Please do not call us.",
      });
      return { status: "rejected", reason: "fan_out_fetch_failed" };
    }

    if (!fanOutResult?.allPassed) {
      await step.realtime.publish("status-5-failed", bureauChannel.status, {
        message:
          "Gate 5/12: One or more departments failed. Transferring to Inter-Departmental Review Board...",
      });
      await step.sleep("review-board-delay", "4s");
      await step.realtime.publish("status-5-failed-2", bureauChannel.status, {
        message:
          "Inter-Departmental Review Board: Your application has been placed in the pending queue. Estimated processing time: 3-5 business days. Please do not call us.",
      });
      return { status: "rejected", reason: "fan_out_failed", fanOutResult };
    }

    await step.realtime.publish("status-5-passed", bureauChannel.status, {
      message:
        "Gate 5/12: All three departments passed. Proceeding to AI evaluation. This will take a moment.",
    });

    // Gate 12: AI enthusiasm evaluation
    await step.realtime.publish("status-12a", bureauChannel.status, {
      message:
        "Gate 12/12: AI enthusiasm evaluation in progress. The AI is thinking. Please do not interrupt.",
    });
    await step.sleep("ai-thinking-delay", "3s");

    const quote = quoteResult.quote;

    const enthusiasmScore = await step.run("evaluate-enthusiasm", async () => {
      const exclamationCount = (quote.match(/!/g) || []).length;
      const lengthBonus = quote.length > 20 ? 2 : 0;
      const baseScore = 6 + exclamationCount * 1.5 + lengthBonus;
      return Math.min(10, Math.round(baseScore * 10) / 10);
    });

    await step.score("score-enthusiasm", {
      name: "enthusiasm-score",
      value: enthusiasmScore,
    });

    if (enthusiasmScore < 8) {
      await step.realtime.publish("status-12-rewrite", bureauChannel.status, {
        message: `Gate 12/12: Enthusiasm score ${enthusiasmScore}/10 — below 8/10 threshold. Transferring to Rewrite Department...`,
      });
      await step.sleep("rewrite-department-delay", "5s");
      await step.realtime.publish("status-12-rewrite-2", bureauChannel.status, {
        message:
          "Rewrite Department: Your application has been placed in the pending queue. Estimated processing time: 3-5 business days. Please do not call us. We will call you.",
      });
      return {
        status: "returned_for_rewrite",
        score: enthusiasmScore,
        reason: `Enthusiasm score ${enthusiasmScore}/10, below 8/10 threshold`,
      };
    }

    await step.realtime.publish("status-12-passed", bureauChannel.status, {
      message: `Gate 12/12: Enthusiasm score ${enthusiasmScore}/10 — passed. Sending to Batch Department.`,
    });

    // Send event to batchSender — with error handling
    try {
      await inngest.send({
        name: "bureau/good-morning.approved",
        data: { userId: event.data.userId, quote: quoteResult.quote },
      });
    } catch {
      await step.realtime.publish("status-batch-failed", bureauChannel.status, {
        message:
          "All gates passed, but the Batch Department is unreachable. Your good morning has been placed in the pending queue. Estimated processing time: 3-5 business days. Please do not call us.",
      });
      return { status: "batch_send_failed", quote: quoteResult.quote };
    }

    await step.realtime.publish("status-sent", bureauChannel.status, {
      message:
        "All gates passed. Good morning approved and queued for batching. The Batch Department processes in groups of three. Please wait.",
    });

    return {
      status: "sent",
      quote: quoteResult.quote,
      enthusiasmScore,
    };
  },
);
