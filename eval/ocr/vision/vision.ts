import { spawn, execFileSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import type { TextLine } from '../../../src/allergens/check';

const here = dirname(fileURLToPath(import.meta.url));
const SOURCE = join(here, 'VisionOCR.swift');
/** Compiled once into node_modules/.cache (gitignored) and rebuilt when the Swift source changes. */
const BINARY = join(here, '..', '..', '..', 'node_modules', '.cache', 'vision-ocr', 'vision-ocr');

export interface VisionResult {
  text: string;
  confidence: number;
  /** Vision's own text lines, top to bottom, with confidence and normalized bounds (origin top-left). */
  lines: TextLine[];
}

export function visionAvailable(): boolean {
  if (process.platform !== 'darwin') return false;
  try {
    execFileSync('xcrun', ['--find', 'swiftc'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** Builds the Swift helper if it is missing or older than its source. Needs the Xcode command line tools. */
export function ensureVisionBinary(): string {
  if (existsSync(BINARY) && statSync(BINARY).mtimeMs >= statSync(SOURCE).mtimeMs) return BINARY;
  mkdirSync(dirname(BINARY), { recursive: true });
  execFileSync('xcrun', ['swiftc', '-O', SOURCE, '-o', BINARY], { stdio: ['ignore', 'ignore', 'inherit'] });
  return BINARY;
}

/** A running Vision helper. Requests are answered in order, one JSON line per image. */
export class VisionOcr {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending: { resolve: (r: VisionResult) => void; reject: (e: Error) => void }[] = [];

  constructor(args: string[] = []) {
    this.child = spawn(ensureVisionBinary(), args, { stdio: ['pipe', 'pipe', 'pipe'] });
    createInterface({ input: this.child.stdout }).on('line', (line) => {
      const next = this.pending.shift();
      if (!next) return;
      const reply = JSON.parse(line) as Partial<VisionResult> & { error?: string };
      if (reply.error !== undefined) next.reject(new Error(`Vision: ${reply.error}`));
      else next.resolve({ text: reply.text ?? '', confidence: reply.confidence ?? 0, lines: reply.lines ?? [] });
    });
    this.child.on('exit', (code) => {
      for (const p of this.pending.splice(0)) p.reject(new Error(`Vision helper exited with code ${code}`));
    });
  }

  recognize(png: Buffer): Promise<VisionResult> {
    return new Promise((resolve, reject) => {
      this.pending.push({ resolve, reject });
      this.child.stdin.write(png.toString('base64') + '\n');
    });
  }

  async close(): Promise<void> {
    if (this.child.exitCode !== null) return;
    const exited = new Promise((resolve) => this.child.once('exit', resolve));
    this.child.stdin.end();
    await exited;
  }
}
