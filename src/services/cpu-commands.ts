export type CpuReaderCommand = "start-cpu" | "stop-cpu" | "install-cpu" | "remove-cpu";

const COMMANDS = new Set<CpuReaderCommand>(["start-cpu", "stop-cpu", "install-cpu", "remove-cpu"]);

export function isCpuReaderCommand(value: string): value is CpuReaderCommand {
  return COMMANDS.has(value as CpuReaderCommand);
}

/** Keep every command issued while the helper is restarting, in order. */
export class CpuCommandQueue {
  private pending: CpuReaderCommand[] = [];

  enqueue(command: CpuReaderCommand): void {
    if (this.pending[this.pending.length - 1] === command) return;
    this.pending.push(command);
  }

  get size(): number {
    return this.pending.length;
  }

  peek(): readonly CpuReaderCommand[] {
    return this.pending;
  }

  flush(write: (command: CpuReaderCommand) => boolean): void {
    while (this.pending.length > 0) {
      const command = this.pending[0];
      if (!write(command)) return;
      this.pending.shift();
    }
  }

  clear(): void {
    this.pending.length = 0;
  }
}
