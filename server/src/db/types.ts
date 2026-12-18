export interface QueryResult<T = Record<string, unknown>> {
  rows: T[];
  rowCount: number | null;
}

export interface Queryable {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<QueryResult<T>>;
}

export interface DbClient extends Queryable {
  release(): void;
}

export interface DbPool extends Queryable {
  connect(): Promise<DbClient>;
  end(): Promise<void>;
}
