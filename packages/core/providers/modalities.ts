/**
 * Which catalog models the comparison chat can use. Chats send text and show text, so a model
 * must output text. Models that also output audio or video are left out: they refuse
 * text-only requests (e.g. Lyria needs `"modalities": ["text", "audio"]`) and the UI can't
 * play their output. Image-and-text models stay, because they answer text-only requests.
 */
const UNSUPPORTED_OUTPUTS = ['audio', 'video'];

export function isChatModel(outputModalities: string[] | undefined): boolean {
  if (!outputModalities) return true;
  return outputModalities.includes('text') && !outputModalities.some((o) => UNSUPPORTED_OUTPUTS.includes(o));
}

/** Text in, text out only: the safest models to pick automatically. Unknown modalities count as text. */
export function isTextOnly(outputModalities: string[] | undefined): boolean {
  return !outputModalities || outputModalities.every((o) => o === 'text');
}
