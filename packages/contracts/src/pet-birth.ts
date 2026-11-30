import type { ContentManifest } from './companion.js';

export interface PetBirthInput {
  timezone: string;
  text?: string;
  imageIds?: string[];
}
export interface PetBirthView {
  status: 'empty' | 'queued' | 'generating' | 'failed' | 'ready';
  petId: string | null;
  error: string | null;
}
export interface PetAppearanceView {
  month: number;
  appearanceVersionId: string;
  action: ContentManifest;
  posterPath: string;
  gifPath: string;
  expressions?: Record<string, { gifPath: string; posterPath: string }>;
}
