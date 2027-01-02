import type {LayerFactory, MediaBackdropContext} from '../types.ts';
import {createImageBackdrop} from '../backdrops/media/image.ts';
import {createVideoBackdrop} from '../backdrops/media/video.ts';

export const mediaBackdrops: Record<string, LayerFactory<MediaBackdropContext>> = {
  image: createImageBackdrop,
  video: createVideoBackdrop,
};
