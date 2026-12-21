import { z } from "zod";
import { AppError } from "./errors.js";

const stagingOrigin = "https://staging-express.delhivery.com";
const serviceabilityPath = "/c/api/pin-codes/json/";
const ratePath = "/api/kinko/v1/invoice/charges/.json";
const fixtureToken = "local-delhivery-fixture";

export const delhiveryPinSchema = z.string().trim().regex(/^[1-9]\d{5}$/);
export const delhiveryPreviewSchema = z.object({
  destinationPin: delhiveryPinSchema,
  weightGrams: z.number().int().min(1).max(30_000),
  paymentMethod: z.enum(["PREPAID", "COD"]),
}).strict();

const serviceabilityResponse = z.object({
  delivery_codes: z.array(z.object({
    postal_code: z.object({
      pin: z.union([z.number().int(), z.string()]).transform(String).pipe(delhiveryPinSchema),
    }).passthrough(),
  })),
});
const deliveryFlags = z.object({
  pre_paid: z.enum(["Y", "N"]),
  cod: z.enum(["Y", "N"]),
  remarks: z.string(),
});
const chargeResponse = z.tuple([z.object({
  total_amount: z.union([z.number(), z.string()]).transform(String).pipe(z.string().regex(/^\d{1,7}(?:\.\d{1,2})?$/)),
})]);

type PreviewInput = z.infer<typeof delhiveryPreviewSchema> & { originPin: string };
type PreviewResult = {
  provider: "delhivery";
  source: "LOCAL_FIXTURE";
  deliveryMode: "SURFACE";
  currency: "INR";
  prepaid: boolean;
  cod: boolean;
  status: "UNSERVICEABLE" | "RATE_UNAVAILABLE" | "ESTIMATED";
  estimatedAmountPaise: number | null;
};

function invalidResponse() {
  return new AppError(502, "DELHIVERY_PREVIEW_INVALID_RESPONSE", "The Delhivery preview returned an invalid response.");
}

export async function previewDelhiverySurfaceRate(
  input: PreviewInput,
  request: typeof fetch = delhiveryFixtureTransport,
): Promise<PreviewResult> {
  const { originPin, destinationPin, weightGrams, paymentMethod } = input;
  const read = async (path: string, query: Record<string, string>): Promise<unknown> => {
    const url = new URL(path, stagingOrigin);
    url.search = new URLSearchParams(query).toString();
    try {
      const response = await request(url, {
        method: "GET",
        headers: { Accept: "application/json", Authorization: `Token ${fixtureToken}` },
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw invalidResponse();
      return await response.json();
    } catch {
      throw invalidResponse();
    }
  };
  const serviceability = serviceabilityResponse.safeParse(await read(serviceabilityPath, { filter_codes: destinationPin }));
  if (!serviceability.success) throw invalidResponse();
  const matches = serviceability.data.delivery_codes.filter(({ postal_code }) => postal_code.pin === destinationPin);
  if (matches.length > 1) throw invalidResponse();
  const result: PreviewResult = {
    provider: "delhivery", source: "LOCAL_FIXTURE", deliveryMode: "SURFACE", currency: "INR",
    status: "UNSERVICEABLE", prepaid: false, cod: false, estimatedAmountPaise: null,
  };
  if (matches.length === 0) return result;

  const flags = deliveryFlags.safeParse(matches[0]!.postal_code);
  if (!flags.success) throw invalidResponse();
  if (flags.data.remarks.trim()) return result;
  result.prepaid = flags.data.pre_paid === "Y";
  result.cod = flags.data.cod === "Y";
  if (!(paymentMethod === "COD" ? result.cod : result.prepaid)) return result;

  const rate = chargeResponse.safeParse(await read(ratePath, {
    md: "S", cgm: String(weightGrams), o_pin: originPin, d_pin: destinationPin,
    ss: "Delivered", pt: paymentMethod === "COD" ? "COD" : "Pre-paid",
  }));
  if (!rate.success) throw invalidResponse();
  const [rupees, fraction = ""] = rate.data[0].total_amount.split(".");
  result.estimatedAmountPaise = Number(rupees) * 100 + Number(fraction.padEnd(2, "0"));
  if (result.estimatedAmountPaise === 0) {
    return { ...result, status: "RATE_UNAVAILABLE", estimatedAmountPaise: null };
  }
  return { ...result, status: "ESTIMATED" };
}

async function delhiveryFixtureTransport(input: string | URL | Request) {
  const url = new URL(String(input));
  if (url.origin !== stagingOrigin) return new Response(null, { status: 400 });
  if (url.pathname === serviceabilityPath) {
    const pin = url.searchParams.get("filter_codes");
    const lanes: Record<string, { cod: "Y" | "N"; remarks: string }> = {
      "500081": { cod: "Y", remarks: "" },
      "400064": { cod: "N", remarks: "" },
      "700001": { cod: "Y", remarks: "Embargo" },
      "110017": { cod: "Y", remarks: "" },
    };
    const lane = pin && lanes[pin];
    return Response.json({ delivery_codes: lane ? [{ postal_code: {
      pin: Number(pin), pre_paid: "Y", cash: "Y", ...lane,
    } }] : [] });
  }
  if (url.pathname === ratePath) {
    if (url.searchParams.get("d_pin") === "110017") return Response.json([{ total_amount: 0 }]);
    const kilograms = Math.ceil(Number(url.searchParams.get("cgm")) / 1000);
    const codSurcharge = url.searchParams.get("pt") === "COD" ? 25 : 0;
    return Response.json([{ total_amount: (54.5 + kilograms * 18 + codSurcharge).toFixed(2) }]);
  }
  return new Response(null, { status: 404 });
}
