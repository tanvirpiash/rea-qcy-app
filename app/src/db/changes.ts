/**
 * One feed of table changes for every live query. SQLite's update hook fires per row, before the
 * commit, so a read straight after it would still see the old snapshot and nothing would ever
 * trigger another. While a write runs, tables only collect here. They go out when it ends, and
 * a rollback is covered too: the screen re-reads and finds nothing changed. An event that crosses
 * the bridge after its write has ended passes straight through.
 */

import { ALL_TABLES, type SubscribeTables, type TableListener } from "./live";

export interface ChangeFeedDeps {
  /** The native source, kept only while someone listens: with none it sends no events at all. */
  connect: SubscribeTables;
  writing(): boolean;
}

export class ChangeFeed {
  private readonly listeners = new Set<TableListener>();
  private readonly waiting = new Set<string>();
  private source: { remove(): void } | null = null;

  constructor(private readonly deps: ChangeFeedDeps) {}

  private emit(table: string) {
    // A copy: a listener can start or stop another query while this runs.
    for (const listener of Array.from(this.listeners)) listener(table);
  }

  private readonly onTable = (table: string) => {
    if (this.deps.writing()) this.waiting.add(table);
    else this.emit(table);
  };

  subscribe: SubscribeTables = (listener) => {
    this.listeners.add(listener);
    this.source ??= this.deps.connect(this.onTable);
    return {
      remove: () => {
        this.listeners.delete(listener);
        if (this.listeners.size > 0) return;
        this.source?.remove();
        this.source = null;
        this.waiting.clear();
      },
    };
  };

  /** A write ended. */
  settled(): void {
    const tables = [...this.waiting];
    this.waiting.clear();
    for (const table of tables) this.emit(table);
  }

  /** The database file was replaced, which sends no row events. */
  everything(): void {
    this.waiting.clear();
    this.emit(ALL_TABLES);
  }
}
