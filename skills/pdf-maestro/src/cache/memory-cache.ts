import { type PipelineCache } from '../types.js';

export class MemoryPipelineCache implements PipelineCache {
  private readonly store = new Map<string, unknown>();

  public async get<T>(key: string): Promise<T | undefined> {
    return this.store.get(key) as T | undefined;
  }

  public async set<T>(key: string, value: T): Promise<void> {
    this.store.set(key, value);
  }
}
