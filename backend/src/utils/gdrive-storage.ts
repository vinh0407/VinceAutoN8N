import fs from 'fs';
import path from 'path';
import axios from 'axios';
import { globalWorkflowStore } from '../storage/store.js';
import { globalMMOVault } from '../storage/mmo-vault.js';
import { globalAccountsStore } from '../storage/accounts-store.js';

export type DriveVideoFolder = 'Video_Goc' | 'Video_Da_Chinh_Sua' | 'Video_Nen_Podcast';

export interface IDriveUploadResult {
  uploaded: boolean;
  fileId?: string;
  fileUrl?: string;
  folderUrl?: string;
  method?: 'drive-api-v3' | 'apps-script' | 'skipped';
  note?: string;
}

export interface IChinaVideoDriveConfig {
  rootFolderId: string;
  rootFolderUrl: string;
  rawFolderId: string;
  rawFolderUrl: string;
  editedFolderId: string;
  editedFolderUrl: string;
}

const DEFAULT_DRIVE_CONFIG: IChinaVideoDriveConfig = {
  rootFolderId: process.env.GDRIVE_CHINAVIDEO_ROOT_ID || '1hqhCVZ1MOq-ZUhWJVB6OaCw6wsPcm7FS',
  rootFolderUrl: process.env.GDRIVE_CHINAVIDEO_ROOT_URL || 'https://drive.google.com/drive/folders/1hqhCVZ1MOq-ZUhWJVB6OaCw6wsPcm7FS',
  rawFolderId: process.env.GDRIVE_CHINAVIDEO_RAW_ID || '1Go5_t8pfMvmlTSh6lmPzo5KGYETPGNbf',
  rawFolderUrl: process.env.GDRIVE_CHINAVIDEO_RAW_URL || 'https://drive.google.com/drive/folders/1Go5_t8pfMvmlTSh6lmPzo5KGYETPGNbf',
  editedFolderId: process.env.GDRIVE_CHINAVIDEO_EDITED_ID || '1nG9pAcd5_yGUJYi9BGD4hs-T6d1tf0_0',
  editedFolderUrl: process.env.GDRIVE_CHINAVIDEO_EDITED_URL || 'https://drive.google.com/drive/folders/1nG9pAcd5_yGUJYi9BGD4hs-T6d1tf0_0',
};

function configPath(): string {
  return path.join(globalWorkflowStore.getDataDir(), 'gdrive-chinavideo.json');
}

export function getChinaVideoDriveConfig(): IChinaVideoDriveConfig {
  try {
    const p = configPath();
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
      return { ...DEFAULT_DRIVE_CONFIG, ...parsed };
    }
  } catch {
    // ignore
  }
  return { ...DEFAULT_DRIVE_CONFIG };
}

export function saveChinaVideoDriveConfig(patch: Partial<IChinaVideoDriveConfig>): IChinaVideoDriveConfig {
  const next = { ...getChinaVideoDriveConfig(), ...patch };
  const p = configPath();
  const dir = path.dirname(p);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(p, JSON.stringify(next, null, 2));
  return next;
}

/**
 * Upload a video file to Google Drive under ChinaVideo/Video_Goc or ChinaVideo/Video_Da_Chinh_Sua
 * to keep local PC & Render disk lightweight.
 */
