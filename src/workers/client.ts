// Worker 客户端封装：重建任务串行化，Transferable 零拷贝
import type { ReconstructRequest, ReconstructResponse } from './reconstruction.worker';
import type { SurveyLeg } from '../core/types';

let worker: Worker | null = null;
let queue: {
  resolve: (r: ReconstructResponse) => void;
  reject: (e: Error) => void;
}[] = [];

function getWorker(): Worker {
  if (!worker) {
    worker = new Worker(new URL('./reconstruction.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (ev: MessageEvent<ReconstructResponse>) => {
      const job = queue.shift();
      if (job) job.resolve(ev.data);
    };
    worker.onerror = (ev) => {
      const job = queue.shift();
      if (job) job.reject(new Error(ev.message));
    };
  }
  return worker;
}

export function reconstruct(caveId: string, legs: SurveyLeg[]): Promise<ReconstructResponse> {
  return new Promise((resolve, reject) => {
    queue.push({ resolve, reject });
    const req: ReconstructRequest = { caveId, legs };
    getWorker().postMessage(req);
  });
}

export function disposeWorker(): void {
  worker?.terminate();
  worker = null;
  queue = [];
}
