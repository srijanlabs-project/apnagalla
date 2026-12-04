import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';

/**
 * Reads a photo of a supplier's bill into a purchase draft. The phone shows the result for the
 * person to check and correct before saving; nothing is saved from here.
 *
 * Provider adapter: today Claude through the Anthropic SDK. Another provider can be added behind
 * the same `BillScanner` interface.
 */

export const scannedBill = z.object({
  supplierName: z.string(),
  supplierGstin: z.string(),
  billNo: z.string(),
  /** YYYY-MM-DD, or "" when not readable. */
  date: z.string(),
  /** Bill shows GST (CGST/SGST/IGST) on items. */
  hasGst: z.boolean(),
  /** IGST charged (supplier in another state). */
  igst: z.boolean(),
  lines: z.array(
    z.object({
      name: z.string(),
      hsn: z.string(),
      qty: z.number(),
      unit: z.string(),
      /** Price per unit before tax, in rupees. */
      rate: z.number(),
      taxPct: z.number(),
      /** MRP per unit in rupees, 0 when not printed. */
      mrp: z.number(),
    }),
  ),
  /** Bill total in rupees as printed. */
  total: z.number(),
});
export type ScannedBill = z.infer<typeof scannedBill>;

export type ScanKind = 'purchase' | 'sale';

export interface BillScanner {
  readonly name: string;
  scan(image: { mediaType: 'image/jpeg' | 'image/png' | 'image/webp'; base64: string }, kind?: ScanKind): Promise<AiOut<ScannedBill>>;
  /** R11: a customer's order typed or forwarded as a message ("2 kg aloo, 1 doodh"). */
  readOrder?(text: string): Promise<AiOut<ReadOrder>>;
  /** R15: a photo of one product pack → name, MRP, barcode, HSN, GST. */
  readProduct?(image: { mediaType: 'image/jpeg' | 'image/png' | 'image/webp'; base64: string }): Promise<AiOut<ReadProduct>>;
}

export const readProductShape = z.object({ name: z.string(), brand: z.string(), mrp: z.number(), barcode: z.string(), hsn: z.string(), taxPct: z.number(), unit: z.string(), size: z.string() });
export type ReadProduct = z.infer<typeof readProductShape>;
const PRODUCT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['name', 'brand', 'mrp', 'barcode', 'hsn', 'taxPct', 'unit', 'size'],
  properties: { name: { type: 'string' }, brand: { type: 'string' }, mrp: { type: 'number' }, barcode: { type: 'string' }, hsn: { type: 'string' }, taxPct: { type: 'number' }, unit: { type: 'string' }, size: { type: 'string' } },
} as const;
const PRODUCT_PROMPT = `This is a photo of one product sold in an Indian shop. Call the record_product tool once.
name: the product name as a shopkeeper would list it, with brand and pack size ("Tata Salt 1 kg"). brand: the brand, "" if none. mrp: the printed MRP in rupees, 0 if not visible. barcode: the digits under the barcode if readable, else "". hsn: the likely HSN code (4 to 8 digits), "" if unsure. taxPct: the likely GST rate (0, 5, 12, 18 or 28). unit: pcs, kg, g, l or ml as the item is usually sold (pcs for packs). size: the pack size as printed, "" if none.`;

export const readOrderShape = z.object({
  customerName: z.string(),
  lines: z.array(z.object({ name: z.string(), qty: z.number(), unit: z.string() })),
});
export type ReadOrder = z.infer<typeof readOrderShape>;

const ORDER_PROMPT = `This is a customer's order sent to an Indian shop on WhatsApp (English, Hindi, Hinglish, Gujarati or Punjabi, often short: "2 kg aloo, 1 doodh, maggi 4").
Call the record_order tool once: each item with its quantity and unit as asked (kg, g, l, ml, pcs, packet, dozen…; use "pcs" when none is said, qty 1 when none is said).
Write item names in plain English shop words where you can (aloo → Potato, doodh → Milk), keeping brand names as written. Put the customer's name if the message says it, else "".
Ignore greetings and anything that isn't an item.`;

