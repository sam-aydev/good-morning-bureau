# Good Morning Approval Bureau

> **One simple task. Twelve bureaucratic gates. Zero shortcuts.**

This project is a **Rube Goldberg-style workflow** built with Inngest v4 for the [12 Days of Workflows Build-a-thon](https://inngest.com/build-a-thon). The simple task: **send a "Good Morning" message**. The execution: it must pass through **12 bureaucratic gates**, each backed by a real Inngest primitive.

## The Bureau Charter

**Article 1.** All good mornings must be submitted through the Bureau. Self-sending is prohibited.

**Article 2.** The Weather Department has the right to reject any good morning on rainy days, and does not need to provide a reason.

**Article 3.** The Quote Bureau generates one quote per application. The quote is non-negotiable.

**Article 4.** The Boss's initial approval is valid for 5 minutes only. Overdue approval is void.

**Article 4b.** After initial approval, the Boss must provide **confirmation approval** within 2 minutes. If confirmation is not received, the application is **bounced back to initial approval** and the Boss must approve again. This may happen up to 3 times. After 3 failed attempts, the application is transferred to the **Department of Unresolved Matters**.

**Article 5.** After approval, the Weather, Calendar, and Coffee departments must all pass their checks simultaneously. If any department fails, the application is transferred to the **Inter-Departmental Review Board** (estimated processing time: 3-5 business days).

**Article 12.** AI has the right to assess "enthusiasm". Scores below 8/10 are transferred to the **Rewrite Department** (estimated processing time: 3-5 business days). Please do not call us. We will call you.

**Article 13.** Approved good mornings are queued for batching. The Batch Department processes in groups of three. Please wait.

## The 12 Primitive Mapping

| #   | Primitive        | Bureau Gate                               | Implementation                                                     |
| --- | ---------------- | ----------------------------------------- | ------------------------------------------------------------------ |
| 1   | Durable steps    | Gate 1: Checkpoint                        | `step.run("checkpoint-receive")`                                   |
| 2   | Fail fast        | Gate 2: Weather rejection                 | `NonRetriableError` on rainy day                                   |
| 3   | Invoke           | Gate 3: Quote Bureau                      | `step.invoke(quoteBureau)`                                         |
| 4   | Wait for event   | Gate 4a: Initial approval                 | `step.waitForEvent("bureau/boss.approved")`                        |
| 5   | Sleep and cancel | Gate 4b: Confirmation timeout             | `step.sleep` + `cancelOn("bureau/boss.rejected")`                  |
| 6   | Concurrency keys | One application per user per day          | `concurrency: [{ key: "event.data.userId", limit: 1 }]`            |
| 7   | Throttling       | Weather department rate limit             | `throttle: { limit: 3, period: "1m", burst: 1 }`                   |
| 8   | Debounce         | Merge impatient clicks                    | `debounce: { key: "event.data.userId", period: "10s" }`            |
| 9   | Fan-out          | Gate 5: Three departments in parallel     | `Promise.all([step.fetch(...), step.fetch(...), step.fetch(...)])` |
| 10  | Priority         | Early morning applications jump the queue | `priority: { run: "event.data.submittedHour < 8 ? 120 : 0" }`      |
| 11  | Batching         | Batch Department processes groups of 3    | `batchEvents: { maxSize: 3, timeout: "10s" }` in `batchSender`     |
| 12  | Agent Evals      | AI enthusiasm evaluation                  | `step.score("score-enthusiasm", { value })`                        |

## The Absurd Flowchart

```mermaid
flowchart TD
    A["Apply for Good Morning"] --> B["Gate 1: Durable Checkpoint"]
    B --> C["Gate 2: Weather Department"]
    C -->|Rain| X["REJECTED: Weather Dept does not provide reasons"]
    C -->|Clear| D["Gate 3: Quote Bureau"]
    D --> E["Gate 4a: Boss Initial Approval"]
    E -->|Timeout 5m| X2["REJECTED: Archived"]
    E -->|Approved| F["Gate 4b: Boss Confirmation Approval"]
    F -->|Timeout 2m| G["Bounce back to Gate 4a"]
    G -->|Attempt < 3| E
    G -->|Attempt = 3| X3["REJECTED: Department of Unresolved Matters"]
    F -->|Confirmed| H["Gate 5: Fan-out to 3 Departments"]
    H -->|Any fail| X4["REJECTED: Inter-Departmental Review Board"]
    H -->|All pass| I["Gate 12: AI Enthusiasm Eval"]
    I -->|Score < 8| X5["REJECTED: Rewrite Department"]
    I -->|Score >= 8| J["Batch Department: groups of 3"]
    J --> K["Good Morning Sent"]
```
