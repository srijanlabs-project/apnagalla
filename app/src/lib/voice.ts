/**
 * R13 voice billing: "do kilo cheeni, ek packet maggi aur 3 sabun" → lines. The server's AI reads
 * it when online; this simple reader works offline (numbers in Hindi or English, then the item).
 */

const NUM_WORDS: Record<string, number> = {
  aadha: 0.5, adha: 0.5, half: 0.5, 'आधा': 0.5, paav: 0.25, pav: 0.25, 'पाव': 0.25, sawa: 1.25, 'सवा': 1.25,
  dedh: 1.5, 'डेढ़': 1.5, dhai: 2.5, dhaai: 2.5, 'ढाई': 2.5,
  ek: 1, one: 1, 'एक': 1, do: 2, two: 2, 'दो': 2, teen: 3, three: 3, 'तीन': 3, char: 4, chaar: 4, four: 4, 'चार': 4,
  paanch: 5, panch: 5, five: 5, 'पांच': 5, 'पाँच': 5, chhe: 6, che: 6, six: 6, 'छह': 6, 'छः': 6, saat: 7, seven: 7, 'सात': 7,
  aath: 8, eight: 8, 'आठ': 8, nau: 9, nine: 9, 'नौ': 9, das: 10, ten: 10, 'दस': 10, barah: 12, baarah: 12, dozen: 12, 'बारह': 12,
  bees: 20, twenty: 20, 'बीस': 20,
};

const UNIT_WORDS: Record<string, string> = {
  kilo: 'kg', kg: 'kg', kgs: 'kg', 'किलो': 'kg', gram: 'g', grams: 'g', gm: 'g', 'ग्राम': 'g',
  litre: 'l', liter: 'l', ltr: 'l', 'लीटर': 'l', packet: 'pcs', packets: 'pcs', pack: 'pcs', 'पैकेट': 'pcs',
  piece: 'pcs', pieces: 'pcs', pcs: 'pcs', nag: 'pcs', 'नग': 'pcs', dabba: 'pcs', box: 'pcs', bottle: 'pcs', 'बोतल': 'pcs',
};

/** Words said between items. */
const SPLIT = /\s*(?:,|;|\n|\.|\band\b|\baur\b|\bor\b|\bphir\b|\bthen\b|और|फिर)\s*/i;
const FILLER = /\b(?:dena|de do|dedo|chahiye|bhai|bhaiya|please|ka|ki|ke|wala|wali|दे दो|देना|चाहिए|का|की|के)\b/gi;

export function parseSpokenOrder(text: string): { name: string; qty: number; unit: string }[] {
  const out: { name: string; qty: number; unit: string }[] = [];
  for (const raw of text.split(SPLIT)) {
    let words = raw.replace(FILLER, ' ').trim().split(/\s+/).filter(Boolean);
    if (!words.length) continue;
    let qty = 1;
    let unit = '';
    const first = words[0]!.toLowerCase();
    const n = Number(first.replace(',', '.'));
    if (Number.isFinite(n) && n > 0) {
      qty = n;
      words = words.slice(1);
    } else if (NUM_WORDS[first] !== undefined) {
      qty = NUM_WORDS[first]!;
      words = words.slice(1);
    }
    const u = words[0] && UNIT_WORDS[words[0].toLowerCase()];
    if (u) {
      unit = u;
      words = words.slice(1);
      if (u === 'g') {
        qty = qty / 1000; // 250 gram → 0.25 kg
        unit = 'kg';
      }
    }
    const name = words.join(' ').trim();
    if (name.length >= 2) out.push({ name, qty: Math.round(qty * 1000) / 1000, unit });
  }
  return out;
}

type Recognition = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  stop(): void;
};

/** The browser's speech recognition (Chrome, Edge); null where there is none (then the keyboard mic). */
export function speechRecognition(): Recognition | null {
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  const C = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return C ? new C() : null;
}
