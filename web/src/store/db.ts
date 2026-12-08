import Dexie, { type Table } from 'dexie';
import type { Assignment } from '../types';

export type StoredFile = { id: string; name: string; data: ArrayBuffer };

class HomeworkDB extends Dexie {
  assignments!: Table<Assignment, string>;
  files!: Table<StoredFile, string>;

  constructor() {
    super('homework-app');
    this.version(1).stores({
      assignments: 'id, updatedAt',
      files: 'id',
    });
  }
}

export const db = new HomeworkDB();

export async function deleteAssignment(a: Assignment) {
  await db.transaction('rw', db.assignments, db.files, async () => {
    await db.assignments.delete(a.id);
    await db.files.delete(a.fileId);
  });
}
