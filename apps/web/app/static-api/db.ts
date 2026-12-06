import type { DemoState } from "./records";

export type Table = keyof DemoState;
export type Row<TTable extends Table> = DemoState[TTable][number];

/**
 * The static demo's "database": the state, the clock every query reads "now" from, and
 * the only writes to the state - insert, update and delete by predicate, like the SQL the
 * API runs.
 */
export class StaticDb {
  constructor(
    readonly state: DemoState,
    private readonly clock: () => number = Date.now,
  ) {}

  now(): number {
    return this.clock();
  }

  nowIso(): string {
    return new Date(this.clock()).toISOString();
  }

  private rows<TTable extends Table>(table: TTable): Array<Row<TTable>> {
    return this.state[table];
  }

  insert<TTable extends Table>(table: TTable, row: Row<TTable>): Row<TTable> {
    this.rows(table).push(row);
    return row;
  }

  /** Applies `patch` to every matching row; returns how many rows changed */
  update<TTable extends Table>(table: TTable, match: (row: Row<TTable>) => boolean, patch: Partial<Row<TTable>>): number {
    return this.updateWith(table, match, () => patch);
  }

  /** Like update, with a patch computed from each row (UPDATE ... SET col = f(col)) */
  updateWith<TTable extends Table>(
    table: TTable,
    match: (row: Row<TTable>) => boolean,
    patchOf: (row: Row<TTable>) => Partial<Row<TTable>>,
  ): number {
    const matching = this.rows(table).filter(match);
    matching.forEach((row) => Object.assign(row, patchOf(row)));
    return matching.length;
  }

  /** Deletes every matching row and returns the deleted rows */
  remove<TTable extends Table>(table: TTable, match: (row: Row<TTable>) => boolean): Array<Row<TTable>> {
    const rows = this.rows(table);
    const removed = rows.filter(match);
    if (removed.length) rows.splice(0, rows.length, ...rows.filter((row) => !match(row)));
    return removed;
  }
}
