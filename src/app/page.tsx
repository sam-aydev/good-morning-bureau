"use client";
import { bureauChannel } from "@/inngest/channels";
import { useRealtime } from "inngest/react";
import { useEffect, useRef, useState } from "react";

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
const APPROVAL_COOLDOWN_MS = 3000;
const RESET_COOLDOWN_MS = 4000;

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

function extractGateOrder(msg: string | undefined): number {
  if (!msg) return 0;
  const match = msg.match(/Gate (\d+)/);
  return match ? parseInt(match[1], 10) : 0;
}

export default function Home() {
  const [status, setStatus] = useState("Idle - awaiting application");
  const [logs, setLogs] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [hasConnected, setHasConnected] = useState(false);
  const [currentRunId, setCurrentRunId] = useState<string | null>(null);
  const [cooldownActive, setCooldownActive] = useState(false);
  const [resetCooldown, setResetCooldown] = useState(false);

  const [approvalStep, setApprovalStep] = useState<0 | 1 | 2>(0);
  const runCounter = useRef(0);
  const runStartedAt = useRef<number>(0);
  const lastGateOrder = useRef<number>(0);
  const cooldownTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const { messages, connectionStatus } = useRealtime({
    channel: bureauChannel,
    topics,
    token: async () => {
      const res = await fetch("/api/realtime-token");
      return res.json();
    },
  });

  useEffect(() => {
    if (connectionStatus === "open") setHasConnected(true);
  }, [connectionStatus]);

  const statusMessage = messages.byTopic.status;
  const lastMessageAt =
    statusMessage && statusMessage.kind === "data"
      ? statusMessage.createdAt.getTime()
      : undefined;
  const messageText =
    lastMessageAt && lastMessageAt >= runStartedAt.current
      ? statusMessage?.data?.message
      : undefined;

  const messageOrder = extractGateOrder(messageText);

  // Terminal messages (completion, rejection, cancellation) don't contain a
  // gate number. Accept them unconditionally so the UI doesn't fall back to
  // the stale "Submitted" status.
  const isTerminalMessage =
    messageText &&
    (messageText.includes("All gates passed") ||
      messageText.includes("queued for batching") ||
      messageText.includes("Good morning approved") ||
      messageText.includes("REJECTED") ||
      messageText.includes("Rainy day") ||
      messageText.includes("CANCELLED") ||
      messageText.includes("Unresolved Matters") ||
      messageText.includes("Rewrite Department") ||
      messageText.includes("Review Board") ||
      messageText.includes("timeout"));

  const realtimeStatus =
    messageText && (isTerminalMessage || messageOrder >= lastGateOrder.current)
      ? messageText
      : undefined;

  useEffect(() => {
    if (isTerminalMessage) {
      lastGateOrder.current = 999;
    } else if (messageOrder > lastGateOrder.current) {
      lastGateOrder.current = messageOrder;
    }
  }, [messageOrder, isTerminalMessage]);

  function addLog(entry: string) {
    setLogs((prev) => [
      ...prev,
      `[${new Date().toLocaleTimeString()}] ${entry}`,
    ]);
  }

  function clearCooldown() {
    if (cooldownTimer.current) {
      clearTimeout(cooldownTimer.current);
      cooldownTimer.current = null;
    }
    setCooldownActive(false);
  }

  async function reset() {
    if (busy || actionBusy) return;

    let cancelled = false;
    if (currentRunId) {
      try {
        const cancelRes = await fetchWithTimeout("/api/cancel", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ runId: currentRunId }),
        });
        const cancelData = await cancelRes.json().catch(() => ({}));
        cancelled = cancelData.ok === true;
      } catch {
        // Ignore cancel failures; still reset local UI
      }
    }

    clearCooldown();
    setStatus("Idle - awaiting application");
    setLogs([]);
    setApprovalStep(0);
    setCurrentRunId(null);
    runCounter.current += 1;
    runStartedAt.current = Date.now();
    lastGateOrder.current = 0;

    // Wait for Inngest to free the concurrency slot and debounce window
    setResetCooldown(true);
    setTimeout(() => setResetCooldown(false), RESET_COOLDOWN_MS);

    addLog(
      cancelled
        ? "🔄 Bureau reset. Running workflow CANCELLED. Ready for a new application."
        : "🔄 Bureau reset. Ready for a new application.",
    );
  }

  async function apply() {
    if (busy) return;
    clearCooldown();
    setBusy(true);
    setApprovalStep(0);
    setCurrentRunId(null);
    runCounter.current += 1;
    runStartedAt.current = Date.now();
    lastGateOrder.current = 0;
    setStatus("Submitting application...");
    addLog("📋 Application submitted to the Bureau");

    try {
      const res = await fetchWithTimeout("/api/inngest/trigger", {
        method: "POST",
      });
      const data = await res.json().catch(() => ({}));

      if (res.ok) {
        if (data.runId) setCurrentRunId(data.runId);
        setStatus("Submitted - entering approval pipeline");
        addLog("✅ Application received. Pipeline started.");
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

    // After the first approval, wait 3s before allowing the confirmation click.
    if (approvalStep === 0) {
      setCooldownActive(true);
      cooldownTimer.current = setTimeout(() => {
        setCooldownActive(false);
        cooldownTimer.current = null;
      }, APPROVAL_COOLDOWN_MS);
    }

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

    if (isRejected) {
      addLog(
        "🚫 Application already rejected. Please click 'Apply for Good Morning' to submit a new application.",
      );
      return;
    }

    setActionBusy(true);
    addLog("👎 Boss pressed REJECT");
    try {
      const res = await fetchWithTimeout("/api/reject", { method: "POST" });
      await res.text();

      runStartedAt.current = Date.now();
      setStatus(
        "Gate 4/12: Application CANCELLED by Boss. The archive is not accessible. Please do not call us. We will call you.",
      );
    } catch {
      addLog("❌ Reject request failed");
    } finally {
      setActionBusy(false);
    }
  }

  // ============================================================
  // LOADING GATE - only on initial connection
  // ============================================================
  if (!hasConnected) {
    return (
      <main className="min-h-screen bg-[#0a0a0a] text-[#e5e5e5] font-mono flex items-center justify-center px-4">
        <div className="text-center max-w-sm">
          <div className="w-12 h-12 rounded-full border-2 border-[#fafafa] flex items-center justify-center text-[11px] font-bold mx-auto mb-5 sm:mb-6">
            GM
          </div>
          <h1 className="text-lg sm:text-xl font-semibold tracking-tight m-0 mb-2">
            Good Morning Approval Bureau
          </h1>
          <p className="text-[#888] text-sm m-0 mb-6">
            Initializing secure channel to the Bureau...
          </p>
          <div className="flex items-center justify-center gap-3">
            <span className="relative flex h-2 w-2">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#eab308] opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-[#eab308]" />
            </span>
            <span className="text-xs text-[#555]">
              Realtime: {connectionStatus}
            </span>
          </div>
          <p className="text-[10px] text-[#333] mt-8 leading-relaxed">
            Your application cannot be processed until the Bureau's secure
            channel is established. Please wait. Please do not call us. We will
            call you.
          </p>
        </div>
      </main>
    );
  }

  // ============================================================
  // FULL BUREAU UI
  // ============================================================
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

  const isRejected =
    displayStatus?.includes("REJECTED") ||
    displayStatus?.includes("Rainy day") ||
    displayStatus?.includes("timeout") ||
    displayStatus?.includes("Unresolved Matters") ||
    displayStatus?.includes("Rewrite Department") ||
    displayStatus?.includes("Review Board") ||
    displayStatus?.includes("CANCELLED");

  const isRunInProgress =
    !isRejected &&
    (displayStatus?.includes("Gate 1/") ||
      displayStatus?.includes("Gate 2/") ||
      displayStatus?.includes("Gate 3/") ||
      displayStatus?.includes("Gate 4a/") ||
      displayStatus?.includes("Gate 4b/") ||
      displayStatus?.includes("Gate 5/") ||
      displayStatus?.includes("Gate 12/") ||
      displayStatus?.includes("Submitted") ||
      displayStatus?.includes("Submitting"));

  const currentGateId = (() => {
    const match = displayStatus?.match(/Gate (\d+[ab]?)\//);
    return match ? match[1] : null;
  })();

  const approveLabel = isWaitingForConfirmation
    ? "Boss Confirm"
    : "Boss Approve";

  const applyDisabled =
    busy || !isConnected || isRunInProgress || resetCooldown;
  const approveDisabled =
    busy ||
    actionBusy ||
    !isWaitingForBoss ||
    approvalStep >= 2 ||
    isCompleted ||
    cooldownActive;
  const rejectDisabled =
    busy || actionBusy || isCompleted || isRejected || !isWaitingForBoss;
  const hasErrorState =
    displayStatus?.includes("failed") ||
    displayStatus?.includes("error") ||
    displayStatus?.includes("timed out");

  const resetDisabled =
    busy ||
    actionBusy ||
    (!currentRunId &&
      !isRunInProgress &&
      !isCompleted &&
      !isRejected &&
      !hasErrorState);

  return (
    <main className="min-h-screen bg-[#0a0a0a] text-[#e5e5e5] font-mono relative overflow-hidden">
      <div
        className="absolute inset-0 pointer-events-none opacity-[0.03]"
        style={{
          backgroundImage:
            "linear-gradient(#fff 1px, transparent 1px), linear-gradient(90deg, #fff 1px, transparent 1px)",
          backgroundSize: "40px 40px",
        }}
      />

      <div className="relative max-w-[860px] mx-auto px-4 sm:px-6 py-6 sm:py-12">
        <header className="mb-6 sm:mb-10">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-full border-2 border-[#fafafa] flex items-center justify-center text-[9px] sm:text-[10px] font-bold shrink-0">
              GM
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl md:text-[32px] font-semibold tracking-tight m-0 leading-tight">
                Good Morning Approval Bureau
              </h1>
              <p className="text-[#888] mt-1 sm:mt-1.5 text-xs sm:text-sm">
                One simple task. Twelve bureaucratic gates. Zero shortcuts.
              </p>
            </div>
          </div>
        </header>

        {/* Current Gate Card */}
        <section
          className={`border rounded-lg p-4 sm:p-6 mb-4 sm:mb-6 bg-[#111] transition-all duration-500 ${
            isRejected
              ? "border-[#dc2626]/40"
              : isCompleted
                ? "border-[#22c55e]/40"
                : isWaitingForBoss
                  ? "border-[#eab308]/40"
                  : "border-[#262626]"
          }`}
        >
          <div className="flex gap-2 sm:gap-3 items-center mb-3 sm:mb-4 flex-wrap">
            <span
              className={`w-2 h-2 rounded-full inline-block shrink-0 ${
                isConnected ? "bg-[#22c55e]" : "bg-[#eab308] animate-pulse"
              }`}
            />
            <span className="text-[11px] sm:text-xs text-[#888]">
              Realtime: {isConnected ? "open" : "reconnecting..."}
            </span>
            {isConnected && (
              <span className="text-[10px] text-[#444] ml-auto">
                Application #1234
              </span>
            )}
          </div>

          <p className="text-[11px] sm:text-[13px] text-[#666] mb-2 uppercase tracking-wider">
            Current gate
          </p>
          <p
            className={`text-sm sm:text-base md:text-lg m-0 min-h-6 sm:min-h-7 leading-relaxed break-words ${
              isRejected
                ? "text-[#f87171]"
                : isCompleted
                  ? "text-[#22c55e]"
                  : isWaitingForBoss
                    ? "text-[#eab308]"
                    : "text-[#fafafa]"
            }`}
          >
            {displayStatus}
          </p>

          {isWaitingForBoss && (
            <div className="mt-3 sm:mt-4 p-3 sm:p-4 bg-[#1a1a0a] border border-[#3a3a1a] rounded-md text-[12px] sm:text-[13px] text-[#eab308] leading-relaxed">
              <div className="flex items-center gap-2 mb-2">
                <span className="relative flex h-2 w-2 shrink-0">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-[#eab308] opacity-75" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-[#eab308]" />
                </span>
                <span className="font-semibold">
                  Application #1234 is currently in queue position 1
                </span>
              </div>
              <p className="m-0">
                Estimated wait: 5 minutes. The Boss is reviewing your
                application.
                {isWaitingForConfirmation &&
                  " CONFIRMATION approval is required - click the same button again."}
              </p>
            </div>
          )}

          {isCompleted && (
            <div className="mt-3 sm:mt-4 p-3 sm:p-4 bg-[#0a1a0a] border border-[#1a3a1a] rounded-md text-[12px] sm:text-[13px] text-[#22c55e] leading-relaxed">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-base">✅</span>
                <span className="font-semibold">Application Approved</span>
              </div>
              <p className="m-0">
                The good morning has been approved and queued for batching.
                Rejection is no longer accepted. Please do not call us. We will
                call you.
              </p>
            </div>
          )}

          {isRejected && (
            <div className="mt-3 sm:mt-4 p-3 sm:p-4 bg-[#1a0a0a] border border-[#3a1a1a] rounded-md text-[12px] sm:text-[13px] text-[#f87171] leading-relaxed">
              <div className="flex items-center gap-2 mb-2">
                <span className="text-base">🚫</span>
                <span className="font-semibold">Application Rejected</span>
              </div>
              <p className="m-0">
                Your application has been placed in the pending queue. Estimated
                processing time: 3-5 business days. Please do not call us. We
                will call you.
              </p>
            </div>
          )}
        </section>

        {/* Bureau Directory */}
        <section className="border border-[#262626] rounded-lg p-4 sm:p-5 mb-4 sm:mb-6 bg-[#0f0f0f]">
          <div className="flex items-center justify-between mb-3 sm:mb-4 flex-wrap gap-2">
            <p className="text-[11px] sm:text-xs text-[#666] uppercase tracking-wider m-0">
              Bureau Directory - the 12 Gates
            </p>
            {currentGateId && (
              <span className="text-[10px] text-[#eab308] border border-[#eab308]/30 rounded px-2 py-0.5">
                Currently at Gate {currentGateId}
              </span>
            )}
          </div>
          {GATES.map((gate) => {
            const isActive = currentGateId === gate.id;
            return (
              <div
                key={gate.id}
                className={`flex flex-col sm:flex-row sm:justify-between sm:items-center py-2 border-b border-[#1a1a1a] text-[12px] sm:text-[13px] transition-colors duration-300 ${
                  isActive ? "bg-[#1a1a0a] -mx-2 px-2 rounded" : ""
                }`}
              >
                <span
                  className={
                    isActive ? "text-[#eab308] font-medium" : "text-[#e5e5e5]"
                  }
                >
                  Gate {gate.id}: {gate.name}
                </span>
                <span
                  className={`text-[10px] sm:text-[11px] sm:text-right mt-0.5 sm:mt-0 ${
                    isActive ? "text-[#eab308]" : "text-[#555]"
                  }`}
                >
                  {gate.note}
                </span>
              </div>
            );
          })}
        </section>

        {/* Action buttons */}
        <section className="flex flex-col sm:flex-row gap-2 sm:gap-3 mb-4 sm:mb-6">
          <button
            onClick={apply}
            disabled={applyDisabled}
            className={`w-full sm:w-auto px-4 sm:px-6 py-3 text-sm sm:text-[15px] font-semibold rounded-md border-none font-mono transition-all duration-200 ${
              applyDisabled
                ? "bg-[#333] text-[#888] cursor-not-allowed"
                : "bg-[#fafafa] text-[#0a0a0a] cursor-pointer hover:bg-white active:scale-95"
            }`}
          >
            {busy
              ? "Submitting..."
              : resetCooldown
                ? "Please wait..."
                : "Apply for Good Morning"}
          </button>

          <button
            onClick={approve}
            disabled={approveDisabled}
            className={`w-full sm:w-auto px-4 sm:px-6 py-3 text-sm sm:text-[15px] font-semibold rounded-md border-none font-mono transition-all duration-200 ${
              approveDisabled
                ? "bg-[#333] text-[#888] cursor-not-allowed"
                : "bg-[#16a34a] text-[#fafafa] cursor-pointer hover:bg-[#15803d] active:scale-95"
            }`}
          >
            {actionBusy
              ? "Sending..."
              : cooldownActive
                ? "Please wait..."
                : approveLabel}
          </button>

          <button
            onClick={reject}
            disabled={rejectDisabled}
            className={`w-full sm:w-auto px-4 sm:px-6 py-3 text-sm sm:text-[15px] font-semibold rounded-md border-none font-mono transition-all duration-200 ${
              rejectDisabled
                ? "bg-[#333] text-[#888] cursor-not-allowed"
                : "bg-[#dc2626] text-[#fafafa] cursor-pointer hover:bg-[#b91c1c] active:scale-95"
            }`}
          >
            {actionBusy ? "Sending..." : "Boss Reject"}
          </button>

          <button
            onClick={reset}
            disabled={resetDisabled}
            className={`w-full sm:w-auto px-4 sm:px-6 py-3 text-sm sm:text-[15px] font-semibold rounded-md border-none font-mono transition-all duration-200 ${
              resetDisabled
                ? "bg-[#333] text-[#888] cursor-not-allowed"
                : "bg-[#444] text-[#e5e5e5] cursor-pointer hover:bg-[#555] active:scale-95"
            }`}
          >
            Reset Bureau
          </button>
        </section>

        {/* Activity log */}
        <section className="border border-[#262626] rounded-lg p-4 sm:p-5 bg-[#0f0f0f] min-h-[120px] sm:min-h-[140px]">
          <p className="text-[11px] sm:text-xs text-[#666] uppercase tracking-wider mb-2 sm:mb-3">
            Bureau activity log
          </p>
          {logs.length === 0 ? (
            <p className="text-[12px] sm:text-[13px] text-[#444] m-0">
              No activity yet. Click "Apply for Good Morning" to begin.
            </p>
          ) : (
            <div className="space-y-1">
              {logs.map((log, i) => (
                <p
                  key={i}
                  className="text-[12px] sm:text-[13px] text-[#a3a3a3] my-1 leading-relaxed break-words"
                >
                  {log}
                </p>
              ))}
            </div>
          )}
        </section>

        <footer className="mt-6 sm:mt-10 text-[10px] sm:text-[11px] text-[#444] flex flex-col sm:flex-row sm:justify-between sm:items-center gap-2">
          <span>
            Built with Inngest v4 · 12 primitives · 1 gloriously overengineered
            good morning
          </span>
          <span className="text-[#333]">
            Bureau Charter · Est. {new Date().getFullYear()}
          </span>
        </footer>
      </div>
    </main>
  );
}
