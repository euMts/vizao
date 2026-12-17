export class RunCanceller {
  private readonly controllers = new Map<string, AbortController>();

  register(runId: string, controller: AbortController) {
    this.controllers.set(runId, controller);
  }

  abort(runId: string) {
    this.controllers.get(runId)?.abort();
  }

  forget(runId: string) {
    this.controllers.delete(runId);
  }
}
