/// <reference lib="webworker" />

import { runAnalysis, type AnalysisRequest } from "./analysis.js";

declare const self: DedicatedWorkerGlobalScope;

self.addEventListener("message", (event: MessageEvent<AnalysisRequest>) => {
  self.postMessage(runAnalysis(event.data));
});
