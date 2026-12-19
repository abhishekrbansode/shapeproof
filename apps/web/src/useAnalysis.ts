import { useCallback, useEffect, useRef, useState } from "react";
import { isCurrentResponse, type AnalysisRequest, type AnalysisResponse } from "./analysis.js";
import type { StudioState } from "./state.js";
import type { UnifiedAnalysisReport } from "@shapeproof/core";

type Analysis = { readonly status: "pending"; readonly report?: UnifiedAnalysisReport } | AnalysisResponse;

export function useAnalysis(initialState: StudioState) {
  const [analysis, setAnalysis] = useState<Analysis>({ status: "pending" });
  const initial = useRef(initialState);
  const worker = useRef<Worker | null>(null);
  const inFlight = useRef<number | null>(null);
  const latestRequestId = useRef(0);
  const timer = useRef<number>();

  const stopWorker = useCallback(() => {
    worker.current?.terminate();
    worker.current = null;
    inFlight.current = null;
  }, []);

  const workerError = useCallback((requestId: number | null) => {
    stopWorker();
    if (requestId !== latestRequestId.current) return;
    setAnalysis({
      requestId,
      status: "error",
      error: { field: "Analysis", message: "The analysis worker could not run. Reload Studio to try again." },
    });
  }, [stopWorker]);

  const createWorker = useCallback(() => {
    const instance = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.current = instance;
    instance.onmessage = (event: MessageEvent<AnalysisResponse>) => {
      if (worker.current !== instance || event.data.requestId !== inFlight.current) return;
      inFlight.current = null;
      if (isCurrentResponse(event.data, latestRequestId.current)) setAnalysis(event.data);
    };
    instance.onerror = () => {
      if (worker.current === instance) workerError(inFlight.current);
    };
    return instance;
  }, [workerError]);

  const request = useCallback((state: StudioState, delay = 0) => {
    const requestId = ++latestRequestId.current;
    window.clearTimeout(timer.current);
    setAnalysis(previous => previous.status !== "error" && previous.report
      ? { status: "pending", report: previous.report }
      : { status: "pending" });
    timer.current = window.setTimeout(() => {
      if (inFlight.current !== null) stopWorker();
      try {
        const instance = worker.current ?? createWorker();
        inFlight.current = requestId;
        instance.postMessage({ requestId, state } satisfies AnalysisRequest);
      } catch {
        workerError(requestId);
      }
    }, delay);
  }, [createWorker, stopWorker, workerError]);

  useEffect(() => {
    request(initial.current);

    return () => {
      window.clearTimeout(timer.current);
      stopWorker();
    };
  }, [request, stopWorker]);

  return { analysis, request };
}
