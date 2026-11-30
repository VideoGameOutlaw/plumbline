/** Undo and redo over whole snapshots; documents are small enough that this is the simplest honest thing. */
export class History<T> {
  private past: T[] = [];
  private future: T[] = [];

  /** Records the state before a change. */
  push(before: T): void {
    this.past.push(before);
    if (this.past.length > 200) this.past.shift();
    this.future = [];
  }
  undo(now: T): T | undefined {
    const s = this.past.pop();
    if (s !== undefined) this.future.push(now);
    return s;
  }
  redo(now: T): T | undefined {
    const s = this.future.pop();
    if (s !== undefined) this.past.push(now);
    return s;
  }
  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }
  clear(): void { this.past = []; this.future = []; }
}
