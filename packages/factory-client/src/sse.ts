import { factoryEventSchema } from '@repo/contracts/events.contract';
import type { SseEventFrame } from '@repo/contracts/events.contract';

const NON_NEGATIVE_INT = /^\d+$/;

const fieldValueOf = (line: string, prefix: string): string => {
  const rest = line.slice(prefix.length);
  return rest.startsWith(' ') ? rest.slice(1) : rest;
};

const parseSeq = (raw: string): number | undefined => {
  if (!NON_NEGATIVE_INT.test(raw)) return undefined;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) ? parsed : undefined;
};

export async function* framesOf(
  body: ReadableStream<Uint8Array>,
): AsyncIterable<SseEventFrame> {
  const decoder = new TextDecoder();
  let buffered = '';
  let seq: number | undefined;
  let dataLines: string[] = [];

  const flush = (): SseEventFrame | null => {
    if (dataLines.length === 0) {
      seq = undefined;
      return null;
    }
    const raw: unknown = JSON.parse(dataLines.join('\n'));
    const data = factoryEventSchema.parse(raw);
    const frame: SseEventFrame = {
      ...(seq === undefined ? {} : { seq }),
      data,
    };
    seq = undefined;
    dataLines = [];
    return frame;
  };

  for await (const chunk of body) {
    buffered += decoder.decode(chunk, { stream: true });
    const lines = buffered.split('\n');
    buffered = lines.pop() ?? '';
    for (const rawLine of lines) {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      if (line === '') {
        const frame = flush();
        if (frame !== null) yield frame;
      } else if (line.startsWith(':')) {
        continue;
      } else if (line.startsWith('id:')) {
        seq = parseSeq(fieldValueOf(line, 'id:').trim());
      } else if (line.startsWith('data:')) {
        dataLines.push(fieldValueOf(line, 'data:'));
      }
    }
  }

  buffered += decoder.decode();
  if (buffered.length > 0) {
    const line = buffered.endsWith('\r') ? buffered.slice(0, -1) : buffered;
    if (line.startsWith('id:')) {
      seq = parseSeq(fieldValueOf(line, 'id:').trim());
    } else if (line.startsWith('data:')) {
      dataLines.push(fieldValueOf(line, 'data:'));
    }
  }

  const trailing = flush();
  if (trailing !== null) yield trailing;
}
