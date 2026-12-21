"use client";
import { bureauChannel } from "@/inngest/channels";
import { useRealtime } from "inngest/react";
import { useRef, useState } from "react";

const topics = ["status"] as const;

const GATES = [
  { id: "1", name: "Durable Checkpoint", note: "Receiving window" },
  { id: "2", name: "Weather Department", note: "Rain = rejection" },
  { id: "3", name: "Quote Bureau", note: "Non-negotiable quote" },
  { id: "4a", name: "Boss Initial Approval", note: "5 min timeout" },
  {
    id: "4b",
    name: "Boss Confirmation Approval",
    note: "2 min timeout, bounces back",
  },
  { id: "5", name: "Fan-out Verification", note: "3 departments in parallel" },
  { id: "12", name: "AI Enthusiasm Eval", note: "Below 8/10 → Rewrite Dept" },
];

const FETCH_TIMEOUT_MS = 8000;
const FALLBACK_DELAY_MS = 8000;

async function fetchWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs = FETCH_TIMEOUT_MS,
) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export default function Home() {
  const [status, setStatus] = useState("Idle — awaiting application");
  const [logs, setLogs] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);

  const [approvalStep, setApprovalStep] = useState<0 | 1 | 2>(0);
  const runCounter = useRef(0);
  const fallbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { messages, connectionStatus } = useRealtime({
    channel: bureauChannel,
    topics,
    token: async () => {
      const res = await fetch("/api/realtime-token");
      return res.json();
    },
  });

  const realtimeStatus = messages.byTopic.status?.data?.message;

  function addLog(entry: string) {
    setLogs((prev) => [
      ...prev,
      `[${new Date().toLocaleTimeString()}] ${entry}`,
    ]);
  }

  function clearFallback() {
    if (fallbackTimer.current) {
      clearTimeout(fallbackTimer.current);
      fallbackTimer.current = null;
    }
  }

  async function apply() {
    if (busy) return;
    clearFallback();
    setBusy(true);
    setApprovalStep(0);
    runCounter.current += 1;
    setStatus("Submitting application...");
    addLog("📋 Application submitted to the Bureau");

    try {
      const res = await fetchWithTimeout("/api/inngest/trigger", {
        method: "POST",
      });
      await res.text();

      if (res.ok) {
        setStatus("Submitted — entering approval pipeline");
        addLog("✅ Application received. Pipeline started.");

        const runAtSchedule = runCounter.current;
        fallbackTimer.current = setTimeout(() => {
          if (runCounter.current !== runAtSchedule) return;
          setStatus((prev) =>
            prev.includes("Submitted") || prev.includes("Submitting")
              ? "Gate 4a/12: Waiting for boss initial approval"
              : prev,
          );
        }, FALLBACK_DELAY_MS);
      } else {
        setStatus("Submission failed");
        addLog("❌ Trigger endpoint returned an error");
      }
    } catch (err) {
      const aborted = err instanceof DOMException && err.name === "AbortError";
      setStatus(aborted ? "Submission timed out" : "Network error");
      addLog(
        aborted
          ? "❌ Trigger request timed out"
          : "❌ Could not reach /api/inngest/trigger",
      );
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    if (actionBusy) return;
    if (approvalStep >= 2) return;
    setActionBusy(true);
    setApprovalStep((s) => (s === 0 ? 1 : 2));
    addLog(
      approvalStep === 0
        ? "👍 Boss pressed APPROVE (initial)"
        : "✅ Boss pressed CONFIRM (confirmation)",
    );
    try {
      const res = await fetchWithTimeout("/api/approve", { method: "POST" });
      await res.text();
    } catch {
      addLog("❌ Approval request failed");
    } finally {
      setActionBusy(false);
    }
  }

  async function reject() {
    if (actionBusy) return;

    if (isCompleted) {
      addLog(
        "🚫 Rejection is no longer accepted. The good morning has already been approved. Please do not call us.",
      );
      return;
    }

    setActionBusy(true);
    addLog("👎 Boss pressed REJECT");
    try {
      const res = await fetchWithTimeout("/api/reject", { method: "POST" });
      await res.text();
    } catch {
      addLog("❌ Reject request failed");
    } finally {
      setActionBusy(false);
    }
  }

  const displayStatus = realtimeStatus || status;
  const isConnected = connectionStatus === "open";

  const isWaitingForInitial =
    displayStatus?.includes("Waiting for boss initial") ||
    displayStatus?.includes("Waiting for boss INITIAL") ||
    displayStatus?.includes("Gate 4a/12: Waiting for boss");

  const isWaitingForConfirmation =
    displayStatus?.includes("CONFIRMATION approval") ||
    displayStatus?.includes("Waiting for boss confirmation");

  const isWaitingForBoss = isWaitingForInitial || isWaitingForConfirmation;

  const isCompleted =
    displayStatus?.includes("All gates passed") ||
    displayStatus?.includes("queued for batching") ||
    displayStatus?.includes("Good morning approved");

  const approveLabel = isWaitingForConfirmation
    ? "Boss Confirm"
    : "Boss Approve";

  const approveDisabled =
    busy || actionBusy || !isWaitingForBoss || approvalStep >= 2 || isCompleted;

  const rejectDisabled = busy || actionBusy || isCompleted;

  return (
    <main className="min-h-screen bg-[#0a0a0a] text-[#e5e5e5] font-mono">
      <div className="max-w-[820px] mx-auto px-6 py-12">
        <header className="mb-8">
          <h1 className="text-[28px] font-semibold tracking-tight m-0">
            Good Morning Approval Bureau
          </h1>
          <p className="text-[#888] mt-2 text-sm">
            One simple task. Twelve bureaucratic gates. Zero shortcuts.
          </p>
        </header>

        <section className="border border-[#262626] rounded-lg p-5 mb-6 bg-[#111]">
          <div className="flex gap-3 items-center mb-3">
            <span
              className={`w-2 h-2 rounded-full inline-block ${
                isConnected ? "bg-[#22c55e]" : "bg-[#eab308]"
              }`}
            />
            <span className="text-xs text-[#888]">
              Realtime: {isConnected ? "open" : "reconnecting..."}
            </span>
          </div>

          <p className="text-[13px] text-[#666] mb-2">Current gate</p>
          <p className="text-base m-0 text-[#fafafa] min-h-6 leading-relaxed">
            {displayStatus}
          </p>

          {isWaitingForBoss && (
            <div className="mt-4 p-3 bg-[#1a1a0a] border border-[#3a3a1a] rounded-md text-[13px] text-[#eab308] leading-relaxed">
              ⏳ Application #1234 is currently in queue position 1. Estimated
              wait: 5 minutes. The Boss is reviewing your application.
              {isWaitingForConfirmation &&
                " CONFIRMATION approval is required — click the same button again."}
            </div>
          )}

          {isCompleted && (
            <div className="mt-4 p-3 bg-[#0a1a0a] border border-[#1a3a1a] rounded-md text-[13px] text-[#22c55e] leading-relaxed">
              ✅ The good morning has been approved and queued for batching.
              Rejection is no longer accepted. Please do not call us. We will
              call you.
            </div>
          )}
        </section>

        <section className="border border-[#262626] rounded-lg p-4 mb-6 bg-[#0f0f0f]">
          <p className="text-xs text-[#666] mb-3">
            Bureau Directory — the 12 Gates
          </p>
          {GATES.map((gate) => (
            <div
              key={gate.id}
              className="flex justify-between py-1.5 border-b border-[#1a1a1a] text-[13px]"
            >
              <span className="text-[#e5e5e5]">
                Gate {gate.id}: {gate.name}
              </span>
              <span className="text-[#555] text-[11px]">{gate.note}</span>
            </div>
          ))}
        </section>

        <section className="flex gap-3 flex-wrap mb-6">
          <button
            onClick={apply}
            disabled={busy || !isConnected}
            className={`px-6 py-3 text-[15px] font-semibold rounded-md border-none font-mono ${
              busy || !isConnected
                ? "bg-[#333] text-[#888] cursor-not-allowed"
                : "bg-[#fafafa] text-[#0a0a0a] cursor-pointer"
            }`}
          >
            {busy ? "Submitting..." : "Apply for Good Morning"}
          </button>

          <button
            onClick={approve}
            disabled={approveDisabled}
            className={`px-6 py-3 text-[15px] font-semibold rounded-md border-none font-mono ${
              approveDisabled
                ? "bg-[#333] text-[#888] cursor-not-allowed"
                : "bg-[#16a34a] text-[#fafafa] cursor-pointer"
            }`}
          >
            {actionBusy ? "Sending..." : approveLabel}
          </button>

          <button
            onClick={reject}
            disabled={rejectDisabled}
            className={`px-6 py-3 text-[15px] font-semibold rounded-md border-none font-mono ${
              rejectDisabled
                ? "bg-[#333] text-[#888] cursor-not-allowed"
                : "bg-[#dc2626] text-[#fafafa] cursor-pointer"
            }`}
          >
            {actionBusy ? "Sending..." : "Boss Reject"}
          </button>
        </section>

        <section className="border border-[#262626] rounded-lg p-4 bg-[#0f0f0f] min-h-[120px]">
          <p className="text-xs text-[#666] mb-2.5">Bureau activity log</p>
          {logs.length === 0 ? (
            <p className="text-[13px] text-[#444] m-0">
              No activity yet. Click "Apply for Good Morning" to begin.
            </p>
          ) : (
            logs.map((log, i) => (
              <p
                key={i}
                className="text-[13px] text-[#a3a3a3] my-1 leading-relaxed"
              >
                {log}
              </p>
            ))
          )}
        </section>

        <footer className="mt-8 text-[11px] text-[#444]">
          Built with Inngest v4 · 12 primitives · 1 gloriously overengineered
          good morning
        </footer>
      </div>
    </main>
  );
}
