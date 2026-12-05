import { GridResultDto, RayPathsAnimationDto, SimMethod, WaveSliceAnimationDto } from '../core/api/dto';
import { BlobArray } from './result-data';

/** Decoded result arrays shared by the store and the 3D engine. Plain TypeScript. */

export interface HeatLayer {
  method: SimMethod;
  grid: GridResultDto;
  values: Float32Array;
}

export interface WaveData {
  anim: WaveSliceAnimationDto;
  data: BlobArray;
  scale: BlobArray;
  /** Display amplitude in Pa. */
  reference: number;
}

export interface RayData {
  anim: RayPathsAnimationDto;
  data: BlobArray;
  durationMs: number;
}
