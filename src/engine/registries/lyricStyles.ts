import type {LayerFactory, LyricStageContext} from '../types.ts';
import {createLyricStage} from '../lyrics/LyricStage.ts';
import {createScrollStyle} from '../lyrics/styles/scroll.ts';
import {createKaraokeStyle} from '../lyrics/styles/karaoke.ts';
import {createCinemaStyle} from '../lyrics/styles/cinema.ts';
import {createNeonStyle} from '../lyrics/styles/neon.ts';
import {createFloat3dStyle} from '../lyrics/styles/float-3d.ts';
import {createGlitchStyle} from '../lyrics/styles/glitch.ts';
import {createKineticStyle} from '../lyrics/styles/kinetic.ts';
import {createTypewriterStyle} from '../lyrics/styles/typewriter.ts';

export const lyricStyles: Record<string, LayerFactory<LyricStageContext>> = {
  scroll: () => createLyricStage(createScrollStyle),
  karaoke: () => createLyricStage(createKaraokeStyle),
  cinema: () => createLyricStage(createCinemaStyle),
  neon: () => createLyricStage(createNeonStyle),
  'float-3d': () => createLyricStage(createFloat3dStyle),
  glitch: () => createLyricStage(createGlitchStyle),
  kinetic: () => createLyricStage(createKineticStyle),
  typewriter: () => createLyricStage(createTypewriterStyle),
};