const ORDER_SCHEMA = {
  type: 'object' as const,
  additionalProperties: false,
  required: ['customerName', 'lines'],
  properties: {
    customerName: { type: 'string' },
    lines: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['name', 'qty', 'unit'], properties: { name: { type: 'string' }, qty: { type: 'number' }, unit: { type: 'string' } } } },
  },
};

/** R18: tokens one AI call used, per model (a declined call re-run on a fallback model has two). */
export interface AiUsage {
  model: string;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}
export interface AiMeta {
  usage: AiUsage[];
  /** Anthropic's request id (or message id): links the call to Anthropic's own records. */
  requestId: string | null;
}
/** What an AI read returns: the result and what it cost. */
export interface AiOut<T> {
  data: T;
  meta: AiMeta;
}

/** The tokens a response used, per model. */
export function metaOf(response: unknown): AiMeta {
  const r = response as { id?: string; model?: string; _request_id?: string | null; usage?: Record<string, unknown> & { iterations?: unknown[] } };
  const u = r.usage ?? {};
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  const one = (x: Record<string, unknown>, model: string): AiUsage => ({
    model,
    input: num(x.input_tokens),
    output: num(x.output_tokens),
    cacheRead: num(x.cache_read_input_tokens),
    cacheWrite: num(x.cache_creation_input_tokens),
  });
  const iterations = Array.isArray(u.iterations) ? (u.iterations as Record<string, unknown>[]) : [];
  const usage = iterations.length > 1 ? iterations.map((it) => one(it, typeof it.model === 'string' ? it.model : (r.model ?? ''))) : [one(u, r.model ?? '')];
  return { usage, requestId: r._request_id ?? r.id ?? null };
}

export class ScanError extends Error {
  /** What the failed call still used, when the AI answered. */
  constructor(
    message: string,
    readonly meta?: AiMeta,
    readonly refused = false,
  ) {
    super(message);
  }
}

const TOOL_NAME = 'record_bill';

const SALE_INTRO = `This is a photo of a sales bill an Indian shop wrote or printed for its customer (often a page of a paper bill book).
Read it and call the ${TOOL_NAME} tool once with what is on it. Put the customer's name in supplierName and their GSTIN (if any) in supplierGstin.`;

const PROMPT = `This is a photo of a supplier's purchase bill (tax invoice or cash memo) from an Indian shop.
Read it and call the ${TOOL_NAME} tool once with what is printed on it.
- Amounts in rupees as numbers (no commas or ₹). "rate" is the price per unit before GST; if the bill only shows a tax-inclusive price, work out the price before tax.
- "taxPct" is the full GST rate of the line (CGST 9% + SGST 9% = 18). Use 0 for no GST.
- Use "" for text and 0 for numbers you can't read. Don't guess item names: copy them as printed.
- Leave out totals, discounts and tax rows from "lines"; only goods or services bought.
- Dates as YYYY-MM-DD.`;

/** JSON Schema of the tool's input (strict: the API keeps the output to exactly this shape). */
const INPUT_SCHEMA = {
  type: 'object' as const,
  additionalProperties: false,
  required: ['supplierName', 'supplierGstin', 'billNo', 'date', 'hasGst', 'igst', 'lines', 'total'],
  properties: {
    supplierName: { type: 'string' },
    supplierGstin: { type: 'string' },
    billNo: { type: 'string' },
    date: { type: 'string' },
    hasGst: { type: 'boolean' },
    igst: { type: 'boolean' },
    lines: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'hsn', 'qty', 'unit', 'rate', 'taxPct', 'mrp'],
        properties: {
          name: { type: 'string' },
          hsn: { type: 'string' },
          qty: { type: 'number' },
          unit: { type: 'string' },
          rate: { type: 'number' },
          taxPct: { type: 'number' },
          mrp: { type: 'number' },
        },
      },
    },
    total: { type: 'number' },
  },
};

