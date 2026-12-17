import { useCallback, useEffect, useRef, useState } from "react";
import { isCurrentResponse, type AnalysisRequest, type AnalysisResponse } from "./analysis.js";
import type { StudioState } from "./state.js";

type Analysis = { readonly status: "pending" } | AnalysisResponse;

export function useAnalysis(initialState: StudioState) {
  const [analysis, setAnalysis] = useState<Analysis>({ status: "pending" });
  const initial = useRef(initialState);
  const worker = useRef<Worker | null>(null);
  const latestRequestId = useRef(0);
  const timer = useRef<number>();

  const workerError = useCallback(() => {
    setAnalysis({
      requestId: latestRequestId.current,
      status: "error",
      error: { field: "Analysis", message: "The analysis worker could not run. Reload Studio to try again." },
    });
  }, []);

  const request = useCallback((state: StudioState, delay = 0) => {
    const requestId = ++latestRequestId.current;
    window.clearTimeout(timer.current);
    setAnalysis({ status: "pending" });
    timer.current = window.setTimeout(() => {
      if (worker.current) worker.current.postMessage({ requestId, state } satisfies AnalysisRequest);
      else workerError();
    }, delay);
  }, [workerError]);

  useEffect(() => {
    let instance: Worker;
    try {
      instance = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    } catch {
      workerError();
      return;
    }
    worker.current = instance;
    instance.onmessage = (event: MessageEvent<AnalysisResponse>) => {
      if (isCurrentResponse(event.data, latestRequestId.current)) setAnalysis(event.data);
    };
    instance.onerror = () => {
      instance.terminate();
      worker.current = null;
      workerError();
    };
    request(initial.current);

    return () => {
      window.clearTimeout(timer.current);
      instance.terminate();
      worker.current = null;
    };
  }, [request, workerError]);

  return { analysis, request };
}
