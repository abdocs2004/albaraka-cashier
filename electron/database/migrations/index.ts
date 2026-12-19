import { sql as initialSchema } from './001_initial_schema';

export interface Migration {
  version: number;
  name: string;
  sql: string;
}

/** Append new migrations here; never edit a migration that has shipped. */
export const migrations: Migration[] = [{ version: 1, name: 'initial_schema', sql: initialSchema }];
