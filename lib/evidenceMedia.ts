import * as ExpoCamera from 'expo-camera';
import * as ImagePicker from 'expo-image-picker';
import * as ImageManipulator from 'expo-image-manipulator';
import { WORK_CHECKLIST_POLICY } from './checklistConfig';

export interface PreparedEvidenceImage {
  uri: string;
  mimeType: string;
  width: number;
  height: number;
  sizeBytes?: number;
  source: 'camera' | 'gallery';
}

export async function compressAndValidateEvidenceImage(
  rawUri: string,
  source: 'camera' | 'gallery',
  mimeType?: string | null,
  rawFileSize?: number | null
): Promise<PreparedEvidenceImage> {
  if (
    mimeType &&
    !WORK_CHECKLIST_POLICY.ALLOWED_EVIDENCE_MIME_TYPES.includes(mimeType.toLowerCase())
  ) {
    throw new Error(
      'Unsupported image format. Please choose a JPEG, PNG, WebP, or HEIC photograph.'
    );
  }

  if (
    typeof rawFileSize === 'number' &&
    rawFileSize > WORK_CHECKLIST_POLICY.MAX_EVIDENCE_FILE_SIZE_BYTES * 2.5
  ) {
    throw new Error('Selected image file is too large to process safely (limit ~20MB raw).');
  }

  const manipulated = await ImageManipulator.manipulateAsync(
    rawUri,
    [{ resize: { width: 1600 } }],
    {
      compress: 0.78,
      format: ImageManipulator.SaveFormat.JPEG,
    }
  );

  // Measure compressed blob size cleanly where supported
  let sizeBytes: number | undefined;
  try {
    const res = await fetch(manipulated.uri);
    const blob = await res.blob();
    sizeBytes = blob.size;
  } catch {
    sizeBytes = undefined;
  }

  if (
    typeof sizeBytes === 'number' &&
    sizeBytes > WORK_CHECKLIST_POLICY.MAX_EVIDENCE_FILE_SIZE_BYTES
  ) {
    throw new Error(
      `Compressed photograph exceeds maximum limit (${Math.round(
        WORK_CHECKLIST_POLICY.MAX_EVIDENCE_FILE_SIZE_BYTES / (1024 * 1024)
      )}MB).`
    );
  }

  return {
    uri: manipulated.uri,
    mimeType: 'image/jpeg',
    width: manipulated.width,
    height: manipulated.height,
    sizeBytes,
    source,
  };
}

export async function captureEvidenceFromCamera(): Promise<PreparedEvidenceImage | null> {
  const { status } = await ExpoCamera.Camera.requestCameraPermissionsAsync();
  if (status !== 'granted') {
    throw new Error('Camera permission is required to capture evidence photographs.');
  }

  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ImagePicker.MediaTypeOptions.Images,
    allowsEditing: false,
    quality: 0.85,
  });

  if (result.canceled || !result.assets?.[0]) {
    return null;
  }

  const asset = result.assets[0];
  return compressAndValidateEvidenceImage(
    asset.uri,
    'camera',
    asset.mimeType ?? 'image/jpeg',
    asset.fileSize ?? null
  );
}

export interface GalleryBatchPickResult {
  items: PreparedEvidenceImage[];
  rejectedErrors: string[];
  truncatedCount: number;
}

export async function pickGalleryBatchWithValidation(
  maxCount = 5
): Promise<GalleryBatchPickResult> {
  const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (status !== 'granted') {
    throw new Error('Photo library permission is required to choose evidence photographs.');
  }

  const clampedLimit = Math.max(1, maxCount);
  let result: ImagePicker.ImagePickerResult;
  try {
    result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: false,
      allowsMultipleSelection: clampedLimit > 1,
      selectionLimit: clampedLimit,
      quality: 0.85,
    });
  } catch {
    // Fallback for environments where multi-select flags are unsupported
    result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: false,
      quality: 0.85,
    });
  }

  if (result.canceled || !result.assets?.length) {
    return { items: [], rejectedErrors: [], truncatedCount: 0 };
  }

  // Deduplicate assets selected from library
  const seenKeys = new Set<string>();
  const uniqueAssets: ImagePicker.ImagePickerAsset[] = [];
  for (const asset of result.assets) {
    const key = asset.assetId || asset.uri;
    if (!seenKeys.has(key)) {
      seenKeys.add(key);
      uniqueAssets.push(asset);
    }
  }

  const truncatedCount = Math.max(0, uniqueAssets.length - clampedLimit);
  const items: PreparedEvidenceImage[] = [];
  const rejectedErrors: string[] = [];

  for (const asset of uniqueAssets.slice(0, clampedLimit)) {
    try {
      const prepared = await compressAndValidateEvidenceImage(
        asset.uri,
        'gallery',
        asset.mimeType ?? 'image/jpeg',
        asset.fileSize ?? null
      );
      items.push(prepared);
    } catch (err: any) {
      rejectedErrors.push(String(err?.message ?? 'Unsupported or oversized photograph.'));
    }
  }

  return { items, rejectedErrors, truncatedCount };
}

export async function pickMultipleEvidenceFromGallery(
  maxCount = 5
): Promise<PreparedEvidenceImage[]> {
  const batch = await pickGalleryBatchWithValidation(maxCount);
  if (batch.items.length === 0 && batch.rejectedErrors.length > 0) {
    throw new Error(batch.rejectedErrors[0]);
  }
  return batch.items;
}

export async function pickEvidenceFromGallery(): Promise<PreparedEvidenceImage | null> {
  const items = await pickMultipleEvidenceFromGallery(1);
  return items[0] ?? null;
}
