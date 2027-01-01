export class SettingsCache<T> {
  private readonly values = new Map<string, T>();

  set(id: string, settings: T): void {
    this.values.set(id, settings);
  }

  get(id: string): T | undefined {
    return this.values.get(id);
  }

  delete(id: string): void {
    this.values.delete(id);
  }

  clear(): void {
    this.values.clear();
  }
}
