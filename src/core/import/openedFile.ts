// Local Capacitor plugin of the Android app (android/app/src/main/java/.../OpenedFilePlugin.java): reads a file
// opened with the app ("Open with…", VIEW intent) through Android's ContentResolver, with its display name and MIME
// type. content:// URIs of MediaStore ("content://media/external/file/1000009384") carry no name in their path.
import { Capacitor, registerPlugin } from '@capacitor/core';

export interface OpenedFileData {
  /** Display name given by the provider (OpenableColumns.DISPLAY_NAME), else the last segment of the URI. */
  name: string;
  mimeType?: string;
  /** Size in bytes as read. */
  size: number;
  /** Content, base64. */
  data: string;
}

/** Codes of the rejections of `read` (PluginCall.reject(message, code)). */
export type OpenedFileErrorCode = 'INVALID_URL' | 'NOT_FOUND' | 'PERMISSION_DENIED' | 'FILE_TOO_LARGE' | 'READ_FAILED';

export interface OpenedFilePlugin {
  read(options: { url: string }): Promise<OpenedFileData>;
}

/** No web implementation: check `openedFileAvailable()` first. */
export const OpenedFile = registerPlugin<OpenedFilePlugin>('OpenedFile');

/** The native plugin is there (Android app built with it). */
export function openedFileAvailable(): boolean {
  return Capacitor.getPlatform() === 'android' && Capacitor.isPluginAvailable('OpenedFile');
}
