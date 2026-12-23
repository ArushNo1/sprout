// Stand-in for the `cloudflare:workers` module when tests run in Node.
export class WorkerEntrypoint<Env = unknown> {
  constructor(
    public ctx: ExecutionContext,
    public env: Env,
  ) {}
}