export class ClaudeBillScanner implements BillScanner {
  readonly name = 'claude';
  private readonly client: Anthropic;

  constructor(
    apiKey: string,
    private readonly model: string,
  ) {
    this.client = new Anthropic({ apiKey, timeout: 90_000, maxRetries: 1 });
  }

  async scan(image: { mediaType: 'image/jpeg' | 'image/png' | 'image/webp'; base64: string }, kind: ScanKind = 'purchase'): Promise<AiOut<ScannedBill>> {
    const prompt = kind === 'sale' ? `${SALE_INTRO}\n${PROMPT.split('\n').slice(2).join('\n')}` : PROMPT;
    const response = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: 16000,
      // If the model declines, the API retries on a fallback model in the same call.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      tools: [{ name: TOOL_NAME, description: 'Record the bill as read from the photo.', strict: true, input_schema: INPUT_SCHEMA }],
      tool_choice: { type: 'auto' },
      messages: [
        {
          role: 'user',
          content: [
            { type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.base64 } },
            { type: 'text', text: prompt },
          ],
        },
      ],
    });
    const meta = metaOf(response);
    if (response.stop_reason === 'refusal') throw new ScanError('The bill could not be read. Please enter it by hand.', meta, true);
    const call = response.content.find((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use' && b.name === TOOL_NAME);
    if (!call) throw new ScanError('No bill found in the photo. Try a clearer photo of the whole bill.', meta);
    const parsed = scannedBill.safeParse(call.input);
    if (!parsed.success) throw new ScanError('The bill could not be read. Please enter it by hand.', meta);
    return { data: parsed.data, meta };
  }

/* readProduct is added to ClaudeBillScanner below. */
  async readProduct(image: { mediaType: 'image/jpeg' | 'image/png' | 'image/webp'; base64: string }): Promise<AiOut<ReadProduct>> {
  const response = await this.client.beta.messages.create({
    model: this.model,
    max_tokens: 2000,
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
    output_config: { effort: 'low' },
    tools: [{ name: 'record_product', description: 'Record the product in the photo.', strict: true, input_schema: PRODUCT_SCHEMA }],
    tool_choice: { type: 'auto' },
    messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: image.mediaType, data: image.base64 } }, { type: 'text', text: PRODUCT_PROMPT }] }],
  });
  const call = response.content.find((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use' && b.name === 'record_product');
  const parsed = call ? readProductShape.safeParse(call.input) : null;
  const meta = metaOf(response);
  if (!parsed?.success) throw new ScanError('No product found in the photo. Try a closer photo of the front of the pack.', meta, response.stop_reason === 'refusal');
  return { data: parsed.data, meta };
}

  async readOrder(text: string): Promise<AiOut<ReadOrder>> {
    const response = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low' },
      tools: [{ name: 'record_order', description: 'Record the items the customer asked for.', strict: true, input_schema: ORDER_SCHEMA }],
      tool_choice: { type: 'auto' },
      messages: [{ role: 'user', content: [{ type: 'text', text: `${ORDER_PROMPT}

The message:
${text.slice(0, 4000)}` }] }],
    });
    const call = response.content.find((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === 'tool_use' && b.name === 'record_order');
    const parsed = call ? readOrderShape.safeParse(call.input) : null;
    const meta = metaOf(response);
    if (!parsed?.success) throw new ScanError('No items found in the message.', meta, response.stop_reason === 'refusal');
    return { data: parsed.data, meta };
  }
}

/** The configured scanner, or null when no AI key is set (the app then hides "Scan bill"). */
export function billScannerFromEnv(env: { ANTHROPIC_API_KEY?: string; SCAN_MODEL: string }): BillScanner | null {
  return env.ANTHROPIC_API_KEY ? new ClaudeBillScanner(env.ANTHROPIC_API_KEY, env.SCAN_MODEL) : null;
}
