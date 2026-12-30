import { app } from 'electron';
import path from 'path';
import fs from 'fs/promises';

export interface VaultStatus {
  exists: boolean;
  vaultPath: string;
  lastSavedAt?: number;
  appVersion?: string;
  schemaVersion?: number;
  totalRecords?: number;
  snapshotCount: number;
}

export class PersistentVaultService {
  private getVaultDir(): string {
    try {
      const docs = app.getPath('documents');
      return path.join(docs, 'HotelERP_Vault');
    } catch {
      return path.join(app.getPath('userData'), 'HotelERP_Vault');
    }
  }

  private getSnapshotsDir(): string {
    return path.join(this.getVaultDir(), 'snapshots');
  }

  private getPrimaryVaultFilePath(): string {
    return path.join(this.getVaultDir(), 'vault.primary.json');
  }

  private async ensureDirs(): Promise<void> {
    await fs.mkdir(this.getVaultDir(), { recursive: true });
    await fs.mkdir(this.getSnapshotsDir(), { recursive: true });
  }

  /**
   * Atomically writes the primary vault file using a .tmp write + rename
   * so an unexpected power outage or crash never corrupts the existing vault.
   */
  async writeVault(jsonPayload: string): Promise<{ ok: boolean; path: string; error?: string }> {
    try {
      await this.ensureDirs();
      const targetPath = this.getPrimaryVaultFilePath();
      const tempPath = `${targetPath}.tmp`;

      await fs.writeFile(tempPath, jsonPayload, 'utf-8');
      await fs.rename(tempPath, targetPath);

      return { ok: true, path: targetPath };
    } catch (error: any) {
      console.error('[PersistentVault] Failed to write primary vault:', error);
      return { ok: false, path: this.getPrimaryVaultFilePath(), error: error?.message || 'Write failed' };
    }
  }

  /**
   * Reads the primary vault JSON if it exists.
   */
  async readVault(): Promise<string | null> {
    try {
      const targetPath = this.getPrimaryVaultFilePath();
      const content = await fs.readFile(targetPath, 'utf-8');
      return content;
    } catch {
      return null;
    }
  }

  /**
   * Creates a versioned, immutable snapshot before app updates or DB schema upgrades.
   * Keeps the 25 most recent snapshots automatically.
   */
  async createSnapshot(jsonPayload: string, tag: string = 'auto'): Promise<{ ok: boolean; snapshotPath?: string }> {
    try {
      await this.ensureDirs();
      const safeTag = tag.replace(/[^a-zA-Z0-9_-]/g, '_');
      const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
      const appVersion = app.getVersion();
      const filename = `vault_v${appVersion}_${safeTag}_${timestamp}.json`;
      const snapshotPath = path.join(this.getSnapshotsDir(), filename);

      await fs.writeFile(snapshotPath, jsonPayload, 'utf-8');
      // Also update primary vault
      await this.writeVault(jsonPayload);

      // Rotate older snapshots (keep last 25)
      const files = await fs.readdir(this.getSnapshotsDir());
      const snaps = files.filter(f => f.startsWith('vault_') && f.endsWith('.json')).sort();
      const MAX_SNAPSHOTS = 25;
      if (snaps.length > MAX_SNAPSHOTS) {
        const toRemove = snaps.slice(0, snaps.length - MAX_SNAPSHOTS);
        for (const oldFile of toRemove) {
          await fs.unlink(path.join(this.getSnapshotsDir(), oldFile)).catch(() => {});
        }
      }

      return { ok: true, snapshotPath };
    } catch (error) {
      console.error('[PersistentVault] Snapshot creation failed:', error);
      return { ok: false };
    }
  }

  /**
   * Returns metadata about the current external vault and available snapshots.
   */
  async getStatus(): Promise<VaultStatus> {
    const vaultPath = this.getPrimaryVaultFilePath();
    let snapshotCount = 0;
    try {
      await this.ensureDirs();
      const files = await fs.readdir(this.getSnapshotsDir());
      snapshotCount = files.filter(f => f.startsWith('vault_') && f.endsWith('.json')).length;
    } catch {
      // ignore
    }

    try {
      const raw = await fs.readFile(vaultPath, 'utf-8');
      const parsed = JSON.parse(raw);
      let totalRecords = 0;
      for (const key of Object.keys(parsed)) {
        if (Array.isArray(parsed[key])) {
          totalRecords += parsed[key].length;
        }
      }
      return {
        exists: true,
        vaultPath,
        lastSavedAt: parsed.timestamp,
        appVersion: parsed.appVersion || parsed.version,
        schemaVersion: parsed.schemaVersion || 27,
        totalRecords,
        snapshotCount,
      };
    } catch {
      return {
        exists: false,
        vaultPath,
        snapshotCount,
      };
    }
  }
}
