import { createCanvas } from '@napi-rs/canvas';
import type { NutritionFacts } from '../../src/rules/types';
import { applyDegradations, BACKGROUND, type AppliedDegradation, type DegradationRequest, type Pixels } from './degrade';
import { renderPanel, type PanelSpec } from './panel';
import { subSeed } from './prng';

export interface SampleRequest {
  id: string;
  panel: PanelSpec;
  seed: number;
  degradations?: DegradationRequest[];
  /** Multiplies the 300 px base panel width. Default 2. */
  scale?: number;
}

/** The answer key for one image: what the panel says and what was done to it. */
export interface GroundTruth {
  id: string;
  seed: number;
  width: number;
  height: number;
  facts: NutritionFacts;
  servingSizeText: string;
  degradations: AppliedDegradation[];
}

export interface Sample {
  png: Buffer;
  truth: GroundTruth;
}

/** Renders a panel, places it on a background, applies the degradations and encodes a PNG. Deterministic for a given request. */
export function generateSample(req: SampleRequest): Sample {
  const panel = renderPanel(req.panel, req.scale ?? 2);
  const margin = Math.round(panel.width * 0.04);
  const canvas = createCanvas(panel.width + 2 * margin, panel.height + 2 * margin);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = `rgb(${BACKGROUND.join(',')})`;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(panel, margin, margin);

  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const input: Pixels = { width: image.width, height: image.height, data: image.data };
  const { pixels, applied } = applyDegradations(input, req.degradations ?? [], subSeed(req.seed, 'degrade'));

  const out = createCanvas(pixels.width, pixels.height);
  const outCtx = out.getContext('2d');
  const outImage = outCtx.createImageData(pixels.width, pixels.height);
  outImage.data.set(pixels.data);
  outCtx.putImageData(outImage, 0, 0);

  const { servingSizeText, micronutrients: _m, ...facts } = req.panel;
  return {
    png: out.toBuffer('image/png'),
    truth: {
      id: req.id,
      seed: req.seed,
      width: pixels.width,
      height: pixels.height,
      facts,
      servingSizeText,
      degradations: applied,
    },
  };
}
