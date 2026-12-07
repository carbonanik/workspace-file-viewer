import type {Adapter} from '../core/types';
import {SQLITE_EXTENSIONS} from '../core/sqlite';
// SQLite uses the shared registry/editor with a file-backed worker session.
export const databaseAdapter:Adapter={extensions:SQLITE_EXTENSIONS,async parse(){throw new Error('Open SQLite files with Workspace Viewer to use the file-backed, read-only database viewer.');}};