export async function uploadVideoToGoogleDrive(
  filePath: string,
  subfolder: DriveVideoFolder,
  displayName?: string
): Promise<IDriveUploadResult> {
  if (!fs.existsSync(filePath)) return { uploaded: false, method: 'skipped', note: 'File không tồn tại' };

  const cfg = getChinaVideoDriveConfig();
  const targetFolderId = subfolder === 'Video_Goc' ? cfg.rawFolderId : cfg.editedFolderId;
  const targetFolderUrl = (subfolder === 'Video_Goc' ? cfg.rawFolderUrl : cfg.editedFolderUrl) || cfg.rootFolderUrl;
  const fileName = displayName || path.basename(filePath);
  const sizeBytes = fs.statSync(filePath).size;

  // Priority 1: Direct Google Drive REST API v3 (if OAuth ya29... token is available)
  const creds = globalWorkflowStore.getCredentials() || {};
  const googleAcc = globalAccountsStore.getDefaultByPlatform('google');
  const accessToken = String(
    creds.GOOGLE_DRIVE_ACCESS_TOKEN ||
      process.env.GOOGLE_DRIVE_ACCESS_TOKEN ||
      googleAcc?.token ||
      ''
  ).trim();

  if (accessToken.startsWith('ya29.')) {
    try {
      const boundary = 'vince_gdrive_boundary_2026';
      const meta = JSON.stringify({
        name: fileName,
        mimeType: 'video/mp4',
        ...(targetFolderId ? { parents: [targetFolderId] } : {}),
      });
      const fileBuf = fs.readFileSync(filePath);
      const multipartBody = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n`),
        Buffer.from(`--${boundary}\r\nContent-Type: video/mp4\r\n\r\n`),
        fileBuf,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);

      const res = await axios.post(
        'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,webViewLink',
        multipartBody,
        {
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': `multipart/related; boundary=${boundary}`,
          },
          timeout: 120000,
          maxBodyLength: Infinity,
          maxContentLength: Infinity,
        }
      );
      const fileId = String(res.data?.id || '');
      const fileUrl = String(res.data?.webViewLink || (fileId ? `https://drive.google.com/file/d/${fileId}/view` : ''));
      if (fileId) {
        return { uploaded: true, fileId, fileUrl, folderUrl: targetFolderUrl, method: 'drive-api-v3' };
      }
    } catch (err: any) {
      console.warn(`[GDrive] Drive API v3 upload failed: ${err?.message}`);
    }
  }

  // Priority 2: Permanent Google Apps Script Web App (supports files <= 25MB cleanly without OAuth expiry!)
  const appsScriptUrl = globalMMOVault.read().appsScriptWebhookUrl;
  if (appsScriptUrl && appsScriptUrl.startsWith('http') && sizeBytes <= 25 * 1024 * 1024) {
    try {
      const base64Data = fs.readFileSync(filePath).toString('base64');
      const res = await axios.post(
        appsScriptUrl,
        {
          action: 'uploadVideo',
          subfolder,
          folderId: targetFolderId || undefined,
          fileName,
          mimeType: 'video/mp4',
          base64Data,
        },
        { timeout: 60000, maxBodyLength: Infinity }
      );
      if (res.data?.ok && res.data?.fileUrl) {
        return {
          uploaded: true,
          fileId: res.data.fileId ? String(res.data.fileId) : undefined,
          fileUrl: String(res.data.fileUrl),
          folderUrl: String(res.data.folderUrl || targetFolderUrl),
          method: 'apps-script',
        };
      }
    } catch {
      // Apps Script may not have uploadVideo handler updated yet
    }
  }

  return {
    uploaded: false,
    folderUrl: targetFolderUrl,
    method: 'skipped',
    note: `Thư mục Google Drive: ChinaVideo/${subfolder}`,
  };
}

/**
 * Delete a published video file from Google Drive (ChinaVideo/Video_Da_Chinh_Sua) to keep Drive clean!
 */
export async function deleteFileFromGoogleDrive(fileId?: string): Promise<boolean> {
  if (!fileId) return false;
  const creds = globalWorkflowStore.getCredentials() || {};
  const googleAcc = globalAccountsStore.getDefaultByPlatform('google');
  const accessToken = String(
    creds.GOOGLE_DRIVE_ACCESS_TOKEN ||
      process.env.GOOGLE_DRIVE_ACCESS_TOKEN ||
      googleAcc?.token ||
      ''
  ).trim();

  if (accessToken.startsWith('ya29.')) {
    try {
      await axios.delete(`https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
        timeout: 15000,
      });
      return true;
    } catch {
      // try apps script fallback
    }
  }

  const appsScriptUrl = globalMMOVault.read().appsScriptWebhookUrl;
  if (appsScriptUrl && appsScriptUrl.startsWith('http')) {
    try {
      const res = await axios.post(appsScriptUrl, { action: 'deleteVideo', fileId }, { timeout: 15000 });
      if (res.data?.ok) return true;
    } catch {
      // ignore
    }
  }
  return false;
}

/**
 * Auto-clean temporary video/audio files older than maxAgeMinutes so local PC & Render disk stay super light!
 */
export function cleanupOldPipelineMedia(maxAgeMinutes = 45): number {
  const dirs = [
    path.join(globalWorkflowStore.getDataDir(), 'media', 'pipeline'),
    path.join(globalWorkflowStore.getDataDir(), 'media', 'ai-video'),
  ];
  const cutoff = Date.now() - maxAgeMinutes * 60 * 1000;
  let removed = 0;
  for (const dir of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const f of fs.readdirSync(dir)) {
      const full = path.join(dir, f);
      try {
        const st = fs.statSync(full);
        if (st.isFile() && st.mtimeMs < cutoff) {
          fs.unlinkSync(full);
          removed++;
        }
      } catch {
        // ignore
      }
    }
  }
  return removed;
}
